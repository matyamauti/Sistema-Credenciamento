/**
 * Serviço de cadastro.
 *
 * O COMMIT desta transação é o ponto de não retorno: a partir dele o cadastro
 * está salvo no disco, e planilha e impressão são consequências assíncronas e
 * independentes. É por isso que a interface pode liberar o formulário logo
 * depois, sem esperar por nenhuma das duas.
 */

import { randomUUID } from 'node:crypto'

import { normalizarIngresso } from '@shared/ingresso'
import { localDay, toLocalIso } from '@shared/time'
import {
  SEM_EXTRAS,
  type ParticipantInput,
  type RegisterOptions,
  type RegisterResult
} from '@shared/types'
import { validateParticipant } from '@shared/validate'

import * as outbox from '../db/repositories/outbox'
import * as participantsRepo from '../db/repositories/participants'
import * as syncOutbox from '../db/repositories/syncOutbox'
import type { Db } from '../db/types'

export function register(
  db: Db,
  input: ParticipantInput,
  options: RegisterOptions,
  at: Date = new Date(),
  /** Só enfileira replicação quando há uma Central configurada. */
  replicate = false
): RegisterResult {
  const token = options.requestToken?.trim()
  if (!token) {
    return { kind: 'invalid', errors: { firstName: 'Tentativa inválida — recarregue a tela' } }
  }

  // Clique repetido / reenvio: o mesmo token devolve o cadastro já criado.
  const already = participantsRepo.findByRequestToken(db, token)
  if (already) return { kind: 'already-registered', participant: already }

  const { ok, errors, value } = validateParticipant(input)
  if (!ok) return { kind: 'invalid', errors }

  const extras = options.extras ?? SEM_EXTRAS

  if (!options.force) {
    // O ingresso vem primeiro: é identidade de verdade, enquanto o e-mail pode
    // estar vazio — e nesse caso `findByEmail` não detectaria nada.
    const mesmoIngresso = participantsRepo.findByTicket(db, normalizarIngresso(extras.ticketCode))
    if (mesmoIngresso) return { kind: 'duplicate', existing: mesmoIngresso, reason: 'ingresso' }

    const existing = participantsRepo.findByEmail(db, value.email)
    if (existing) return { kind: 'duplicate', existing, reason: 'email' }
  }

  const uuid = randomUUID()
  const createdAt = toLocalIso(at)
  const createdDay = localDay(at)

  const insert = db.transaction(() => {
    const id = participantsRepo.insert(db, {
      uuid,
      requestToken: token,
      value,
      extras,
      createdAt,
      createdDay
    })
    outbox.enqueue(db, uuid, 'append', createdAt)
    // A replicação entra na MESMA transação do cadastro: ou as duas coisas
    // existem, ou nenhuma. Nunca um cadastro salvo sem ficar na fila de envio.
    if (replicate) syncOutbox.enqueue(db, uuid, createdAt)
    return id
  })

  let id: number
  try {
    id = insert()
  } catch (error) {
    // Corrida entre dois envios com o mesmo token: o UNIQUE barra o segundo e
    // devolvemos o registro que venceu, sem duplicar.
    if (isUniqueViolation(error)) {
      const winner = participantsRepo.findByRequestToken(db, token)
      if (winner) return { kind: 'already-registered', participant: winner }
    }
    throw error
  }

  const participant = participantsRepo.findById(db, id)
  if (!participant) throw new Error('Cadastro salvo mas não encontrado em seguida')
  return { kind: 'created', participant }
}

/**
 * Correção de cadastro: atualiza o registro e enfileira a reescrita da MESMA
 * linha da planilha (casada por "ID do registro"), nunca uma linha nova.
 */
export function updateParticipant(
  db: Db,
  id: number,
  input: ParticipantInput,
  at: Date = new Date(),
  replicate = false,
  /** Nome do crachá; omitir mantém o que já estava gravado. */
  badgeName?: string
): RegisterResult {
  const current = participantsRepo.findById(db, id)
  if (!current) {
    return { kind: 'invalid', errors: { firstName: 'Cadastro não encontrado' } }
  }

  const { ok, errors, value } = validateParticipant(input)
  if (!ok) return { kind: 'invalid', errors }

  const updatedAt = toLocalIso(at)
  const apply = db.transaction(() => {
    participantsRepo.update(db, id, value, badgeName ?? current.badgeName, updatedAt)
    outbox.enqueue(db, current.uuid, 'update', updatedAt)
    // Mesmo uuid: o envio leva o estado atual e a Central reescreve a linha.
    if (replicate) syncOutbox.enqueue(db, current.uuid, updatedAt)
  })
  apply()

  const participant = participantsRepo.findById(db, id)
  if (!participant) throw new Error('Cadastro atualizado mas não encontrado em seguida')
  return { kind: 'created', participant }
}

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code
  return code === 'SQLITE_CONSTRAINT_UNIQUE' || code === 'SQLITE_CONSTRAINT_PRIMARYKEY'
}

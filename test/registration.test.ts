import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import * as outbox from '../src/main/db/repositories/outbox'
import * as participantsRepo from '../src/main/db/repositories/participants'
import { register, updateParticipant } from '../src/main/services/registration'
import { input, makeEnv, token, type TestEnv } from './helpers'

let env: TestEnv

beforeEach(() => {
  env = makeEnv()
})

afterEach(() => {
  env.cleanup()
})

describe('cadastro', () => {
  it('salva o participante e enfileira a planilha na mesma transação', () => {
    const result = register(env.db, input(), { requestToken: token() })
    expect(result.kind).toBe('created')
    expect(participantsRepo.countActive(env.db)).toBe(1)
    expect(outbox.countPending(env.db)).toBe(1)
    expect(outbox.pending(env.db)[0]?.op).toBe('append')
  })

  it('normaliza os dados antes de gravar', () => {
    const result = register(
      env.db,
      input({
        firstName: '  Maria  ',
        lastName: 'Souza   Lima',
        email: ' Maria@ACME.com.br ',
        phone: '+55 (11) 98765-4321'
      }),
      { requestToken: token() }
    )
    if (result.kind !== 'created') throw new Error('esperado created')
    expect(result.participant.firstName).toBe('Maria')
    expect(result.participant.lastName).toBe('Souza Lima')
    expect(result.participant.email).toBe('maria@acme.com.br')
    expect(result.participant.phone).toBe('+5511987654321')
  })

  it('recusa dados inválidos sem gravar nada', () => {
    const result = register(env.db, input({ email: 'sem-arroba' }), { requestToken: token() })
    expect(result.kind).toBe('invalid')
    if (result.kind !== 'invalid') throw new Error('esperado invalid')
    expect(result.errors.email).toBeDefined()
    expect(participantsRepo.countActive(env.db)).toBe(0)
    expect(outbox.countPending(env.db)).toBe(0)
  })
})

describe('proteção contra clique repetido', () => {
  it('20 envios com o mesmo token geram 1 cadastro, 1 pendência', () => {
    const data = input()
    const sameToken = token()
    const results = Array.from({ length: 20 }, () =>
      register(env.db, data, { requestToken: sameToken })
    )

    expect(results[0]?.kind).toBe('created')
    for (const result of results.slice(1)) {
      expect(result.kind).toBe('already-registered')
    }
    expect(participantsRepo.countActive(env.db)).toBe(1)
    expect(outbox.countPending(env.db)).toBe(1)
  })

  it('devolve sempre o mesmo participante para o mesmo token', () => {
    const data = input()
    const sameToken = token()
    const first = register(env.db, data, { requestToken: sameToken })
    const second = register(env.db, data, { requestToken: sameToken })
    if (first.kind !== 'created' || second.kind !== 'already-registered') {
      throw new Error('fluxo inesperado')
    }
    expect(second.participant.uuid).toBe(first.participant.uuid)
    expect(second.participant.id).toBe(first.participant.id)
  })

  it('tokens diferentes com os mesmos dados caem na checagem de duplicidade', () => {
    const data = input()
    expect(register(env.db, data, { requestToken: token() }).kind).toBe('created')
    expect(register(env.db, data, { requestToken: token() }).kind).toBe('duplicate')
    expect(participantsRepo.countActive(env.db)).toBe(1)
  })

  it('recusa tentativa sem token', () => {
    expect(register(env.db, input(), { requestToken: '  ' }).kind).toBe('invalid')
  })
})

describe('duplicidade por e-mail', () => {
  it('recusa novos cadastros sem e-mail ou telefone', () => {
    expect(register(env.db, input({ email: '' }), { requestToken: token() }).kind).toBe('invalid')
    expect(register(env.db, input({ phone: '' }), { requestToken: token() }).kind).toBe('invalid')
    expect(participantsRepo.countActive(env.db)).toBe(0)
  })

  it('avisa e devolve o cadastro existente, sem gravar', () => {
    const data = input({ email: 'maria@acme.com.br' })
    const first = register(env.db, data, { requestToken: token() })
    if (first.kind !== 'created') throw new Error('esperado created')

    const second = register(env.db, input({ email: 'MARIA@acme.com.br' }), {
      requestToken: token()
    })
    expect(second.kind).toBe('duplicate')
    if (second.kind !== 'duplicate') throw new Error('esperado duplicate')
    expect(second.existing.id).toBe(first.participant.id)
    expect(participantsRepo.countActive(env.db)).toBe(1)
    expect(outbox.countPending(env.db)).toBe(1)
  })

  it('"cadastrar mesmo assim" cria o segundo registro', () => {
    const email = 'compartilhado@acme.com.br'
    register(env.db, input({ email }), { requestToken: token() })
    const forced = register(env.db, input({ email, firstName: 'João' }), {
      requestToken: token(),
      force: true
    })
    expect(forced.kind).toBe('created')
    expect(participantsRepo.countActive(env.db)).toBe(2)
    expect(outbox.countPending(env.db)).toBe(2)
  })
})

describe('correção de cadastro', () => {
  it('mantém o mesmo uuid e enfileira a reescrita da linha', () => {
    const created = register(env.db, input({ firstName: 'Mara' }), { requestToken: token() })
    if (created.kind !== 'created') throw new Error('esperado created')

    // Simula a planilha já sincronizada, para que a correção gere um `update`.
    outbox.markDone(
      env.db,
      outbox.pending(env.db).map((r) => r.id),
      new Date().toISOString()
    )

    const updated = updateParticipant(env.db, created.participant.id, {
      ...created.participant,
      firstName: 'Maria'
    })
    if (updated.kind !== 'created') throw new Error('esperado created')

    expect(updated.participant.uuid).toBe(created.participant.uuid)
    expect(updated.participant.firstName).toBe('Maria')
    expect(updated.participant.updatedAt).not.toBeNull()
    expect(participantsRepo.countActive(env.db)).toBe(1)

    const pending = outbox.pending(env.db)
    expect(pending).toHaveLength(1)
    expect(pending[0]?.op).toBe('update')
  })

  it('não cria pendência extra se o append ainda estiver na fila', () => {
    const created = register(env.db, input(), { requestToken: token() })
    if (created.kind !== 'created') throw new Error('esperado created')

    updateParticipant(env.db, created.participant.id, {
      ...created.participant,
      company: 'Nova Empresa'
    })

    const pending = outbox.pending(env.db)
    expect(pending).toHaveLength(1)
    expect(pending[0]?.op).toBe('append')
  })

  it('recusa correção inválida', () => {
    const created = register(env.db, input(), { requestToken: token() })
    if (created.kind !== 'created') throw new Error('esperado created')
    const result = updateParticipant(env.db, created.participant.id, {
      ...created.participant,
      firstName: ''
    })
    expect(result.kind).toBe('invalid')
  })

  it('recusa correção de cadastro inexistente', () => {
    expect(updateParticipant(env.db, 999, input()).kind).toBe('invalid')
  })
})

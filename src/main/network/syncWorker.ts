/**
 * Replicação do Balcão para a Central.
 *
 * É o mesmo desenho do `ExcelSyncWorker`, de propósito: fila serializada,
 * coalescência de chamadas, recuo progressivo e idempotência pelo `uuid`. Se a
 * Central estiver fora do ar, a pendência permanece, o balcão continua
 * cadastrando e imprimindo, e a fila drena sozinha quando a rede voltar.
 *
 * Nenhuma falha de rede pode impedir um cadastro — essa é a regra que define
 * todo o módulo.
 */

import {
  COUNTER_HEADER,
  HEARTBEAT_MS,
  PAIRING_HEADER,
  SYNC_PROTOCOL_VERSION,
  parseAddress,
  type InviteeListResponse,
  type PingResponse,
  type SyncRecord,
  type SyncRequest,
  type SyncResponse
} from '@shared/sync'
import { toLocalIso } from '@shared/time'
import type { Participant, SyncStatus } from '@shared/types'

import * as inviteesRepo from '../db/repositories/invitees'
import * as participantsRepo from '../db/repositories/participants'
import * as syncOutbox from '../db/repositories/syncOutbox'
import type { Db } from '../db/types'
import type { Logger } from '../util/logger'

const BACKOFF_MS = [5_000, 15_000, 60_000]
const REQUEST_TIMEOUT_MS = 10_000
const BATCH_SIZE = 100

export interface SyncWorkerDeps {
  db: Db
  logger: Logger
  /** Endereço da Central (`host:porta`); vazio desliga a replicação. */
  serverAddress: () => string
  defaultPort: () => number
  pairingCode: () => string
  counterName: () => string
  onStatus?: (status: SyncStatus) => void
  /** Chamado quando a lista de inscritos muda, para a tela se atualizar. */
  onInvitees?: () => void
}

function toRecord(participant: Participant): SyncRecord {
  return {
    uuid: participant.uuid,
    // O token do balcão protege contra clique repetido e só vale lá. Na
    // Central o que importa é a unicidade, e o uuid já é único — usá-lo evita
    // colidir com tokens gerados por outro balcão.
    requestToken: participant.uuid,
    firstName: participant.firstName,
    lastName: participant.lastName,
    email: participant.email,
    phone: participant.phone,
    company: participant.company,
    jobTitle: participant.jobTitle,
    ticketCode: participant.ticketCode,
    badgeName: participant.badgeName,
    createdAt: participant.createdAt,
    createdDay: participant.createdAt.slice(0, 10),
    updatedAt: participant.updatedAt
  }
}

export class SyncWorker {
  private inflight: Promise<SyncStatus> | null = null
  private rerun = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private stopped = false
  private lastErrorMessage: string | null = null
  private lastSuccessAt: string | null = null

  constructor(private readonly deps: SyncWorkerDeps) {}

  schedule(delayMs = 0): void {
    if (this.stopped) return
    if (!this.configured) return
    if (delayMs <= 0) {
      void this.drain()
      return
    }
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.drain()
    }, delayMs)
  }

  async drain(): Promise<SyncStatus> {
    if (this.inflight) {
      this.rerun = true
      return this.inflight
    }
    this.inflight = this.run().finally(() => {
      this.inflight = null
      if (this.rerun) {
        this.rerun = false
        this.schedule(0)
      }
    })
    return this.inflight
  }

  /**
   * Batimento: avisa a Central, de tempos em tempos, que este balcão continua
   * ali. É o que faz o balcão aparecer no painel assim que conecta — sem
   * precisar cadastrar ninguém — e o que permite à Central perceber sozinha
   * quando ele some sem avisar.
   */
  startHeartbeat(): void {
    this.stopHeartbeat()
    if (this.stopped || !this.configured) return
    void this.beat()
    this.heartbeat = setInterval(() => void this.beat(), HEARTBEAT_MS)
  }

  stopHeartbeat(): void {
    if (!this.heartbeat) return
    clearInterval(this.heartbeat)
    this.heartbeat = null
  }

  /** Um batimento, do começo ao fim. Público para os testes o aguardarem. */
  async beat(): Promise<void> {
    if (!this.configured) return
    const parsed = parseAddress(this.deps.serverAddress(), this.deps.defaultPort())
    if (!parsed) return

    try {
      const response = await this.fetchJson(`http://${parsed.host}:${parsed.port}/api/ping`, {
        method: 'GET',
        headers: {
          [PAIRING_HEADER]: this.deps.pairingCode(),
          [COUNTER_HEADER]: this.deps.counterName()
        }
      })
      if (!response.ok) throw new Error(`A Central respondeu ${response.status}`)

      const body = (await response.json()) as PingResponse
      if (!body?.paired) {
        this.lastErrorMessage = 'Código de pareamento recusado pela Central'
      } else {
        // Sem pendência, um batimento bom significa que está tudo em dia.
        this.lastErrorMessage = null
        // O batimento é também o detector de lista nova: nada manual em
        // balcão nenhum, e trocar a planilha na Central se propaga sozinho.
        await this.sincronizarInscritos(body.inviteeVersion ?? null, parsed)
      }
    } catch (error) {
      // Enquanto não há nada para enviar, o batimento é a única coisa que
      // revela que a Central caiu. Sem isto o balcão mostraria "conectado".
      this.lastErrorMessage = descreveErroDeRede(error)
    }
    this.status()
  }

  /**
   * Baixa a lista de inscritos quando a versão da Central difere da local.
   * Falhar aqui é inofensivo: o balcão segue com a lista que já tinha, e
   * cadastrar nunca depende disto.
   */
  private async sincronizarInscritos(
    versaoCentral: string | null,
    parsed: { host: string; port: number }
  ): Promise<void> {
    const local = inviteesRepo.current(this.deps.db)

    if (versaoCentral == null) {
      // A Central não tem mais lista: o balcão também não deve ter.
      if (local) {
        inviteesRepo.clear(this.deps.db)
        this.deps.logger.info('Lista de inscritos removida (a Central não tem mais lista)')
        this.deps.onInvitees?.()
      }
      return
    }

    if (local?.version === versaoCentral) return

    try {
      const response = await this.fetchJson(
        `http://${parsed.host}:${parsed.port}/api/invitees`,
        {
          method: 'GET',
          headers: {
            [PAIRING_HEADER]: this.deps.pairingCode(),
            [COUNTER_HEADER]: this.deps.counterName()
          }
        }
      )
      if (!response.ok) throw new Error(`A Central respondeu ${response.status}`)

      const body = (await response.json()) as InviteeListResponse
      if (!body.version) return

      const lista = inviteesRepo.replaceAll(this.deps.db, body.invitees, {
        version: body.version,
        source: body.source,
        importedAt: body.importedAt || toLocalIso(new Date())
      })
      this.deps.logger.info(
        `Lista de inscritos recebida da Central: ${lista.count} pessoa(s) (${lista.source})`
      )
      this.deps.onInvitees?.()
    } catch (error) {
      this.deps.logger.warn('Não foi possível baixar a lista de inscritos', error)
    }
  }

  /** Avisa a Central que este balcão está saindo da rede. */
  async disconnect(): Promise<{ ok: boolean; message: string }> {
    const parsed = parseAddress(this.deps.serverAddress(), this.deps.defaultPort())
    if (!parsed) return { ok: false, message: 'Nenhuma Central configurada' }

    this.stopHeartbeat()
    try {
      const response = await this.fetchJson(
        `http://${parsed.host}:${parsed.port}/api/disconnect`,
        {
          method: 'POST',
          headers: {
            [PAIRING_HEADER]: this.deps.pairingCode(),
            [COUNTER_HEADER]: this.deps.counterName()
          }
        }
      )
      if (!response.ok) throw new Error(`A Central respondeu ${response.status}`)
      return { ok: true, message: 'A Central foi avisada da desconexão.' }
    } catch (error) {
      return {
        ok: false,
        message: `Desconectado aqui, mas a Central não foi avisada: ${descreveErroDeRede(error)}`
      }
    }
  }

  /** Confere se há uma Central viva no endereço e se o código confere. */
  async testConnection(address?: string): Promise<{ ok: boolean; message: string }> {
    const alvo = (address ?? this.deps.serverAddress()).trim()
    const parsed = parseAddress(alvo, this.deps.defaultPort())
    if (!parsed) return { ok: false, message: 'Endereço da Central inválido' }

    try {
      const response = await this.fetchJson(`http://${parsed.host}:${parsed.port}/api/ping`, {
        method: 'GET',
        // O ping também confere o pareamento: sem mandar o código, a Central
        // responderia "não pareado" mesmo com o código certo configurado.
        headers: { [PAIRING_HEADER]: this.deps.pairingCode() }
      })
      const body = (await response.json()) as PingResponse
      if (body?.app !== 'credenciamento-empreenda') {
        return { ok: false, message: 'Esse endereço respondeu, mas não é a Central' }
      }
      if (body.protocol !== SYNC_PROTOCOL_VERSION) {
        return {
          ok: false,
          message: `Versões diferentes do aplicativo: a Central fala protocolo ${body.protocol}`
        }
      }
      if (!body.paired) {
        return { ok: false, message: 'Central encontrada, mas o código de pareamento não confere' }
      }
      return { ok: true, message: `Conectado a ${body.serverName} — ${body.eventName || 'evento'}` }
    } catch (error) {
      return { ok: false, message: descreveErroDeRede(error) }
    }
  }

  private get configured(): boolean {
    return this.deps.serverAddress().trim().length > 0
  }

  private async run(): Promise<SyncStatus> {
    if (!this.configured) return this.status()

    const { db, logger } = this.deps
    const pending = syncOutbox.pending(db, BATCH_SIZE)
    if (pending.length === 0) return this.status()

    const uuids = [...new Set(pending.map((row) => row.uuid))]
    const participants = participantsRepo.byUuids(db, uuids)
    const found = new Map(participants.map((p) => [p.uuid, p]))
    const records = uuids
      .map((uuid) => found.get(uuid))
      .filter((p): p is Participant => p != null)
      .map(toRecord)

    const ids = pending.map((row) => row.id)
    const now = toLocalIso(new Date())

    // Pendências cujo participante sumiu (cancelado) são encerradas aqui.
    if (records.length === 0) {
      syncOutbox.markDone(db, ids, now)
      return this.status()
    }

    const parsed = parseAddress(this.deps.serverAddress(), this.deps.defaultPort())
    if (!parsed) {
      const message = 'Endereço da Central inválido'
      syncOutbox.markError(db, ids, message)
      this.lastErrorMessage = message
      return this.status()
    }

    const body: SyncRequest = {
      protocol: SYNC_PROTOCOL_VERSION,
      counterName: this.deps.counterName(),
      records
    }

    try {
      const response = await this.fetchJson(
        `http://${parsed.host}:${parsed.port}/api/participants`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json; charset=utf-8',
            [PAIRING_HEADER]: this.deps.pairingCode(),
            [COUNTER_HEADER]: this.deps.counterName()
          },
          body: JSON.stringify(body)
        }
      )

      if (response.status === 401) {
        const message = 'Código de pareamento recusado pela Central'
        syncOutbox.markError(db, ids, message)
        this.lastErrorMessage = message
        logger.warn(message)
        // Repetir com o mesmo código não vai resolver: espera o operador.
        return this.status()
      }

      if (!response.ok) {
        throw new Error(`A Central respondeu ${response.status}`)
      }

      const result = (await response.json()) as SyncResponse
      const aceitos = new Set(result.accepted ?? [])
      const idsAceitos = pending.filter((row) => aceitos.has(row.uuid)).map((row) => row.id)
      const idsRecusados = pending.filter((row) => !aceitos.has(row.uuid)).map((row) => row.id)

      syncOutbox.markDone(db, idsAceitos, now)
      if (idsRecusados.length > 0) {
        const motivos = (result.rejected ?? []).map((r) => r.reason).join('; ')
        // Recusa é definitiva: reenviar o mesmo dado daria o mesmo erro.
        syncOutbox.markDone(db, idsRecusados, now)
        logger.warn(`${idsRecusados.length} cadastro(s) recusados pela Central`, motivos)
      }

      this.lastErrorMessage = null
      this.lastSuccessAt = now
      logger.info(`Replicados ${idsAceitos.length} cadastro(s) para a Central`)

      if (syncOutbox.countPending(db) > 0) this.schedule(0)
      return this.status()
    } catch (error) {
      const message = descreveErroDeRede(error)
      syncOutbox.markError(db, ids, message)
      this.lastErrorMessage = message
      logger.warn('Falha ao replicar para a Central; nova tentativa agendada', message)
      const attempts = syncOutbox.maxAttempts(db)
      this.schedule(BACKOFF_MS[Math.min(attempts, BACKOFF_MS.length - 1)])
      return this.status()
    }
  }

  private async fetchJson(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      return await fetch(url, { ...init, signal: controller.signal })
    } finally {
      clearTimeout(timer)
    }
  }

  status(): SyncStatus {
    const serverAddress = this.deps.serverAddress().trim()
    if (!serverAddress) {
      return {
        state: 'desligado',
        pending: 0,
        lastError: null,
        lastSuccessAt: null,
        serverAddress: ''
      }
    }

    const pending = syncOutbox.countPending(this.deps.db)
    const state = this.lastErrorMessage ? 'erro' : pending > 0 ? 'pendente' : 'conectado'

    const status: SyncStatus = {
      state,
      pending,
      lastError: this.lastErrorMessage,
      lastSuccessAt: this.lastSuccessAt,
      serverAddress
    }
    this.deps.onStatus?.(status)
    return status
  }

  stop(): void {
    this.stopped = true
    this.stopHeartbeat()
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }
}

function descreveErroDeRede(error: unknown): string {
  const err = error as { name?: string; message?: string; cause?: { code?: string } }
  if (err?.name === 'AbortError') return 'A Central não respondeu a tempo'

  const code = err?.cause?.code
  if (code === 'ECONNREFUSED') return 'A Central recusou a conexão — ela está aberta nesse notebook?'
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
    return 'Notebook da Central inacessível na rede'
  }
  if (code === 'ETIMEDOUT') return 'Tempo esgotado ao falar com a Central'
  if (code === 'ENOTFOUND') return 'Endereço da Central não encontrado'

  return err?.message || 'Falha de rede ao falar com a Central'
}

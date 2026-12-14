/**
 * Servidor da Central: recebe os cadastros dos balcões.
 *
 * HTTP simples na rede local — sem TLS, porque gerar e distribuir certificados
 * para notebooks de evento custaria mais do que entrega. O código de pareamento
 * autoriza a escrita; a confidencialidade fica por conta do Wi-Fi (use WPA2,
 * não rede aberta). Isso está documentado no README e no guia.
 *
 * A ingestão é idempotente por `uuid`, então um balcão pode reenviar o mesmo
 * lote quantas vezes quiser.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

import { normalizeInput } from '@shared/normalize'
import {
  COUNTER_HEADER,
  PAIRING_HEADER,
  SYNC_PROTOCOL_VERSION,
  type InviteeListResponse,
  type PingResponse,
  type SyncRecord,
  type SyncRequest,
  type SyncResponse
} from '@shared/sync'
import type { Invitee } from '@shared/invitees'
import { localDay, toLocalIso } from '@shared/time'
import { validateParticipant } from '@shared/validate'

import * as countersRepo from '../db/repositories/counters'
import * as inviteesRepo from '../db/repositories/invitees'
import * as excelOutbox from '../db/repositories/outbox'
import * as participantsRepo from '../db/repositories/participants'
import type { Db } from '../db/types'
import type { Logger } from '../util/logger'

/** Um lote grande demais é sinal de erro, não de uso legítimo. */
const MAX_BODY_BYTES = 2_000_000
const MAX_RECORDS = 500

export interface CentralServerDeps {
  db: Db
  logger: Logger
  serverName: () => string
  eventName: () => string
  pairingCode: () => string
  port: () => number
  /** Chamado depois de cada lote aceito, para o painel se atualizar. */
  onIngest: (counterName: string, accepted: number) => void
  /** Chamado quando um balcão dá sinal de vida ou avisa que saiu. */
  onPresence: () => void
}

export interface ServerState {
  running: boolean
  port: number
  error: string | null
}

export class CentralServer {
  private server: Server | null = null
  private state: ServerState = { running: false, port: 0, error: null }

  constructor(private readonly deps: CentralServerDeps) {}

  get status(): ServerState {
    return { ...this.state }
  }

  async start(): Promise<ServerState> {
    await this.stop()

    const port = this.deps.port()
    const server = createServer((req, res) => {
      this.handle(req, res).catch((error: unknown) => {
        this.deps.logger.error('Erro ao atender requisição da rede', error)
        this.send(res, 500, { error: 'Erro interno' })
      })
    })

    this.server = server

    return new Promise<ServerState>((resolve) => {
      server.once('error', (error: NodeJS.ErrnoException) => {
        const message =
          error.code === 'EADDRINUSE'
            ? `A porta ${port} já está em uso por outro programa`
            : error.message
        this.state = { running: false, port, error: message }
        this.deps.logger.error('Central não pôde abrir a porta', message)
        this.server = null
        resolve(this.status)
      })

      // 0.0.0.0: precisa aceitar conexões dos balcões, não só de localhost.
      server.listen(port, '0.0.0.0', () => {
        // Porta 0 pede uma livre ao sistema; o estado guarda a que valeu.
        const endereco = server.address()
        const real = typeof endereco === 'object' && endereco ? endereco.port : port
        this.state = { running: true, port: real, error: null }
        this.deps.logger.info(`Central ouvindo na porta ${real}`)
        resolve(this.status)
      })
    })
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    if (!server) return
    await new Promise<void>((resolve) => server.close(() => resolve()))
    this.state = { running: false, port: this.state.port, error: null }
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://local')

    if (url.pathname === '/api/ping' && req.method === 'GET') {
      const paired = this.codeMatches(req)
      // O ping é também o batimento do balcão. Registrar aqui faz o balcão
      // aparecer no painel assim que conecta, sem precisar cadastrar ninguém,
      // e é o que permite à Central perceber sozinha quando ele some.
      const counterName = this.counterNameOf(req)
      if (paired && counterName) {
        countersRepo.touch(this.deps.db, counterName, 0, toLocalIso(new Date()))
        this.deps.onPresence()
      }

      const body: PingResponse = {
        app: 'credenciamento-empreenda',
        protocol: SYNC_PROTOCOL_VERSION,
        serverName: this.deps.serverName(),
        eventName: this.deps.eventName(),
        // Vai em todo batimento: é por aqui que o balcão descobre, sozinho,
        // que existe lista nova para baixar.
        inviteeVersion: inviteesRepo.current(this.deps.db)?.version ?? null,
        paired
      }
      this.send(res, 200, body)
      return
    }

    if (url.pathname === '/api/invitees' && req.method === 'GET') {
      if (!this.codeMatches(req)) {
        this.send(res, 401, { error: 'Código de pareamento inválido' })
        return
      }
      const lista = inviteesRepo.current(this.deps.db)
      const body: InviteeListResponse = {
        version: lista?.version ?? null,
        source: lista?.source ?? '',
        importedAt: lista?.importedAt ?? '',
        invitees: lista ? inviteesRepo.all(this.deps.db).map(semId) : []
      }
      this.send(res, 200, body)
      return
    }

    if (url.pathname === '/api/disconnect' && req.method === 'POST') {
      if (!this.codeMatches(req)) {
        this.send(res, 401, { error: 'Código de pareamento inválido' })
        return
      }
      const counterName = this.counterNameOf(req)
      if (!counterName) {
        this.send(res, 400, { error: 'Balcão não identificado' })
        return
      }
      countersRepo.markDisconnected(this.deps.db, counterName, toLocalIso(new Date()))
      this.deps.logger.info(`Balcão ${counterName} se desconectou`)
      this.deps.onPresence()
      this.send(res, 200, { ok: true })
      return
    }

    if (url.pathname === '/api/participants' && req.method === 'POST') {
      if (!this.codeMatches(req)) {
        this.send(res, 401, { error: 'Código de pareamento inválido' })
        return
      }
      await this.ingest(req, res)
      return
    }

    this.send(res, 404, { error: 'Endpoint desconhecido' })
  }

  private counterNameOf(req: IncomingMessage): string {
    return String(req.headers[COUNTER_HEADER] ?? '').trim()
  }

  private codeMatches(req: IncomingMessage): boolean {
    const expected = this.deps.pairingCode().trim().toUpperCase()
    if (!expected) return true // Central sem código exige nada.
    const got = String(req.headers[PAIRING_HEADER] ?? '')
      .trim()
      .toUpperCase()
    return got === expected
  }

  private async ingest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let payload: SyncRequest
    try {
      payload = JSON.parse(await readBody(req)) as SyncRequest
    } catch (error) {
      this.send(res, 400, { error: (error as Error).message })
      return
    }

    if (payload?.protocol !== SYNC_PROTOCOL_VERSION) {
      this.send(res, 409, {
        error: `Versão de protocolo incompatível: a Central fala ${SYNC_PROTOCOL_VERSION}`
      })
      return
    }

    const records = Array.isArray(payload.records) ? payload.records : []
    if (records.length > MAX_RECORDS) {
      this.send(res, 413, { error: `Lote acima de ${MAX_RECORDS} cadastros` })
      return
    }

    const counterName =
      String(req.headers[COUNTER_HEADER] ?? payload.counterName ?? '').trim() || 'Balcão'
    const now = toLocalIso(new Date())

    const accepted: string[] = []
    const rejected: SyncResponse['rejected'] = []

    // Uma transação para o lote inteiro: ou entra tudo, ou nada. Se cair no
    // meio, o balcão reenvia e nada fica pela metade.
    const apply = this.deps.db.transaction(() => {
      for (const record of records) {
        const problema = this.validate(record)
        if (problema) {
          rejected.push({ uuid: String(record?.uuid ?? '?'), reason: problema })
          continue
        }
        const value = normalizeInput(record)
        const active = participantsRepo.upsertFromRemote(this.deps.db, {
          uuid: record.uuid,
          requestToken: record.requestToken,
          value,
          extras: {
            ticketCode: record.ticketCode ?? '',
            badgeName: record.badgeName ?? ''
          },
          createdAt: record.createdAt,
          createdDay: record.createdDay || localDay(new Date(record.createdAt)),
          updatedAt: record.updatedAt ?? null,
          origin: counterName
        })
        // A Central precisa publicar todo cadastro recebido na própria planilha.
        if (active) excelOutbox.enqueue(this.deps.db, record.uuid, 'update', now)
        // Confirma também um reenvio de cadastro removido para liberar a fila do balcão.
        accepted.push(record.uuid)
      }
      if (accepted.length > 0) {
        countersRepo.touch(this.deps.db, counterName, accepted.length, now)
      }
    })

    try {
      apply()
    } catch (error) {
      this.deps.logger.error('Falha ao gravar lote recebido', error)
      this.send(res, 500, { error: 'Não foi possível gravar o lote' })
      return
    }

    if (accepted.length > 0) {
      this.deps.logger.info(`Recebidos ${accepted.length} cadastro(s) de ${counterName}`)
      this.deps.onIngest(counterName, accepted.length)
    }
    if (rejected.length > 0) {
      this.deps.logger.warn(`${rejected.length} cadastro(s) recusados de ${counterName}`, rejected)
    }

    const body: SyncResponse = { accepted, rejected, serverName: this.deps.serverName() }
    this.send(res, 200, body)
  }

  private validate(record: SyncRecord): string | null {
    if (!record || typeof record !== 'object') return 'Registro inválido'
    if (!record.uuid || typeof record.uuid !== 'string') return 'uuid ausente'
    if (!record.requestToken || typeof record.requestToken !== 'string') {
      return 'requestToken ausente'
    }
    if (!record.createdAt || typeof record.createdAt !== 'string') return 'createdAt ausente'
    // Só o nome: o balcão já imprimiu a etiqueta e entregou para a pessoa, então
    // recusar aqui por campo em branco perderia um cadastro que já aconteceu no
    // mundo real. Vale também para lotes pendentes de versões anteriores.
    const { ok, errors } = validateParticipant(record, ['firstName'])
    if (!ok) return Object.values(errors).join('; ')
    return null
  }

  private send(res: ServerResponse, status: number, body: unknown): void {
    const payload = JSON.stringify(body)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(payload)
    })
    res.end(payload)
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []

    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Corpo da requisição grande demais'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', (error) => reject(error))
  })
}

/** O id é local de cada máquina; não faz sentido atravessar a rede. */
function semId(invitee: Invitee): InviteeListResponse['invitees'][number] {
  return {
    firstName: invitee.firstName,
    lastName: invitee.lastName,
    email: invitee.email,
    phone: invitee.phone,
    company: invitee.company,
    jobTitle: invitee.jobTitle,
    ticketCode: invitee.ticketCode,
    badgeName: invitee.badgeName
  }
}

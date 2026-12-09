/**
 * Descoberta da Central na rede local, por broadcast UDP.
 *
 * Existe para que ninguém no evento precise saber o que é um endereço IP — e
 * para que uma troca de IP pelo roteador no meio do dia não derrube os balcões.
 * Quando o broadcast é bloqueado pela rede, o endereço manual em Configurações
 * continua sendo o caminho; por isso a descoberta nunca é obrigatória.
 */

import { createSocket, type Socket } from 'node:dgram'

import {
  DISCOVERY_MAGIC,
  DISCOVERY_PORT,
  type DiscoveredServer,
  type DiscoveryReply
} from '@shared/sync'

import type { Logger } from '../util/logger'

const PERGUNTA = `${DISCOVERY_MAGIC}?`
const JANELA_MS = 2_000

export interface AnnouncerDeps {
  logger: Logger
  serverName: () => string
  eventName: () => string
  port: () => number
}

/** Lado Central: responde a quem procurar. */
export class DiscoveryAnnouncer {
  private socket: Socket | null = null

  constructor(private readonly deps: AnnouncerDeps) {}

  async start(): Promise<void> {
    await this.stop()

    const socket = createSocket({ type: 'udp4', reuseAddr: true })
    this.socket = socket

    socket.on('message', (mensagem, remetente) => {
      if (mensagem.toString('utf8').trim() !== PERGUNTA) return
      const resposta: DiscoveryReply = {
        magic: DISCOVERY_MAGIC,
        serverName: this.deps.serverName(),
        eventName: this.deps.eventName(),
        port: this.deps.port()
      }
      const payload = Buffer.from(JSON.stringify(resposta), 'utf8')
      socket.send(payload, remetente.port, remetente.address, (error) => {
        if (error) this.deps.logger.warn('Falha ao responder descoberta', error.message)
      })
    })

    socket.on('error', (error) => {
      this.deps.logger.warn('Socket de descoberta falhou', error.message)
      void this.stop()
    })

    await new Promise<void>((resolve) => {
      socket.bind(DISCOVERY_PORT, () => {
        try {
          socket.setBroadcast(true)
        } catch {
          // Sem broadcast o anúncio ainda responde a perguntas diretas.
        }
        this.deps.logger.info(`Central anunciando na porta ${DISCOVERY_PORT}`)
        resolve()
      })
    })
  }

  async stop(): Promise<void> {
    const socket = this.socket
    this.socket = null
    if (!socket) return
    await new Promise<void>((resolve) => {
      try {
        socket.close(() => resolve())
      } catch {
        resolve()
      }
    })
  }
}

/**
 * Lado Balcão: pergunta na rede e junta as respostas por uma janela curta.
 * Nunca rejeita — uma rede sem respostas simplesmente devolve lista vazia, e a
 * interface oferece o endereço manual.
 */
export function discoverServers(logger: Logger): Promise<DiscoveredServer[]> {
  return new Promise((resolve) => {
    const encontrados = new Map<string, DiscoveredServer>()
    const socket = createSocket({ type: 'udp4', reuseAddr: true })

    const encerrar = (): void => {
      clearTimeout(timer)
      try {
        socket.close()
      } catch {
        // já fechado
      }
      resolve([...encontrados.values()])
    }

    const timer = setTimeout(encerrar, JANELA_MS)

    socket.on('message', (mensagem, remetente) => {
      try {
        const reply = JSON.parse(mensagem.toString('utf8')) as DiscoveryReply
        if (reply?.magic !== DISCOVERY_MAGIC) return
        const chave = `${remetente.address}:${reply.port}`
        encontrados.set(chave, {
          serverName: reply.serverName || remetente.address,
          eventName: reply.eventName || '',
          address: remetente.address,
          port: reply.port
        })
      } catch {
        // Datagrama de outro programa na mesma porta: ignora.
      }
    })

    socket.on('error', (error) => {
      logger.warn('Não foi possível procurar a Central na rede', error.message)
      encerrar()
    })

    socket.bind(() => {
      try {
        socket.setBroadcast(true)
      } catch {
        logger.warn('Rede não permite broadcast; use o endereço manual')
        encerrar()
        return
      }
      const pergunta = Buffer.from(PERGUNTA, 'utf8')
      socket.send(pergunta, DISCOVERY_PORT, '255.255.255.255', (error) => {
        if (error) {
          logger.warn('Falha ao enviar busca na rede', error.message)
          encerrar()
        }
      })
    })
  })
}

/**
 * Contrato de rede entre Balcão e Central.
 *
 * Deliberadamente minúsculo: dois endpoints e um corpo JSON. Toda a garantia
 * contra duplicata está no `uuid`, que já é a chave estável do cadastro — a
 * Central grava com `ON CONFLICT(uuid) DO UPDATE`, então reenviar o mesmo lote
 * é inofensivo. Isso é o que permite ao balcão retentar sem medo.
 */

import type { ParticipantExtras, ParticipantInput } from './types'

export const SYNC_PROTOCOL_VERSION = 1

/** Porta UDP onde a Central responde ao anúncio de descoberta. */
export const DISCOVERY_PORT = 45778
export const DISCOVERY_MAGIC = 'CREDENCIAMENTO-EMPREENDA'

/**
 * De quanto em quanto tempo o balcão avisa a Central que continua ali, e por
 * quanto tempo a Central considera esse aviso válido. A folga de três
 * batimentos evita que uma oscilação curta de rede pinte o balcão de vermelho.
 */
export const HEARTBEAT_MS = 15_000
export const COUNTER_ACTIVE_MS = 45_000

export const PAIRING_HEADER = 'x-credenciamento-codigo'
export const COUNTER_HEADER = 'x-credenciamento-balcao'

/**
 * Um cadastro em trânsito. Espelha o que a Central grava.
 *
 * `ticketCode` e `badgeName` entraram depois e são opcionais de propósito:
 * um lote que ficou pendente antes da atualização continua sendo aceito.
 */
export interface SyncRecord extends ParticipantInput, Partial<ParticipantExtras> {
  uuid: string
  requestToken: string
  createdAt: string
  createdDay: string
  updatedAt: string | null
}

export interface SyncRequest {
  protocol: number
  counterName: string
  records: SyncRecord[]
}

export interface SyncResponse {
  accepted: string[]
  /** uuids recusados, com o motivo — nunca derruba o lote inteiro. */
  rejected: Array<{ uuid: string; reason: string }>
  serverName: string
}

export interface PingResponse {
  /**
   * Versão da lista de inscritos na Central, ou `null` se não houver lista.
   * O balcão compara com a sua e baixa quando diferir — é assim que a lista
   * chega sozinha, sem ninguém tocar em balcão nenhum.
   */
  inviteeVersion?: string | null
  app: 'credenciamento-empreenda'
  protocol: number
  serverName: string
  eventName: string
  /** `true` quando o código de pareamento enviado confere. */
  paired: boolean
}

/** Resposta ao broadcast de descoberta. */
/** Resposta de `GET /api/invitees`. */
export interface InviteeListResponse {
  version: string | null
  source: string
  importedAt: string
  invitees: Array<{
    firstName: string
    lastName: string
    email: string
    phone: string
    company: string
    jobTitle: string
    ticketCode: string
    badgeName: string
  }>
}

export interface DiscoveryReply {
  magic: typeof DISCOVERY_MAGIC
  serverName: string
  eventName: string
  port: number
}

export interface DiscoveredServer {
  serverName: string
  eventName: string
  address: string
  port: number
}

/** `host:porta` a partir das partes, cuidando de IPv6. */
export function formatAddress(host: string, port: number): string {
  return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`
}

/** O que o Node entrega por adaptador; só o que interessa aqui. */
export interface InterfaceDeRede {
  address: string
  family: string
  internal: boolean
}

/**
 * Adaptadores que nunca levam a um balcão: máquina virtual (WSL, Hyper-V,
 * VirtualBox, VMware, Docker), VPN, Bluetooth, túneis.
 */
const ADAPTADORES_VIRTUAIS = /vethernet|wsl|hyper-?v|virtualbox|vmware|docker|bluetooth|vpn|tap-|tun\d|loopback/i

/**
 * Endereços desta máquina que um balcão consegue mesmo alcançar.
 *
 * Um notebook de evento costuma ter meia dúzia de IPv4: o Wi-Fi — o único que
 * serve —, o adaptador do WSL, a VPN do antivírus, o Bluetooth e as placas
 * desconectadas com endereço `169.254.x` (APIPA, que significa "sem rede").
 * Mostrar a lista crua faz o operador ditar o endereço errado para o balcão e
 * perder o evento tentando entender por que não conecta. Entao: fora os
 * virtuais, fora os APIPA, e sobra o que responde.
 */
export function enderecosParaBalcao(
  interfaces: Record<string, InterfaceDeRede[] | undefined>,
  port: number
): string[] {
  const enderecos: string[] = []
  for (const [nome, lista] of Object.entries(interfaces)) {
    if (ADAPTADORES_VIRTUAIS.test(nome)) continue
    for (const net of lista ?? []) {
      if (net.family !== 'IPv4' || net.internal) continue
      // 169.254.x é adaptador sem rede: nunca responde a ninguém.
      if (net.address.startsWith('169.254.')) continue
      enderecos.push(formatAddress(net.address, port))
    }
  }
  return enderecos
}

export interface ParsedAddress {
  host: string
  port: number
}

/** Aceita `host`, `host:porta` e `[ipv6]:porta`. */
export function parseAddress(value: string, defaultPort: number): ParsedAddress | null {
  const raw = value.trim()
  if (!raw) return null

  const bracketed = /^\[(.+)\]:(\d+)$/.exec(raw)
  if (bracketed) {
    return { host: bracketed[1] as string, port: Number(bracketed[2]) }
  }

  // Dois ou mais ":" sem colchetes é IPv6 sem porta.
  const colons = raw.split(':').length - 1
  if (colons > 1) return { host: raw, port: defaultPort }

  const [host, port] = raw.split(':')
  if (!host) return null
  if (port == null || port === '') return { host, port: defaultPort }

  const parsed = Number(port)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) return null
  return { host, port: parsed }
}

/** Código curto, fácil de ditar em voz alta: sem 0/O e 1/I. */
export function generatePairingCode(): string {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let codigo = ''
  for (let i = 0; i < 6; i++) {
    codigo += alfabeto[Math.floor(Math.random() * alfabeto.length)]
  }
  return codigo
}

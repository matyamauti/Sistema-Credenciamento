/** Tipos da lista de inscritos, compartilhados entre main, preload e renderer. */

import type { ParticipantInput } from './types'

/** Um inscrito: os mesmos seis campos do formulário. */
export interface Invitee extends ParticipantInput {
  id: number
}

/** Qual lista está carregada nesta máquina. */
export interface InviteeList {
  /** Muda a cada importação; é o que o balcão compara para saber se baixa. */
  version: string
  /** Nome do arquivo de origem, para o operador reconhecer. */
  source: string
  count: number
  importedAt: string
}

export type InviteeField = keyof ParticipantInput

/**
 * Cabeçalhos aceitos para cada campo, já sem acento e em minúsculas.
 *
 * A lista de inscritos vem de formulários e sistemas diferentes, cada um com
 * seu rótulo. Aceitar as variações comuns evita que o operador precise editar
 * a planilha antes de importar — que é exatamente quando os dados se perdem.
 */
export const INVITEE_HEADERS: Record<InviteeField, string[]> = {
  firstName: ['nome', 'primeiro nome', 'primeironome', 'nome completo'],
  lastName: ['sobrenome', 'ultimo nome', 'ultimonome', 'segundo nome'],
  email: ['e-mail', 'email', 'e mail', 'endereco de e-mail', 'endereco de email'],
  phone: ['telefone', 'celular', 'whatsapp', 'telefone celular', 'fone'],
  company: ['empresa', 'organizacao', 'instituicao', 'companhia'],
  jobTitle: ['cargo', 'funcao', 'profissao', 'ocupacao']
}

/** Sem estes dois não dá para montar uma sugestão útil. */
export const REQUIRED_INVITEE_FIELDS: ReadonlyArray<InviteeField> = ['firstName', 'lastName']

/** O que a importação encontrou, mostrado antes de gravar qualquer coisa. */
export interface ImportPreview {
  /** Caminho do arquivo lido, para a confirmação acontecer sobre o mesmo. */
  file: string
  source: string
  /** Campo -> cabeçalho encontrado na planilha. */
  matched: Partial<Record<InviteeField, string>>
  /** Cabeçalhos da planilha que não foram usados. */
  ignoredColumns: string[]
  totalRows: number
  validRows: number
  /** Linhas descartadas, com o motivo — no máximo as primeiras. */
  skipped: Array<{ row: number; reason: string }>
  /** Primeiros inscritos, para o operador conferir antes de confirmar. */
  sample: ParticipantInput[]
}

export interface ImportResult {
  imported: number
  list: InviteeList
}

/** Como o balcão descreve a lista que tem, para a interface e os testes. */
export interface InviteeStatus {
  list: InviteeList | null
  /** `true` quando esta máquina pode importar (apenas a Central). */
  canImport: boolean
}

/** Tipos da lista de inscritos, compartilhados entre main, preload e renderer. */

import type { ParticipantExtras, ParticipantInput } from './types'

/**
 * Um inscrito: os seis campos do formulário, mais o que só a lista sabe —
 * o número do ingresso e o nome escolhido para o crachá.
 */
export type InviteeInput = ParticipantInput & ParticipantExtras

export interface Invitee extends InviteeInput {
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

export type InviteeField = keyof InviteeInput

/**
 * Cabeçalhos aceitos para cada campo, já sem acento e em minúsculas.
 *
 * A lista de inscritos vem de formulários e sistemas diferentes, cada um com
 * seu rótulo. Aceitar as variações comuns evita que o operador precise editar
 * a planilha antes de importar — que é exatamente quando os dados se perdem.
 *
 * **A ordem importa**: a varredura consome uma coluna por campo, então
 * `badgeName` vem antes de `firstName` para que "Nome para Crachá" não seja
 * confundido com a coluna "Nome" numa planilha sem título exato.
 */
export const INVITEE_HEADERS: Record<InviteeField, string[]> = {
  // "Nº ingresso" chega aqui como "n ingresso": o normalizador de cabeçalho
  // troca o "º" por espaço junto com o resto da pontuação.
  ticketCode: [
    'n ingresso',
    'numero do ingresso',
    'numero do bilhete',
    'codigo do ingresso',
    'codigo do bilhete',
    'ticket'
  ],
  badgeName: ['nome para cracha', 'nome no cracha', 'nome do cracha', 'nome cracha'],
  firstName: ['nome', 'primeiro nome', 'primeironome', 'nome completo'],
  lastName: ['sobrenome', 'ultimo nome', 'ultimonome', 'segundo nome'],
  email: ['e-mail', 'email', 'e mail', 'endereco de e-mail', 'endereco de email'],
  phone: ['telefone', 'celular', 'whatsapp', 'telefone celular', 'fone'],
  company: ['empresa', 'organizacao', 'instituicao', 'companhia'],
  jobTitle: ['cargo', 'funcao', 'profissao', 'ocupacao']
}

/**
 * Sem nome não há sugestão possível. O sobrenome não entra aqui porque pode
 * vir junto: lista com o nome inteiro numa coluna só é separada na leitura.
 */
export const REQUIRED_INVITEE_FIELDS: ReadonlyArray<InviteeField> = ['firstName']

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
  sample: InviteeInput[]
  /**
   * Cabeçalho da coluna que traz o nome inteiro, quando não há sobrenome
   * separado. A prévia avisa, porque a separação é um palpite do aplicativo.
   */
  fullNameColumn?: string
}

/**
 * Substituir troca a lista inteira; adicionar soma à que já está carregada.
 * Adicionar é o que permite duas origens — uma planilha e um PDF, por
 * exemplo — conviverem numa lista só.
 */
export type ImportMode = 'substituir' | 'adicionar'

export interface ImportResult {
  /** Quantos entraram de fato. */
  imported: number
  /** Quantos foram descartados por já estarem na lista. */
  duplicates: number
  list: InviteeList
}

/**
 * Resultado da busca por número do ingresso.
 *
 * Não encontrar tem três causas bem diferentes, e o operador precisa saber
 * qual: sem lista nenhuma, lista importada de arquivo sem a coluna de
 * ingresso, ou código que realmente não está lá. Um "não encontrado" genérico
 * manda conferir o código quando o problema é a lista — e foi exatamente isso
 * que aconteceu depois da primeira atualização, no balcão, com fila.
 */
export type BuscaPorIngresso =
  | { situacao: 'achado'; invitee: Invitee }
  | { situacao: 'sem-lista' }
  | { situacao: 'lista-sem-ingresso'; source: string }
  | { situacao: 'nao-encontrado' }

/** Como o balcão descreve a lista que tem, para a interface e os testes. */
export interface InviteeStatus {
  list: InviteeList | null
  /** `true` quando esta máquina pode importar (apenas a Central). */
  canImport: boolean
}

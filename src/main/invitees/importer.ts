/**
 * Leitura da lista de inscritos (.xlsx, .csv ou .pdf).
 *
 * Duas decisões sustentam este módulo:
 *
 * 1. **Casar colunas pelo cabeçalho, aceitando variações.** A lista vem de
 *    formulários e sistemas diferentes, cada um com seu rótulo. Exigir um
 *    formato único obrigaria o organizador a editar a planilha antes de
 *    importar — e é editando que os dados se perdem.
 * 2. **Prévia antes de gravar.** Um cabeçalho não reconhecido importaria lixo
 *    em silêncio, e isso só apareceria no balcão, com fila esperando. Por
 *    isso ler e gravar são passos separados.
 *
 * Cada formato tem seu leitor e todos entregam a mesma `Tabela`; daqui para
 * baixo nada sabe se o arquivo era planilha, CSV ou PDF.
 *
 * Nenhuma dependência do Electron: o leitor é exercitado direto pelos testes.
 */

import { existsSync, readFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import ExcelJS from 'exceljs'

import {
  INVITEE_HEADERS,
  REQUIRED_INVITEE_FIELDS,
  type ImportPreview,
  type InviteeField,
  type InviteeInput
} from '@shared/invitees'
import { normalizeInput, squish, stripAccents } from '@shared/normalize'

import { lerPdf } from './pdf'
import { InviteeImportError, type Tabela } from './tabela'

export { InviteeImportError }

/** Planilha de evento não passa disso; acima, é engano de arquivo. */
const MAX_ROWS = 50_000
const SAMPLE_SIZE = 3
/**
 * Até onde procurar a linha de títulos. Planilha exportada de sistema de
 * inscrição costuma abrir com nome do evento, data, local e linhas em branco
 * antes da tabela; uma dúzia e meia de linhas cobre isso com folga.
 */
const MAX_LINHAS_ATE_O_CABECALHO = 25
/** Abaixo disso a linha não é cabeçalho: são dois campos obrigatórios. */
const MIN_CAMPOS_NO_CABECALHO = 2
const MAX_SKIPPED_REPORTED = 20

const VAZIO: InviteeInput = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  company: '',
  jobTitle: '',
  ticketCode: '',
  badgeName: ''
}

/** Normaliza um cabeçalho para comparar: sem acento, minúsculo, sem pontuação. */
function normalizeHeader(value: string): string {
  return squish(stripAccents(String(value ?? '')))
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Divide uma linha de CSV respeitando aspas e o separador detectado. */
function parseCsvLine(linha: string, separador: string): string[] {
  const campos: string[] = []
  let atual = ''
  let entreAspas = false
  let i = 0

  while (i < linha.length) {
    const c = linha[i]
    if (entreAspas) {
      if (c === '"') {
        if (linha[i + 1] === '"') {
          atual += '"'
          i += 2
          continue
        }
        entreAspas = false
        i++
        continue
      }
      atual += c
      i++
      continue
    }
    if (c === '"') {
      entreAspas = true
      i++
      continue
    }
    if (c === separador) {
      campos.push(atual)
      atual = ''
      i++
      continue
    }
    atual += c
    i++
  }
  campos.push(atual)
  return campos
}

function lerCsv(file: string): Tabela {
  // Remove o BOM, que senão vira parte do primeiro cabeçalho.
  const texto = readFileSync(file, 'utf8').replace(/^﻿/, '')

  const linhas: string[] = []
  const numeros: number[] = []
  texto.split(/\r?\n/).forEach((linha, i) => {
    if (linha.trim().length === 0) return
    linhas.push(linha)
    numeros.push(i + 1)
  })
  if (linhas.length === 0) throw new InviteeImportError('O arquivo está vazio.')

  // Em pt-BR o separador costuma ser ';'. A conta sai de várias linhas, não só
  // da primeira: quando a lista começa depois de um título, a primeira linha
  // não tem separador nenhum.
  const amostra = linhas.slice(0, MAX_LINHAS_ATE_O_CABECALHO).join('\n')
  const separador = amostra.split(';').length > amostra.split(',').length ? ';' : ','

  const celulas = linhas.map((l) => parseCsvLine(l, separador).map((c) => squish(c)))
  return separarCabecalho(celulas, numeros)
}

/** Texto de uma célula, cuidando de valores ricos e fórmulas do ExcelJS. */
function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return ''
  if (typeof value === 'string') return squish(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toISOString()

  const rico = value as { richText?: Array<{ text: string }>; text?: string; result?: unknown }
  if (Array.isArray(rico.richText)) return squish(rico.richText.map((p) => p.text).join(''))
  if (typeof rico.text === 'string') return squish(rico.text)
  if (rico.result != null) return squish(String(rico.result))
  return ''
}

async function lerXlsx(file: string): Promise<Tabela> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(file)
  const ws = wb.worksheets[0]
  if (!ws) throw new InviteeImportError('A planilha não tem nenhuma aba.')

  const linhas: string[][] = []
  const numeros: number[] = []
  const total = Math.max(ws.rowCount, ws.actualRowCount ?? 0)
  const colunas = Math.max(ws.columnCount, 1)

  for (let r = 1; r <= total; r++) {
    const row = ws.getRow(r)
    const celulas: string[] = []
    for (let c = 1; c <= colunas; c++) celulas.push(cellText(row.getCell(c).value))
    if (celulas.some((v) => v !== '')) {
      linhas.push(celulas)
      numeros.push(r)
    }
  }

  if (linhas.length === 0) throw new InviteeImportError('A planilha está vazia.')
  return separarCabecalho(linhas, numeros)
}

/**
 * Acha a linha de títulos e descarta o que vier antes dela.
 *
 * Planilha exportada de sistema de inscrição quase nunca começa na tabela: vem
 * o nome do evento, a data, o local, uma linha em branco, e só então os
 * títulos das colunas. Tomar a primeira linha como cabeçalho recusaria o
 * arquivo inteiro e obrigaria o organizador a limpar a planilha antes de
 * importar — que é exatamente quando os dados se perdem.
 *
 * Cabeçalho é a linha que mais casa com os campos do formulário. Empate fica
 * com a primeira, para o cabeçalho repetido mais adiante não roubar o lugar.
 */
function separarCabecalho(linhas: string[][], numeros: number[]): Tabela {
  const limite = Math.min(linhas.length, MAX_LINHAS_ATE_O_CABECALHO)
  let escolhida = 0
  let melhor = 0

  for (let i = 0; i < limite; i++) {
    const campos = Object.keys(casarColunas(linhas[i] as string[]).mapa).length
    if (campos > melhor) {
      melhor = campos
      escolhida = i
    }
  }

  // Nenhuma linha parece cabeçalho: devolve a primeira, e quem chamou explica
  // o que faltou mostrando os títulos que o arquivo realmente tem.
  if (melhor < MIN_CAMPOS_NO_CABECALHO) escolhida = 0

  return {
    headers: linhas[escolhida] as string[],
    rows: linhas.slice(escolhida + 1),
    rowNumbers: numeros.slice(escolhida + 1)
  }
}

/**
 * Entre colunas de mesmo título, fica a que tem dados.
 *
 * Planilha de sistema de inscrição repete título: vem uma coluna "Telefone"
 * vazia, do ingresso, e outra "Telefone" preenchida, do formulário. Pegar
 * sempre a primeira perderia o telefone de todo mundo — em silêncio, que é o
 * pior jeito de perder.
 */
function escolherColuna(candidatos: number[], rows: string[][]): number {
  let escolhida = candidatos[0] as number
  if (candidatos.length === 1 || rows.length === 0) return escolhida

  let preenchidas = -1
  for (const i of candidatos) {
    let total = 0
    for (const linha of rows) if ((linha[i] ?? '') !== '') total++
    if (total > preenchidas) {
      preenchidas = total
      escolhida = i
    }
  }
  return escolhida
}

/**
 * Decide qual coluna da planilha alimenta cada campo do formulário.
 * As linhas entram no desempate; sem elas, o casamento olha só os títulos.
 */
function casarColunas(
  headers: string[],
  rows: string[][] = []
): {
  mapa: Partial<Record<InviteeField, number>>
  matched: Partial<Record<InviteeField, string>>
  ignored: string[]
} {
  const normalizados = headers.map(normalizeHeader)
  const mapa: Partial<Record<InviteeField, number>> = {}
  const matched: Partial<Record<InviteeField, string>> = {}
  const usados = new Set<number>()

  for (const [campo, aceitos] of Object.entries(INVITEE_HEADERS) as Array<
    [InviteeField, string[]]
  >) {
    const livres = normalizados
      .map((h, i) => ({ h, i }))
      .filter(({ h, i }) => !usados.has(i) && h !== '')

    // Igualdade exata primeiro; só depois "começa com", para "Nome" não
    // roubar a coluna de "Nome da empresa".
    let candidatos = livres.filter(({ h }) => aceitos.includes(h)).map(({ i }) => i)
    if (candidatos.length === 0) {
      candidatos = livres
        .filter(({ h }) => aceitos.some((a) => h.startsWith(a)))
        .map(({ i }) => i)
    }
    if (candidatos.length === 0) continue

    const indice = escolherColuna(candidatos, rows)
    mapa[campo] = indice
    matched[campo] = squish(headers[indice] as string)
    usados.add(indice)
  }

  const ignored = headers
    .map((h, i) => ({ h: squish(h), i }))
    .filter(({ h, i }) => h !== '' && !usados.has(i))
    .map(({ h }) => h)

  return { mapa, matched, ignored }
}

/**
 * Lista que traz o nome inteiro numa coluna só: o primeiro nome vira **Nome**
 * e todo o resto vira **Sobrenome**.
 *
 * Acontece o tempo todo — PDF escrito à mão, planilha com uma coluna
 * "Participante". Exigir a coluna separada deixaria o operador digitando
 * nome por nome no balcão, que é o que a lista existe para evitar. Guardar o
 * resto inteiro no sobrenome (e não só a segunda palavra) mantém a busca
 * funcionando para "Gilmar Junior Oliveira Biazon".
 */
function separarNome(inteiro: string): { firstName: string; lastName: string } {
  const partes = squish(inteiro)
    .split(' ')
    .filter((parte) => parte !== '')
  if (partes.length === 0) return { firstName: '', lastName: '' }
  return { firstName: partes[0] as string, lastName: partes.slice(1).join(' ') }
}

/** Monta uma pessoa a partir de uma linha, já normalizada como um cadastro. */
function montarPessoa(
  linha: string[],
  mapa: Partial<Record<InviteeField, number>>,
  nomeInteiro: boolean
): InviteeInput {
  const bruto: InviteeInput = { ...VAZIO }
  for (const [campo, coluna] of Object.entries(mapa) as Array<[InviteeField, number]>) {
    bruto[campo] = linha[coluna] ?? ''
  }
  if (nomeInteiro) {
    const { firstName, lastName } = separarNome(bruto.firstName)
    bruto.firstName = firstName
    bruto.lastName = lastName
  }
  // Mesma normalização dos cadastros: telefone vira texto com zero à esquerda
  // preservado, e-mail em minúsculas. O ingresso é guardado como veio — quem
  // compara é `normalizarIngresso`, na hora da busca.
  return {
    ...normalizeInput(bruto),
    ticketCode: squish(bruto.ticketCode),
    badgeName: squish(bruto.badgeName)
  }
}

/** Escolhe o leitor pela extensão. É o único lugar que conhece os formatos. */
async function lerTabela(file: string): Promise<Tabela> {
  if (!existsSync(file)) throw new InviteeImportError('Arquivo não encontrado.')

  const extensao = extname(file).toLowerCase()
  if (extensao === '.csv' || extensao === '.txt') return lerCsv(file)
  if (extensao === '.xlsx' || extensao === '.xlsm') return lerXlsx(file)
  if (extensao === '.pdf') return lerPdf(file)

  throw new InviteeImportError(
    `Formato não suportado (${extensao || 'sem extensão'}). Use .xlsx, .csv ou .pdf — no Excel ` +
      'ou no LibreOffice, "Salvar como" resolve.'
  )
}

/**
 * Lê o arquivo e descreve o que encontrou, sem gravar nada.
 * O que for confirmado depois é exatamente o que está na prévia.
 */
export async function previewInvitees(file: string): Promise<ImportPreview> {
  const tabela = await lerTabela(file)

  if (tabela.rows.length > MAX_ROWS) {
    throw new InviteeImportError(
      `A planilha tem ${tabela.rows.length} linhas, acima do limite de ${MAX_ROWS}.`
    )
  }

  const { mapa, matched, ignored } = casarColunas(tabela.headers, tabela.rows)

  if (REQUIRED_INVITEE_FIELDS.some((campo) => mapa[campo] === undefined)) {
    const encontrados = tabela.headers.filter((h) => squish(h) !== '').join(', ')
    throw new InviteeImportError(
      'Não encontrei a coluna de Nome. ' +
        `Os cabeçalhos do arquivo são: ${encontrados || '(nenhum)'}. ` +
        'Renomeie a coluna para "Nome" (e "Sobrenome", quando houver) e importe de novo.'
    )
  }

  // Sem coluna de sobrenome, a de nome traz o nome inteiro.
  const nomeInteiro = mapa.lastName === undefined

  const pessoas: InviteeInput[] = []
  const skipped: ImportPreview['skipped'] = []

  tabela.rows.forEach((linha, indice) => {
    const pessoa = montarPessoa(linha, mapa, nomeInteiro)

    if (!pessoa.firstName && !pessoa.lastName) {
      if (skipped.length < MAX_SKIPPED_REPORTED) {
        const linha = tabela.rowNumbers?.[indice] ?? indice + 2
        skipped.push({ row: linha, reason: 'sem nome e sem sobrenome' })
      }
      return
    }
    pessoas.push(pessoa)
  })

  return {
    file,
    source: basename(file),
    matched,
    ignoredColumns: ignored,
    totalRows: tabela.rows.length,
    validRows: pessoas.length,
    skipped,
    sample: pessoas.slice(0, SAMPLE_SIZE),
    ...(nomeInteiro ? { fullNameColumn: matched.firstName } : {})
  }
}

/**
 * Empresa de todos, informada na prévia.
 *
 * Lista de uma empresa só — o time de uma cooperativa, os convidados de um
 * patrocinador — costuma vir sem coluna de empresa. Só preenche quem veio
 * sem nenhuma: o que o arquivo traz tem precedência sobre o palpite.
 */
export function aplicarEmpresaPadrao(
  pessoas: InviteeInput[],
  empresa: string
): InviteeInput[] {
  const nome = squish(empresa)
  if (nome === '') return pessoas
  return pessoas.map((pessoa) =>
    pessoa.company.trim() === '' ? { ...pessoa, company: nome } : pessoa
  )
}

/** Relê o arquivo e devolve a lista pronta para gravar. */
export async function readInvitees(file: string): Promise<InviteeInput[]> {
  const previa = await previewInvitees(file)
  if (previa.validRows === 0) {
    throw new InviteeImportError('Nenhuma linha com nome foi encontrada na planilha.')
  }

  const tabela = await lerTabela(file)
  const { mapa } = casarColunas(tabela.headers, tabela.rows)
  const nomeInteiro = mapa.lastName === undefined

  const pessoas: InviteeInput[] = []
  for (const linha of tabela.rows) {
    const pessoa = montarPessoa(linha, mapa, nomeInteiro)
    if (!pessoa.firstName && !pessoa.lastName) continue
    pessoas.push(pessoa)
  }
  return pessoas
}

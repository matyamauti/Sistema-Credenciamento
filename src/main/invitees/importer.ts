/**
 * Leitura da planilha de inscritos (.xlsx ou .csv).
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
 * Nenhuma dependência do Electron: o leitor é exercitado direto pelos testes.
 */

import { existsSync, readFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import ExcelJS from 'exceljs'

import {
  INVITEE_HEADERS,
  REQUIRED_INVITEE_FIELDS,
  type ImportPreview,
  type InviteeField
} from '@shared/invitees'
import { normalizeInput, squish, stripAccents } from '@shared/normalize'
import type { ParticipantInput } from '@shared/types'

/** Planilha de evento não passa disso; acima, é engano de arquivo. */
const MAX_ROWS = 50_000
const SAMPLE_SIZE = 3
const MAX_SKIPPED_REPORTED = 20

export class InviteeImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InviteeImportError'
  }
}

const VAZIO: ParticipantInput = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  company: '',
  jobTitle: ''
}

/** Normaliza um cabeçalho para comparar: sem acento, minúsculo, sem pontuação. */
function normalizeHeader(value: string): string {
  return squish(stripAccents(String(value ?? '')))
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

interface Tabela {
  headers: string[]
  rows: string[][]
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
  const linhas = texto.split(/\r?\n/).filter((l) => l.trim().length > 0)
  if (linhas.length === 0) throw new InviteeImportError('O arquivo está vazio.')

  // Em pt-BR o separador costuma ser ';'; detecta pelo cabeçalho.
  const cabecalho = linhas[0] as string
  const separador = cabecalho.split(';').length > cabecalho.split(',').length ? ';' : ','

  const headers = parseCsvLine(cabecalho, separador).map((h) => squish(h))
  const rows = linhas.slice(1).map((l) => parseCsvLine(l, separador).map((c) => squish(c)))
  return { headers, rows }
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
  const total = Math.max(ws.rowCount, ws.actualRowCount ?? 0)
  const colunas = Math.max(ws.columnCount, 1)

  for (let r = 1; r <= total; r++) {
    const row = ws.getRow(r)
    const celulas: string[] = []
    for (let c = 1; c <= colunas; c++) celulas.push(cellText(row.getCell(c).value))
    if (celulas.some((v) => v !== '')) linhas.push(celulas)
  }

  const headers = linhas.shift()
  if (!headers) throw new InviteeImportError('A planilha está vazia.')
  return { headers, rows: linhas }
}

/** Decide qual coluna da planilha alimenta cada campo do formulário. */
function casarColunas(headers: string[]): {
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
    // Igualdade exata primeiro; só depois "começa com", para "Nome" não
    // roubar a coluna de "Nome da empresa".
    let indice = normalizados.findIndex(
      (h, i) => !usados.has(i) && h !== '' && aceitos.includes(h)
    )
    if (indice === -1) {
      indice = normalizados.findIndex(
        (h, i) => !usados.has(i) && h !== '' && aceitos.some((a) => h.startsWith(a))
      )
    }
    if (indice === -1) continue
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
 * Lê o arquivo e descreve o que encontrou, sem gravar nada.
 * O que for confirmado depois é exatamente o que está na prévia.
 */
export async function previewInvitees(file: string): Promise<ImportPreview> {
  if (!existsSync(file)) throw new InviteeImportError('Arquivo não encontrado.')

  const extensao = extname(file).toLowerCase()
  let tabela: Tabela
  if (extensao === '.csv' || extensao === '.txt') tabela = lerCsv(file)
  else if (extensao === '.xlsx' || extensao === '.xlsm') tabela = await lerXlsx(file)
  else {
    throw new InviteeImportError(
      `Formato não suportado (${extensao || 'sem extensão'}). Use .xlsx ou .csv — no Excel ou ` +
        'no LibreOffice, "Salvar como" resolve.'
    )
  }

  if (tabela.rows.length > MAX_ROWS) {
    throw new InviteeImportError(
      `A planilha tem ${tabela.rows.length} linhas, acima do limite de ${MAX_ROWS}.`
    )
  }

  const { mapa, matched, ignored } = casarColunas(tabela.headers)

  const faltando = REQUIRED_INVITEE_FIELDS.filter((campo) => mapa[campo] === undefined)
  if (faltando.length > 0) {
    const encontrados = tabela.headers.filter((h) => squish(h) !== '').join(', ')
    throw new InviteeImportError(
      `Não encontrei a coluna de ${faltando.join(' nem de ')}. ` +
        `Os cabeçalhos da planilha são: ${encontrados || '(nenhum)'}. ` +
        'Renomeie a coluna para "Nome" e "Sobrenome" e importe de novo.'
    )
  }

  const pessoas: ParticipantInput[] = []
  const skipped: ImportPreview['skipped'] = []

  tabela.rows.forEach((linha, indice) => {
    const bruto: ParticipantInput = { ...VAZIO }
    for (const [campo, coluna] of Object.entries(mapa) as Array<[InviteeField, number]>) {
      bruto[campo] = linha[coluna] ?? ''
    }

    // Mesma normalização dos cadastros: telefone vira texto com zero à
    // esquerda preservado, e-mail em minúsculas.
    const pessoa = normalizeInput(bruto)

    if (!pessoa.firstName && !pessoa.lastName) {
      if (skipped.length < MAX_SKIPPED_REPORTED) {
        skipped.push({ row: indice + 2, reason: 'sem nome e sem sobrenome' })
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
    sample: pessoas.slice(0, SAMPLE_SIZE)
  }
}

/** Relê o arquivo e devolve a lista pronta para gravar. */
export async function readInvitees(file: string): Promise<ParticipantInput[]> {
  const previa = await previewInvitees(file)
  if (previa.validRows === 0) {
    throw new InviteeImportError('Nenhuma linha com nome foi encontrada na planilha.')
  }

  const extensao = extname(file).toLowerCase()
  const tabela = extensao === '.csv' || extensao === '.txt' ? lerCsv(file) : await lerXlsx(file)
  const { mapa } = casarColunas(tabela.headers)

  const pessoas: ParticipantInput[] = []
  for (const linha of tabela.rows) {
    const bruto: ParticipantInput = { ...VAZIO }
    for (const [campo, coluna] of Object.entries(mapa) as Array<[InviteeField, number]>) {
      bruto[campo] = linha[coluna] ?? ''
    }
    const pessoa = normalizeInput(bruto)
    if (!pessoa.firstName && !pessoa.lastName) continue
    pessoas.push(pessoa)
  }
  return pessoas
}

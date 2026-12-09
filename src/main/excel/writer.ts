/**
 * Escrita da planilha .xlsx.
 *
 * Três garantias sustentam o resto do sistema:
 *
 * 1. **Idempotência** — cada linha carrega o `uuid` do cadastro na coluna
 *    "ID do registro". Antes de acrescentar qualquer linha, lemos os IDs que
 *    já estão no arquivo. Reexecutar uma sincronização nunca duplica.
 * 2. **Escrita atômica** — gravamos num arquivo temporário e só então
 *    renomeamos sobre o destino. Nunca existe um .xlsx meio escrito, e se a
 *    planilha estiver aberta no Excel o rename falha de forma detectável.
 * 3. **Telefone é texto** — valor gravado como string com formato '@', o que
 *    preserva zeros à esquerda e o prefixo +55.
 *
 * Nenhuma dependência do Electron: este módulo é exercitado direto pelos testes.
 */

import { constants, copyFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import ExcelJS from 'exceljs'

import { fileStamp } from '@shared/time'

export const SHEET_NAME = 'Credenciados'

export const HEADERS = ['Nome', 'Sobrenome', 'E-mail', 'Telefone'] as const

export const COL = {
  firstName: 1,
  lastName: 2,
  email: 3,
  phone: 4,
  uuid: 5
} as const

const COLUMN_WIDTHS = [22, 24, 34, 18]
const HEADER_ROW = 1
const ID_HEADER = 'ID do registro'
const LEGACY_ID_COLUMN = 8

export interface SheetRecord {
  uuid: string
  firstName: string
  lastName: string
  email: string
  phone: string
}

export interface SyncOutcome {
  appended: number
  updated: number
  /** uuid -> linha onde o registro ficou. */
  rowIndex: Map<string, number>
  createdFile: boolean
}

/**
 * A planilha existe mas não foi criada por este aplicativo (ou perdeu a coluna
 * de ID). Falhamos de forma explícita em vez de acrescentar linhas que depois
 * não poderíamos reconciliar.
 */
export class IncompatibleSheetError extends Error {
  constructor(public readonly file: string) {
    super(
      'A planilha encontrada não tem a coluna "ID do registro" e não pode ser ' +
        'atualizada com segurança. Use "Regerar planilha do zero" em Configurações.'
    )
    this.name = 'IncompatibleSheetError'
  }
}

const LOCK_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ETXTBSY'])

/** Arquivo em uso (tipicamente aberto no Excel) ou sem permissão de escrita. */
export function isLockError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code
  return code != null && LOCK_CODES.has(code)
}

type Sheet = ExcelJS.Worksheet

function findIdColumn(ws: Sheet): number | undefined {
  const row = ws.getRow(HEADER_ROW)
  const nameHeader = String(row.getCell(COL.firstName).value ?? '').trim()
  if (nameHeader !== HEADERS[0]) return undefined

  return [COL.uuid, LEGACY_ID_COLUMN].find(
    (column) => String(row.getCell(column).value ?? '').trim() === ID_HEADER
  )
}

function writeHeader(ws: Sheet): void {
  const row = ws.getRow(HEADER_ROW)
  HEADERS.forEach((title, i) => {
    row.getCell(i + 1).value = title
  })
  row.getCell(COL.uuid).value = ID_HEADER
}

function applyFormatting(ws: Sheet): void {
  COLUMN_WIDTHS.forEach((width, i) => {
    ws.getColumn(i + 1).width = width
  })

  const header = ws.getRow(HEADER_ROW)
  header.font = { bold: true }
  header.alignment = { vertical: 'middle' }
  header.height = 20

  // Formato texto na coluna inteira: protege o telefone mesmo se o operador
  // digitar algo direto na planilha depois.
  ws.getColumn(COL.phone).numFmt = '@'
  ws.getColumn(COL.phone).alignment = { horizontal: 'left' }
  const id = ws.getColumn(COL.uuid)
  id.numFmt = '@'
  id.hidden = true

  ws.views = [{ state: 'frozen', ySplit: HEADER_ROW }]
  ws.autoFilter = {
    from: { row: HEADER_ROW, column: 1 },
    to: { row: Math.max(HEADER_ROW, ws.rowCount), column: COL.uuid }
  }
}

function writeRecord(ws: Sheet, rowIndex: number, record: SheetRecord): void {
  const row = ws.getRow(rowIndex)
  row.getCell(COL.firstName).value = record.firstName
  row.getCell(COL.lastName).value = record.lastName
  row.getCell(COL.email).value = record.email

  const phone = row.getCell(COL.phone)
  if (record.phone) {
    phone.value = record.phone
    phone.numFmt = '@'
    phone.alignment = { horizontal: 'left' }
  } else {
    phone.value = null
  }

  const id = row.getCell(COL.uuid)
  id.value = record.uuid
  id.numFmt = '@'
}

function buildIndex(ws: Sheet, idColumn: number): Map<string, number> {
  const index = new Map<string, number>()
  const last = Math.max(ws.rowCount, ws.actualRowCount ?? 0)
  for (let r = HEADER_ROW + 1; r <= last; r++) {
    const raw = ws.getRow(r).getCell(idColumn).value
    const uuid = raw == null ? '' : String(raw).trim()
    if (uuid) index.set(uuid, r)
  }
  return index
}

async function openWorkbook(
  file: string
): Promise<{ wb: ExcelJS.Workbook; ws: Sheet; createdFile: boolean; idColumn: number }> {
  const wb = new ExcelJS.Workbook()
  if (!existsSync(file)) {
    const ws = wb.addWorksheet(SHEET_NAME)
    writeHeader(ws)
    return { wb, ws, createdFile: true, idColumn: COL.uuid }
  }

  await wb.xlsx.readFile(file)
  const ws = wb.getWorksheet(SHEET_NAME) ?? wb.worksheets[0]
  if (!ws) {
    const fresh = wb.addWorksheet(SHEET_NAME)
    writeHeader(fresh)
    return { wb, ws: fresh, createdFile: false, idColumn: COL.uuid }
  }
  if (ws.rowCount === 0) writeHeader(ws)
  const idColumn = findIdColumn(ws)
  if (!idColumn) throw new IncompatibleSheetError(file)
  return { wb, ws, createdFile: false, idColumn }
}

function backUpLegacyLayout(file: string, backupDir: string): void {
  mkdirSync(backupDir, { recursive: true })
  const ext = extname(file)
  // Uma planilha bloqueada pode passar por várias tentativas sem mudar de conteúdo.
  const stamp = Math.trunc(statSync(file).mtimeMs)
  const backup = join(backupDir, `${basename(file, ext)}-layout-anterior-${stamp}${ext}`)
  try {
    copyFileSync(file, backup, constants.COPYFILE_EXCL)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}

async function writeAtomic(wb: ExcelJS.Workbook, file: string): Promise<void> {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  try {
    await wb.xlsx.writeFile(tmp)
    // No Windows, rename substitui o destino; se o Excel mantiver o arquivo
    // aberto, falha com EPERM/EBUSY — exatamente o caso que tratamos como
    // "planilha bloqueada", deixando a pendência para nova tentativa.
    renameSync(tmp, file)
  } catch (error) {
    try {
      if (existsSync(tmp)) rmSync(tmp, { force: true })
    } catch {
      // Temporário remanescente não impede a próxima tentativa.
    }
    throw error
  }
}

/** uuid -> linha, lendo apenas o arquivo (sem alterar nada). */
export async function readIdIndex(file: string): Promise<Map<string, number>> {
  if (!existsSync(file)) return new Map()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(file)
  const ws = wb.getWorksheet(SHEET_NAME) ?? wb.worksheets[0]
  if (!ws) return new Map()
  const idColumn = findIdColumn(ws)
  if (!idColumn) throw new IncompatibleSheetError(file)
  return buildIndex(ws, idColumn)
}

/**
 * Grava os registros informados. Um `uuid` já presente é reescrito na MESMA
 * linha (é o caminho da correção de cadastro); um `uuid` novo é acrescentado
 * no fim. Por isso o tipo de operação da outbox é irrelevante aqui — o que
 * manda é o estado atual do arquivo.
 */
export async function syncRecords(
  file: string,
  records: SheetRecord[],
  backupDir?: string,
  removedUuids: string[] = []
): Promise<SyncOutcome> {
  const { wb, ws, createdFile, idColumn } = await openWorkbook(file)
  if (idColumn === LEGACY_ID_COLUMN) {
    if (backupDir) backUpLegacyLayout(file, backupDir)
    // Retira Empresa, Cargo e Data/Hora, depois Balcão. O ID passa de H para E.
    ws.spliceColumns(COL.uuid, LEGACY_ID_COLUMN - COL.uuid)
    ws.spliceColumns(COL.uuid + 1, 1)
    writeHeader(ws)
  }
  let index = buildIndex(ws, COL.uuid)
  const removedRows = removedUuids
    .map((uuid) => index.get(uuid))
    .filter((row) => row !== undefined)
    .sort((a, b) => b - a)
  for (const row of removedRows) ws.spliceRows(row, 1)
  if (removedRows.length > 0) index = buildIndex(ws, COL.uuid)
  // Uma remoção pode mudar as posições de registros fora do lote.
  const rowIndex = removedUuids.length > 0 ? new Map(index) : new Map<string, number>()
  let appended = 0
  let updated = 0

  let nextRow = Math.max(HEADER_ROW, ws.rowCount, ...index.values())

  for (const record of records) {
    const existing = index.get(record.uuid)
    if (existing != null) {
      writeRecord(ws, existing, record)
      rowIndex.set(record.uuid, existing)
      updated++
      continue
    }
    nextRow += 1
    writeRecord(ws, nextRow, record)
    index.set(record.uuid, nextRow)
    rowIndex.set(record.uuid, nextRow)
    appended++
  }

  applyFormatting(ws)
  await writeAtomic(wb, file)
  return { appended, updated, rowIndex, createdFile }
}

export interface RegenerateOutcome {
  rows: number
  backupPath: string | null
  rowIndex: Map<string, number>
}

/**
 * Reconstrói a planilha inteira a partir dos registros informados, guardando
 * uma cópia da anterior. É o caminho de recuperação quando o arquivo foi
 * apagado, corrompido ou ficou fora de sincronia.
 */
export async function regenerate(
  file: string,
  records: SheetRecord[],
  backupDir: string
): Promise<RegenerateOutcome> {
  let backupPath: string | null = null
  if (existsSync(file)) {
    mkdirSync(backupDir, { recursive: true })
    const ext = extname(file) || '.xlsx'
    const name = basename(file, ext)
    backupPath = join(backupDir, `${name}-backup-${fileStamp(new Date())}${ext}`)
    copyFileSync(file, backupPath)
  }

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(SHEET_NAME)
  writeHeader(ws)

  const rowIndex = new Map<string, number>()
  records.forEach((record, i) => {
    const row = HEADER_ROW + 1 + i
    writeRecord(ws, row, record)
    rowIndex.set(record.uuid, row)
  })

  applyFormatting(ws)
  await writeAtomic(wb, file)
  return { rows: records.length, backupPath, rowIndex }
}

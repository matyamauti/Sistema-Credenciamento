import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  COL,
  HEADERS,
  IncompatibleSheetError,
  SHEET_NAME,
  readIdIndex,
  regenerate,
  syncRecords,
  type SheetRecord
} from '../src/main/excel/writer'
import { makeEnv, readSheet, type TestEnv } from './helpers'

let env: TestEnv

beforeEach(() => {
  env = makeEnv()
  mkdirSync(dirname(env.excelFile), { recursive: true })
})

afterEach(() => {
  env.cleanup()
})

let seq = 0

function record(overrides: Partial<SheetRecord> = {}): SheetRecord {
  seq += 1
  return {
    uuid: `uuid-${seq}`,
    firstName: 'Maria',
    lastName: `Souza ${seq}`,
    email: `maria${seq}@acme.com.br`,
    phone: '11987654321',
    ...overrides
  }
}

describe('criação da planilha', () => {
  it('grava os quatro campos de contato e mantém o ID em coluna oculta', async () => {
    await syncRecords(env.excelFile, [record()])
    expect(existsSync(env.excelFile)).toBe(true)

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(env.excelFile)
    const ws = wb.getWorksheet(SHEET_NAME)
    expect(ws).toBeDefined()
    expect(ws!.getRow(1).values).toEqual([
      , 'Nome', 'Sobrenome', 'E-mail', 'Telefone', 'ID do registro'
    ])
    expect(ws!.columns.filter((column) => !column.hidden).map((column) => column.number))
      .toEqual([1, 2, 3, 4])
    expect(ws!.getColumn(COL.uuid).hidden).toBe(true)
  })

  it('congela o cabeçalho e liga o filtro', async () => {
    await syncRecords(env.excelFile, [record()])
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(env.excelFile)
    const ws = wb.getWorksheet(SHEET_NAME)!
    expect(ws.views?.[0]?.state).toBe('frozen')
    expect(ws.autoFilter).toBe('A1:E2')
  })

  it('cria a pasta de destino se ela não existir', async () => {
    const nested = join(env.dir, 'a', 'b', 'c', 'planilha.xlsx')
    await syncRecords(nested, [record()])
    expect(existsSync(nested)).toBe(true)
  })
})

describe('telefone preservado como texto', () => {
  it('mantém zeros à esquerda', async () => {
    await syncRecords(env.excelFile, [record({ phone: '011998877665' })])
    const sheet = await readSheet(env.excelFile)
    const cell = sheet.phoneCell(2)
    expect(typeof cell.value).toBe('string')
    expect(cell.value).toBe('011998877665')
    expect(cell.numFmt).toBe('@')
  })

  it('mantém o prefixo +55', async () => {
    await syncRecords(env.excelFile, [record({ phone: '+5511987654321' })])
    const sheet = await readSheet(env.excelFile)
    expect(sheet.phoneCell(2).value).toBe('+5511987654321')
  })

  it('deixa a célula vazia quando não há telefone', async () => {
    await syncRecords(env.excelFile, [record({ phone: '' })])
    const sheet = await readSheet(env.excelFile)
    expect(sheet.phoneCell(2).value == null).toBe(true)
  })
})

describe('migração de planilha existente', () => {
  it.each([true, false])('preserva linhas e backup no formato antigo (balcão: %s)', async (origin) => {
    const original = record({ phone: '011998877665' })
    const unchanged = record({ phone: '+5511987654321' })
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet(SHEET_NAME)
    ws.addRow([
      ...HEADERS, 'Empresa', 'Cargo', 'Data/Hora do cadastro', 'ID do registro',
      ...(origin ? ['Balcão'] : [])
    ])
    ws.addRow([
      original.firstName, original.lastName, original.email, original.phone,
      'Empresa da etiqueta', 'Cargo da etiqueta', new Date(), original.uuid,
      ...(origin ? ['Balcão 1'] : [])
    ])
    ws.addRow([
      unchanged.firstName, unchanged.lastName, unchanged.email, unchanged.phone,
      'Outra empresa', 'Outro cargo', new Date(), unchanged.uuid,
      ...(origin ? ['Balcão 2'] : [])
    ])
    await wb.xlsx.writeFile(env.excelFile)

    expect((await readIdIndex(env.excelFile)).get(original.uuid)).toBe(2)
    const output = await syncRecords(env.excelFile, [{ ...original, firstName: 'Ana' }], env.backupDir)
    expect(output.updated).toBe(1)
    expect(output.appended).toBe(0)
    expect(output.rowIndex.get(original.uuid)).toBe(2)

    const migrated = new ExcelJS.Workbook()
    await migrated.xlsx.readFile(env.excelFile)
    const sheet = migrated.getWorksheet(SHEET_NAME)!
    expect(sheet.getRow(1).values).toEqual([
      , 'Nome', 'Sobrenome', 'E-mail', 'Telefone', 'ID do registro'
    ])
    expect(sheet.getRow(2).values).toEqual([
      , 'Ana', original.lastName, original.email, original.phone, original.uuid
    ])
    expect(sheet.getRow(3).values).toEqual([
      , unchanged.firstName, unchanged.lastName, unchanged.email, unchanged.phone, unchanged.uuid
    ])
    expect(sheet.getColumn(COL.uuid).hidden).toBe(true)

    const backups = readdirSync(env.backupDir)
    const backup = new ExcelJS.Workbook()
    await backup.xlsx.readFile(join(env.backupDir, backups[0]!))
    expect(backup.getWorksheet(SHEET_NAME)!.getCell('E2').value).toBe('Empresa da etiqueta')
  })
})

describe('idempotência', () => {
  it('sincronizar os mesmos registros duas vezes não duplica linha', async () => {
    const records = [record(), record(), record()]

    const first = await syncRecords(env.excelFile, records)
    expect(first.appended).toBe(3)
    expect(first.updated).toBe(0)

    const second = await syncRecords(env.excelFile, records)
    expect(second.appended).toBe(0)
    expect(second.updated).toBe(3)

    const sheet = await readSheet(env.excelFile)
    expect(sheet.rowCount).toBe(3)
    expect(new Set(sheet.rows.map((r) => r.uuid)).size).toBe(3)
  })

  it('reescreve a MESMA linha quando o registro é corrigido', async () => {
    const original = record({ firstName: 'Mara' })
    await syncRecords(env.excelFile, [record(), original, record()])

    const before = await readSheet(env.excelFile)
    const originalRow = before.rows.find((r) => r.uuid === original.uuid)?.row

    const outcome = await syncRecords(env.excelFile, [
      { ...original, firstName: 'Maria', email: 'maria@exemplo.com.br' }
    ])
    expect(outcome.appended).toBe(0)
    expect(outcome.updated).toBe(1)

    const after = await readSheet(env.excelFile)
    expect(after.rowCount).toBe(3)
    const updated = after.rows.find((r) => r.uuid === original.uuid)
    expect(updated?.row).toBe(originalRow)
    expect(updated?.firstName).toBe('Maria')
    expect(updated?.email).toBe('maria@exemplo.com.br')
  })

  it('acrescenta no fim sem sobrescrever o que já existe', async () => {
    await syncRecords(env.excelFile, [record(), record()])
    await syncRecords(env.excelFile, [record()])
    const sheet = await readSheet(env.excelFile)
    expect(sheet.rowCount).toBe(3)
    expect(sheet.rows.map((r) => r.row)).toEqual([2, 3, 4])
  })

  it('devolve o mapa uuid -> linha', async () => {
    const a = record()
    const b = record()
    const outcome = await syncRecords(env.excelFile, [a, b])
    expect(outcome.rowIndex.get(a.uuid)).toBe(2)
    expect(outcome.rowIndex.get(b.uuid)).toBe(3)
  })
})

describe('leitura do índice de IDs', () => {
  it('devolve mapa vazio quando o arquivo não existe', async () => {
    expect((await readIdIndex(join(env.dir, 'nao-existe.xlsx'))).size).toBe(0)
  })

  it('lê os IDs já gravados', async () => {
    const a = record()
    await syncRecords(env.excelFile, [a])
    const index = await readIdIndex(env.excelFile)
    expect(index.get(a.uuid)).toBe(2)
  })
})

describe('planilha estranha ao aplicativo', () => {
  it('recusa atualizar um arquivo sem a coluna de ID', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet(SHEET_NAME)
    ws.addRow(['Qualquer', 'Outra', 'Planilha'])
    ws.addRow(['dado', 'dado', 'dado'])
    await wb.xlsx.writeFile(env.excelFile)

    await expect(syncRecords(env.excelFile, [record()])).rejects.toThrow(IncompatibleSheetError)
    await expect(readIdIndex(env.excelFile)).rejects.toThrow(IncompatibleSheetError)
  })

  it('não deixa arquivo temporário para trás quando falha', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet(SHEET_NAME)
    ws.addRow(['Outra'])
    await wb.xlsx.writeFile(env.excelFile)

    await syncRecords(env.excelFile, [record()]).catch(() => undefined)
    const leftovers = readdirSync(dirname(env.excelFile)).filter((f) => f.includes('.tmp'))
    expect(leftovers).toEqual([])
  })
})

describe('regeração da planilha', () => {
  it('reconstrói a partir dos registros e guarda backup da anterior', async () => {
    const records = [record(), record()]
    await syncRecords(env.excelFile, records)

    const outcome = await regenerate(env.excelFile, records, env.backupDir)
    expect(outcome.rows).toBe(2)
    expect(outcome.backupPath).toBeTruthy()
    expect(existsSync(outcome.backupPath!)).toBe(true)
    expect(readdirSync(env.backupDir).some((f) => f.includes('-backup-'))).toBe(true)

    const sheet = await readSheet(env.excelFile)
    expect(sheet.rowCount).toBe(2)
  })

  it('recria o arquivo apagado sem gerar backup', async () => {
    const records = [record(), record(), record()]
    const outcome = await regenerate(env.excelFile, records, env.backupDir)
    expect(outcome.backupPath).toBeNull()
    expect(outcome.rows).toBe(3)
    expect((await readSheet(env.excelFile)).rowCount).toBe(3)
  })

  it('a planilha regerada confere linha a linha com os registros', async () => {
    const records = [
      record({ firstName: 'Ana', phone: '011998877665' }),
      record({ firstName: 'Bruno', phone: '+5521999998888' })
    ]
    await regenerate(env.excelFile, records, env.backupDir)

    const sheet = await readSheet(env.excelFile)
    expect(sheet.rowCount).toBe(records.length)
    records.forEach((expected, i) => {
      const actual = sheet.rows[i]
      expect(actual?.uuid).toBe(expected.uuid)
      expect(actual?.firstName).toBe(expected.firstName)
      expect(actual?.email).toBe(expected.email)
      expect(actual?.phone ?? '').toBe(expected.phone)
    })
  })

  it('a cópia de backup continua legível', async () => {
    const records = [record()]
    await syncRecords(env.excelFile, records)
    const outcome = await regenerate(env.excelFile, records, env.backupDir)

    const copy = join(env.dir, 'copia.xlsx')
    copyFileSync(outcome.backupPath!, copy)
    expect((await readSheet(copy)).rowCount).toBe(1)
  })
})

describe('arquivo corrompido', () => {
  it('propaga erro de leitura em vez de apagar dados', async () => {
    const broken = join(env.dir, 'quebrado.xlsx')
    writeFileSync(broken, 'isto não é um xlsx')
    await expect(syncRecords(broken, [record()])).rejects.toThrow()
    expect(existsSync(broken)).toBe(true)
  })
})

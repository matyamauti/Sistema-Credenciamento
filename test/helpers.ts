import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'

import type { ParticipantInput } from '@shared/types'

import { openDatabase } from '../src/main/db/index'
import type { Db } from '../src/main/db/types'
import { COL, SHEET_NAME } from '../src/main/excel/writer'

export interface TestEnv {
  db: Db
  dir: string
  dbFile: string
  excelFile: string
  backupDir: string
  cleanup(): void
}

export function makeEnv(): TestEnv {
  const dir = mkdtempSync(join(tmpdir(), 'cred-test-'))
  const dbFile = join(dir, 'credenciamento.db')
  const backupDir = join(dir, 'backups')
  const { db } = openDatabase(dbFile, { backupDir })
  return {
    db,
    dir,
    dbFile,
    backupDir,
    excelFile: join(dir, 'planilha', 'credenciados.xlsx'),
    cleanup() {
      try {
        db.close()
      } catch {
        // já fechado
      }
      // No Windows um handle recém-liberado pode atrasar alguns milissegundos.
      for (let attempt = 0; attempt < 10; attempt++) {
        try {
          rmSync(dir, { recursive: true, force: true })
          return
        } catch {
          sleepBusy(50)
        }
      }
    }
  }
}

let counter = 0

export function input(overrides: Partial<ParticipantInput> = {}): ParticipantInput {
  counter += 1
  return {
    firstName: 'Maria',
    lastName: `Souza ${counter}`,
    email: `maria${counter}@acme.com.br`,
    phone: '11987654321',
    company: 'Acme',
    jobTitle: 'Gerente',
    ...overrides
  }
}

export function token(): string {
  counter += 1
  return `tok-${counter}-${Date.now()}`
}

export interface SheetDump {
  rows: Array<Record<string, unknown>>
  phoneCell(row: number): { value: unknown; numFmt: string | undefined }
  rowCount: number
}

export async function readSheet(file: string): Promise<SheetDump> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(file)
  const ws = wb.getWorksheet(SHEET_NAME)
  if (!ws) throw new Error(`Aba ${SHEET_NAME} não encontrada em ${file}`)

  const rows: Array<Record<string, unknown>> = []
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r)
    const uuid = row.getCell(COL.uuid).value
    if (uuid == null || String(uuid).trim() === '') continue
    rows.push({
      row: r,
      firstName: row.getCell(COL.firstName).value,
      lastName: row.getCell(COL.lastName).value,
      email: row.getCell(COL.email).value,
      phone: row.getCell(COL.phone).value,
      uuid: String(uuid)
    })
  }

  return {
    rows,
    rowCount: rows.length,
    phoneCell(row) {
      const cell = ws.getRow(row).getCell(COL.phone)
      return { value: cell.value, numFmt: cell.numFmt }
    }
  }
}

/**
 * Mantém o arquivo aberto como o Excel faz: leitura permitida para terceiros,
 * escrita e rename bloqueados. É assim que reproduzimos "planilha aberta no
 * Excel" sem o Excel instalado.
 */
export class FileLock {
  private child: ChildProcess | null = null
  private file = ''

  static async acquire(file: string): Promise<FileLock> {
    const lock = new FileLock()
    lock.file = file
    const script = [
      `$ErrorActionPreference='Stop'`,
      `$f=[System.IO.File]::Open(${psQuote(file)},'Open','ReadWrite','Read')`,
      `Write-Output 'READY'`,
      `while ($true) { Start-Sleep -Milliseconds 500 }`
    ].join('; ')

    const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
    lock.child = child

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout ao travar o arquivo')), 20_000)
      let out = ''
      let err = ''
      child.stdout?.on('data', (chunk) => {
        out += String(chunk)
        if (out.includes('READY')) {
          clearTimeout(timer)
          resolve()
        }
      })
      child.stderr?.on('data', (chunk) => {
        err += String(chunk)
      })
      child.on('exit', (code) => {
        clearTimeout(timer)
        reject(new Error(`PowerShell encerrou (${code}) antes de travar: ${err || out}`))
      })
    })

    return lock
  }

  /**
   * Encerra o processo que mantém o arquivo aberto e espera até que ele volte a
   * aceitar escrita — matar o processo não devolve o handle instantaneamente.
   */
  async release(): Promise<void> {
    const child = this.child
    this.child = null
    if (!child) return

    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill()
    await Promise.race([exited, delay(5_000)])
    await waitWritable(this.file)
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitWritable(file: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      closeSync(openSync(file, 'r+'))
      return
    } catch {
      await delay(50)
    }
  }
  throw new Error(`Arquivo continua bloqueado: ${file}`)
}

function sleepBusy(ms: number): void {
  const until = Date.now() + ms
  while (Date.now() < until) {
    // espera curta e síncrona, usada apenas na limpeza dos testes
  }
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

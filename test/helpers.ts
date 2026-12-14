import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'

import type { InviteeInput } from '@shared/invitees'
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

/**
 * Um inscrito da lista: os campos do formulário mais o que só a lista traz.
 * Sem ingresso por padrão — é o caso de quem veio de um PDF de convidados.
 */
export function inscrito(overrides: Partial<InviteeInput> = {}): InviteeInput {
  return { ...input(), ticketCode: '', badgeName: '', ...overrides }
}

export function token(): string {
  counter += 1
  return `tok-${counter}-${Date.now()}`
}

/** Uma célula de PDF: texto e onde ele começa na página. */
export interface PdfCell {
  x: number
  text: string
}

export interface PdfLine {
  /** Altura na página; no PDF o eixo y cresce para cima. */
  y: number
  cells: PdfCell[]
}

/**
 * Escreve um PDF mínimo, de verdade, com o texto posicionado onde se pede.
 *
 * É assim que os testes do leitor de PDF exercitam o caminho inteiro — o
 * pdfjs abre este arquivo como abriria o de um sistema de inscrição. Fonte
 * Helvetica com WinAnsiEncoding: acento é um byte só, como na maioria das
 * listas em português.
 */
export function writePdf(file: string, pages: PdfLine[][]): string {
  const escapar = (texto: string): string => texto.replace(/([()\\])/g, '\\$1')

  const conteudos = pages.map((linhas) =>
    linhas
      .flatMap(({ y, cells }) =>
        cells.map(({ x, text }) => `BT /F1 10 Tf 1 0 0 1 ${x} ${y} Tm (${escapar(text)}) Tj ET`)
      )
      .join('\n')
  )

  // Objetos: 1 catálogo, 2 árvore de páginas, 3 fonte, depois página+conteúdo
  // de cada folha, em pares.
  const primeiraPagina = 4
  const idsDePagina = pages.map((_, i) => primeiraPagina + i * 2)
  const objetos: string[] = [
    `<</Type/Catalog/Pages 2 0 R>>`,
    `<</Type/Pages/Kids[${idsDePagina.map((id) => `${id} 0 R`).join(' ')}]/Count ${pages.length}>>`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>'
  ]
  conteudos.forEach((conteudo, i) => {
    objetos.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>` +
        `/Contents ${(idsDePagina[i] as number) + 1} 0 R>>`
    )
    objetos.push(
      `<</Length ${Buffer.byteLength(conteudo, 'latin1')}>>\nstream\n${conteudo}\nendstream`
    )
  })

  let pdf = '%PDF-1.4\n'
  const posicoes: number[] = []
  objetos.forEach((corpo, i) => {
    posicoes.push(Buffer.byteLength(pdf, 'latin1'))
    pdf += `${i + 1} 0 obj\n${corpo}\nendobj\n`
  })
  const inicioXref = Buffer.byteLength(pdf, 'latin1')
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`
  for (const posicao of posicoes) pdf += `${String(posicao).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<</Size ${objetos.length + 1}/Root 1 0 R>>\nstartxref\n${inicioXref}\n%%EOF\n`

  writeFileSync(file, Buffer.from(pdf, 'latin1'))
  return file
}

/** Uma linha de tabela: cada texto na coluna correspondente. */
export function pdfRow(y: number, textos: string[], colunas: number[]): PdfLine {
  return {
    y,
    cells: textos.map((text, i) => ({ x: colunas[i] as number, text }))
  }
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

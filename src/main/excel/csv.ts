/**
 * Exportação em CSV, para ler os cadastros sem Excel.
 *
 * Três decisões que fazem o arquivo abrir certo em português:
 *
 * 1. **Separador ponto e vírgula.** No Brasil a vírgula é separador decimal,
 *    então Excel e LibreOffice em pt-BR esperam `;`. O Google Sheets detecta
 *    sozinho.
 * 2. **UTF-8 com BOM.** Sem o BOM, o Excel lê o arquivo como ANSI e destrói os
 *    acentos. Com ele, Excel, LibreOffice e Sheets acertam.
 * 3. **Telefone na forma `="..."`.** CSV não carrega formatação de célula: um
 *    telefone como `011987654321` viraria número e perderia o zero à esquerda,
 *    que é justamente o que o resto do sistema protege. A forma `="..."` é
 *    entendida como texto pelo Excel, pelo LibreOffice e pelo Google Sheets.
 */

import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { HEADERS, type SheetRecord } from './writer'

export const CSV_SEPARATOR = ';'
const BOM = '﻿'
const EOL = '\r\n'

/** Envolve em aspas quando o conteúdo tem separador, aspas ou quebra de linha. */
function escapeField(value: string): string {
  if (value === '') return ''
  if (/[;"\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

/** Marca o valor como texto para qualquer leitor de planilha. */
function asText(value: string): string {
  return `="${value.replace(/"/g, '""')}"`
}

export function toCsv(records: SheetRecord[]): string {
  const lines: string[] = [HEADERS.map(escapeField).join(CSV_SEPARATOR)]

  for (const record of records) {
    lines.push(
      [
        escapeField(record.firstName),
        escapeField(record.lastName),
        escapeField(record.email),
        record.phone ? escapeField(asText(record.phone)) : ''
      ].join(CSV_SEPARATOR)
    )
  }

  return BOM + lines.join(EOL) + EOL
}

/** Escrita atômica, pelo mesmo motivo da planilha: nunca um arquivo pela metade. */
export function writeCsv(file: string, records: SheetRecord[]): number {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  try {
    writeFileSync(tmp, toCsv(records), 'utf8')
    renameSync(tmp, file)
  } catch (error) {
    try {
      if (existsSync(tmp)) rmSync(tmp, { force: true })
    } catch {
      // Temporário remanescente não impede a próxima tentativa.
    }
    throw error
  }
  return records.length
}

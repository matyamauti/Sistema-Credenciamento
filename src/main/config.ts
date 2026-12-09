/**
 * Configurações do aplicativo persistidas na tabela `settings`.
 *
 * Ficam no banco (e não num JSON solto) para que as migrações versionadas
 * cubram dados e configuração de impressão de uma só vez — é isso que faz uma
 * atualização do aplicativo preservar a impressora já escolhida no notebook.
 */

import { join } from 'node:path'

import { EVENT_LABEL } from '@shared/label'
import type { AppSettings } from '@shared/types'

import type { Db } from './db/types'
import { getAllRaw, setManyRaw } from './db/repositories/settings'
import { fileToken } from './util/paths'

/** Porta padrão da Central. Acima de 1024, para não exigir administrador. */
export const DEFAULT_SERVER_PORT = 45777

export function defaultSettings(defaultExcelDir: string, counterName = ''): AppSettings {
  return {
    // Balcão é o padrão: sem Central configurada, a máquina opera sozinha,
    // exatamente como antes da rede existir.
    role: 'balcao',
    counterName,
    serverAddress: '',
    pairingCode: '',
    serverPort: DEFAULT_SERVER_PORT,

    printerName: '',
    ...EVENT_LABEL,
    silentPrint: true,
    excelDir: defaultExcelDir,
    eventName: '',
    backgroundImage: null,
    scrimOpacity: 0.55
  }
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

function num(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = raw == null ? NaN : Number(raw)
  return Number.isFinite(parsed) ? clamp(parsed, min, max) : fallback
}

export function loadSettings(
  db: Db,
  defaultExcelDir: string,
  defaultCounterName = ''
): AppSettings {
  const raw = getAllRaw(db)
  const base = defaultSettings(defaultExcelDir, defaultCounterName)
  return {
    role: raw.role === 'central' ? 'central' : 'balcao',
    counterName: raw.counterName?.trim() ? raw.counterName : base.counterName,
    serverAddress: raw.serverAddress?.trim() ?? base.serverAddress,
    pairingCode: raw.pairingCode?.trim() ?? base.pairingCode,
    serverPort: num(raw.serverPort, base.serverPort, 1025, 65535),

    printerName: raw.printerName ?? base.printerName,
    ...EVENT_LABEL,
    silentPrint: raw.silentPrint == null ? base.silentPrint : raw.silentPrint === 'true',
    excelDir: raw.excelDir?.trim() ? raw.excelDir : base.excelDir,
    eventName: raw.eventName ?? base.eventName,
    backgroundImage: raw.backgroundImage?.trim() ? raw.backgroundImage : null,
    scrimOpacity: num(raw.scrimOpacity, base.scrimOpacity, 0, 0.9)
  }
}

export function saveSettings(
  db: Db,
  defaultExcelDir: string,
  patch: Partial<AppSettings>,
  defaultCounterName = ''
): AppSettings {
  const entries: Record<string, string> = {}
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || Object.hasOwn(EVENT_LABEL, key) || key === 'printerOffsetXmm') continue
    entries[key] = value === null ? '' : String(value)
  }
  if (Object.keys(entries).length > 0) setManyRaw(db, entries)
  return loadSettings(db, defaultExcelDir, defaultCounterName)
}

/**
 * Nome da planilha com evento e máquina, para que dois notebooks no mesmo
 * evento nunca produzam arquivos indistinguíveis.
 */
export function excelFileName(settings: AppSettings, machine: string): string {
  const event = settings.eventName.trim() ? fileToken(settings.eventName) : null
  return event
    ? `credenciados-${event}-${machine}.xlsx`
    : `credenciados-${machine}.xlsx`
}

export function excelFilePath(settings: AppSettings, machine: string): string {
  return join(settings.excelDir, excelFileName(settings, machine))
}

/** CSV ao lado da planilha, com o mesmo nome base. */
export function csvFilePath(settings: AppSettings, machine: string): string {
  return join(settings.excelDir, excelFileName(settings, machine).replace(/\.xlsx$/i, '.csv'))
}

export function excelBackupDir(settings: AppSettings): string {
  return join(settings.excelDir, 'backups')
}

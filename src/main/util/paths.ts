import { mkdirSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'

import { stripAccents } from '@shared/normalize'

export interface AppPaths {
  /** %APPDATA%\credenciamento-empreenda — fora da pasta de instalação. */
  userData: string
  dataDir: string
  logsDir: string
  assetsDir: string
  dbFile: string
  dbBackupDir: string
  /** Pasta padrão da planilha: Documentos Públicos\Credenciamento (sempre local). */
  defaultExcelDir: string
}

/** Token seguro para nome de arquivo: sem acento, sem espaço, sem separador. */
export function fileToken(value: string, fallback = 'evento'): string {
  const slug = stripAccents(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return slug || fallback
}

export function machineName(): string {
  return fileToken(hostname(), 'notebook')
}

/** Nome da máquina como o Windows mostra, para exibição e nome de balcão. */
export function displayMachineName(): string {
  return hostname().trim() || 'Balcão'
}

/**
 * Pasta padrão da planilha: Documentos Públicos.
 *
 * A pasta Documentos do usuário costuma ser redirecionada para o OneDrive, e
 * aí o arquivo fica sujeito a travas de sincronização e sobe para a nuvem sem
 * ninguém pedir. Documentos Públicos é sempre local, não exige administrador
 * e continua acessível se o evento usar outra conta do Windows no notebook.
 */
export function defaultExcelDir(): string {
  const publico = process.env['PUBLIC']
  if (publico) return join(publico, 'Documents', 'Credenciamento')
  return join(app.getPath('userData'), 'planilhas')
}

export function resolvePaths(): AppPaths {
  const userData = app.getPath('userData')
  const paths: AppPaths = {
    userData,
    dataDir: join(userData, 'data'),
    logsDir: join(userData, 'logs'),
    assetsDir: join(userData, 'assets'),
    dbFile: join(userData, 'data', 'credenciamento.db'),
    dbBackupDir: join(userData, 'data', 'backups'),
    defaultExcelDir: defaultExcelDir()
  }
  for (const dir of [paths.dataDir, paths.logsDir, paths.assetsDir, paths.dbBackupDir]) {
    mkdirSync(dir, { recursive: true })
  }
  return paths
}

export function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * Abertura do banco local. Nenhuma dependência do Electron aqui, para que a
 * camada de dados possa ser exercitada pelos testes sem subir o aplicativo.
 */

import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3'

import { LATEST_VERSION, runMigrations, type MigrationOutcome } from './migrations'
import type { Db } from './types'

export interface OpenOptions {
  /** Pasta onde os backups automáticos pré-migração são gravados. */
  backupDir?: string
  onLog?: (message: string) => void
}

export interface OpenResult {
  db: Db
  migration: MigrationOutcome
  backupPath: string | null
}

export function openDatabase(file: string, options: OpenOptions = {}): OpenResult {
  mkdirSync(dirname(file), { recursive: true })

  const db = new Database(file)
  // WAL sobrevive a encerramento abrupto; FULL garante que um COMMIT retornado
  // já está no disco — é o que sustenta o "ponto de não retorno" do cadastro.
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = FULL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')

  let backupPath: string | null = null
  const migration = runMigrations(db, (from, to) => {
    if (!options.backupDir) return
    backupPath = writeBackup(db, options.backupDir, from)
    options.onLog?.(`Backup antes da migração ${from} -> ${to}: ${backupPath}`)
  })

  if (migration.applied.length > 0) {
    options.onLog?.(
      `Banco migrado da versão ${migration.from} para ${migration.to}: ${migration.applied.join(', ')}`
    )
  }

  return { db, migration, backupPath }
}

/**
 * `VACUUM INTO` gera uma cópia consistente e já compactada do banco sem
 * precisar fechar a conexão nem lidar com os arquivos -wal/-shm.
 */
function writeBackup(db: Db, backupDir: string, fromVersion: number): string {
  mkdirSync(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const target = join(backupDir, `credenciamento-v${fromVersion}-${stamp}.db`)
  if (existsSync(target)) rmSync(target)
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
  return target
}

export { LATEST_VERSION }
export type { Db }

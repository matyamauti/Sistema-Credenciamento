/**
 * Fila de replicação para a Central.
 *
 * Mesma forma da `excel_outbox`, e pelo mesmo motivo: a linha carrega apenas o
 * `uuid`, nunca os dados. No momento do envio o worker lê o estado atual do
 * banco, o que torna reenviar inofensivo e permite que a pendência sobreviva a
 * um fechamento do aplicativo sem nenhum tratamento especial.
 */

import type { Db } from '../types'

export interface SyncRow {
  id: number
  uuid: string
  attempts: number
  lastError: string | null
  createdAt: string
}

interface Raw {
  id: number
  uuid: string
  attempts: number
  last_error: string | null
  created_at: string
}

const map = (r: Raw): SyncRow => ({
  id: r.id,
  uuid: r.uuid,
  attempts: r.attempts,
  lastError: r.last_error,
  createdAt: r.created_at
})

/** `INSERT OR IGNORE` + índice parcial único: nunca duas pendências iguais. */
export function enqueue(db: Db, uuid: string, createdAt: string): void {
  db.prepare('INSERT OR IGNORE INTO sync_outbox (uuid, created_at) VALUES (?, ?)').run(
    uuid,
    createdAt
  )
}

export function pending(db: Db, limit = 200): SyncRow[] {
  const rows = db
    .prepare('SELECT * FROM sync_outbox WHERE done_at IS NULL ORDER BY id ASC LIMIT ?')
    .all(limit) as Raw[]
  return rows.map(map)
}

export function countPending(db: Db): number {
  const row = db
    .prepare('SELECT COUNT(*) AS c FROM sync_outbox WHERE done_at IS NULL')
    .get() as { c: number }
  return row.c
}

export function markDone(db: Db, ids: number[], at: string): void {
  if (ids.length === 0) return
  const stmt = db.prepare('UPDATE sync_outbox SET done_at = ?, last_error = NULL WHERE id = ?')
  const tx = db.transaction((list: number[]) => {
    for (const id of list) stmt.run(at, id)
  })
  tx(ids)
}

export function markError(db: Db, ids: number[], error: string): void {
  if (ids.length === 0) return
  const stmt = db.prepare(
    'UPDATE sync_outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?'
  )
  const tx = db.transaction((list: number[]) => {
    for (const id of list) stmt.run(error, id)
  })
  tx(ids)
}

export function maxAttempts(db: Db): number {
  const row = db
    .prepare('SELECT COALESCE(MAX(attempts), 0) AS a FROM sync_outbox WHERE done_at IS NULL')
    .get() as { a: number }
  return row.a
}

export function lastError(db: Db): string | null {
  const row = db
    .prepare(
      `SELECT last_error FROM sync_outbox
        WHERE done_at IS NULL AND last_error IS NOT NULL
        ORDER BY id DESC LIMIT 1`
    )
    .get() as { last_error: string } | undefined
  return row?.last_error ?? null
}

/** Reenfileira tudo — usado quando a Central passa a ser outra máquina. */
export function enqueueAllActive(db: Db, createdAt: string): number {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO sync_outbox (uuid, created_at)
       SELECT uuid, ? FROM participants WHERE deleted_at IS NULL`
    )
    .run(createdAt)
  return result.changes
}

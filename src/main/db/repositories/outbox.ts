/**
 * Fila de pendências da planilha.
 *
 * Uma linha da outbox carrega apenas `uuid` + `op` — nunca os dados do
 * participante. No momento da sincronização o writer lê o estado atual do
 * banco, o que torna a operação idempotente: re-executar uma pendência
 * produz exatamente o mesmo resultado, e uma pendência duplicada é inofensiva.
 */

import type { Db } from '../types'

export type OutboxOp = 'append' | 'update'

export interface OutboxRow {
  id: number
  uuid: string
  op: OutboxOp
  attempts: number
  lastError: string | null
  createdAt: string
}

interface Raw {
  id: number
  uuid: string
  op: OutboxOp
  attempts: number
  last_error: string | null
  created_at: string
}

const map = (r: Raw): OutboxRow => ({
  id: r.id,
  uuid: r.uuid,
  op: r.op,
  attempts: r.attempts,
  lastError: r.last_error,
  createdAt: r.created_at
})

/**
 * `INSERT OR IGNORE` + índice parcial único garantem no máximo uma pendência
 * por (uuid, op). Chamar duas vezes não cria duas linhas.
 */
export function enqueue(db: Db, uuid: string, op: OutboxOp, createdAt: string): void {
  // Se um `append` ainda está pendente, ele já vai gravar o estado atual —
  // registrar um `update` por cima seria trabalho repetido.
  if (op === 'update' && hasPending(db, uuid, 'append')) return
  db.prepare(
    `INSERT OR IGNORE INTO excel_outbox (uuid, op, created_at) VALUES (?, ?, ?)`
  ).run(uuid, op, createdAt)
}

export function hasPending(db: Db, uuid: string, op: OutboxOp): boolean {
  const row = db
    .prepare(
      'SELECT 1 AS x FROM excel_outbox WHERE uuid = ? AND op = ? AND done_at IS NULL LIMIT 1'
    )
    .get(uuid, op) as { x: number } | undefined
  return row != null
}

export function pending(db: Db, limit = 500): OutboxRow[] {
  const rows = db
    .prepare(
      'SELECT * FROM excel_outbox WHERE done_at IS NULL ORDER BY id ASC LIMIT ?'
    )
    .all(limit) as Raw[]
  return rows.map(map)
}

export function countPending(db: Db): number {
  const row = db
    .prepare('SELECT COUNT(*) AS c FROM excel_outbox WHERE done_at IS NULL')
    .get() as { c: number }
  return row.c
}

export function markDone(db: Db, ids: number[], at: string): void {
  if (ids.length === 0) return
  const stmt = db.prepare('UPDATE excel_outbox SET done_at = ?, last_error = NULL WHERE id = ?')
  const tx = db.transaction((list: number[]) => {
    for (const id of list) stmt.run(at, id)
  })
  tx(ids)
}

export function markError(db: Db, ids: number[], error: string): void {
  if (ids.length === 0) return
  const stmt = db.prepare(
    'UPDATE excel_outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?'
  )
  const tx = db.transaction((list: number[]) => {
    for (const id of list) stmt.run(error, id)
  })
  tx(ids)
}

export function maxAttempts(db: Db): number {
  const row = db
    .prepare('SELECT COALESCE(MAX(attempts), 0) AS a FROM excel_outbox WHERE done_at IS NULL')
    .get() as { a: number }
  return row.a
}

export function lastError(db: Db): string | null {
  const row = db
    .prepare(
      `SELECT last_error FROM excel_outbox
        WHERE done_at IS NULL AND last_error IS NOT NULL
        ORDER BY id DESC LIMIT 1`
    )
    .get() as { last_error: string } | undefined
  return row?.last_error ?? null
}

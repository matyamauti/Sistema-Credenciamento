/** Mapa uuid -> linha ocupada na planilha, espelhando a coluna "ID do registro". */

import type { Db } from '../types'

export function setRow(db: Db, uuid: string, rowIndex: number, syncedAt: string): void {
  db.prepare(
    `INSERT INTO excel_rows (uuid, row_index, synced_at) VALUES (?, ?, ?)
     ON CONFLICT(uuid) DO UPDATE SET row_index = excluded.row_index,
                                     synced_at = excluded.synced_at`
  ).run(uuid, rowIndex, syncedAt)
}

export function setMany(
  db: Db,
  entries: Array<[uuid: string, rowIndex: number]>,
  syncedAt: string
): void {
  const stmt = db.prepare(
    `INSERT INTO excel_rows (uuid, row_index, synced_at) VALUES (?, ?, ?)
     ON CONFLICT(uuid) DO UPDATE SET row_index = excluded.row_index,
                                     synced_at = excluded.synced_at`
  )
  const tx = db.transaction((list: Array<[string, number]>) => {
    for (const [uuid, rowIndex] of list) stmt.run(uuid, rowIndex, syncedAt)
  })
  tx(entries)
}

export function clear(db: Db): void {
  db.prepare('DELETE FROM excel_rows').run()
}

export function getRow(db: Db, uuid: string): number | null {
  const row = db.prepare('SELECT row_index FROM excel_rows WHERE uuid = ?').get(uuid) as
    | { row_index: number }
    | undefined
  return row?.row_index ?? null
}

export function count(db: Db): number {
  const row = db.prepare('SELECT COUNT(*) AS c FROM excel_rows').get() as { c: number }
  return row.c
}

import type { PrintJobSummary, PrintKind, PrintStatus } from '@shared/types'

import type { Db } from '../types'

export interface CreateArgs {
  participantId: number | null
  kind: PrintKind
  printerName: string
  labelWidthMm: number
  labelHeightMm: number
  createdAt: string
}

export function create(db: Db, args: CreateArgs): number {
  const result = db
    .prepare(
      `INSERT INTO print_jobs
         (participant_id, kind, printer_name, label_w_mm, label_h_mm, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'queued', ?)`
    )
    .run(
      args.participantId,
      args.kind,
      args.printerName,
      args.labelWidthMm,
      args.labelHeightMm,
      args.createdAt
    )
  return Number(result.lastInsertRowid)
}

export function settle(
  db: Db,
  id: number,
  status: PrintStatus,
  failureReason: string | null,
  settledAt: string
): void {
  db.prepare(
    'UPDATE print_jobs SET status = ?, failure_reason = ?, settled_at = ? WHERE id = ?'
  ).run(status, failureReason, settledAt, id)
}

/**
 * Trabalhos que ficaram em `queued` de uma execução anterior: o aplicativo foi
 * encerrado antes da confirmação. Marcamos como `unconfirmed` — nunca
 * reimprimimos automaticamente, porque isso gastaria etiqueta e confundiria o
 * balcão. A reimpressão fica como ação do operador.
 */
export function markOrphansUnconfirmed(db: Db, at: string): number {
  const result = db
    .prepare(
      `UPDATE print_jobs
          SET status = 'unconfirmed',
              failure_reason = 'Não confirmado — o aplicativo foi encerrado antes da confirmação',
              settled_at = ?
        WHERE status = 'queued'`
    )
    .run(at)
  return result.changes
}

/**
 * Participantes cuja ÚLTIMA tentativa de impressão precisa de atenção.
 *
 * Contar todas as linhas com falha seria errado: depois de uma reimpressão
 * bem-sucedida a falha antiga continua no histórico, e o contador nunca
 * voltaria a zero durante o evento. Etiquetas de teste (sem participante)
 * também não entram.
 */
export function countUnconfirmed(db: Db): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS c FROM print_jobs j
         JOIN participants p ON p.id = j.participant_id
        WHERE p.deleted_at IS NULL
          AND j.status IN ('unconfirmed','failed')
          AND j.id = (SELECT MAX(id) FROM print_jobs k
                       WHERE k.participant_id = j.participant_id)`
    )
    .get() as { c: number }
  return row.c
}

interface Raw {
  id: number
  kind: PrintKind
  status: PrintStatus
  failure_reason: string | null
  created_at: string
}

export function byParticipant(db: Db, participantId: number): PrintJobSummary[] {
  const rows = db
    .prepare(
      `SELECT id, kind, status, failure_reason, created_at
         FROM print_jobs WHERE participant_id = ? ORDER BY id DESC`
    )
    .all(participantId) as Raw[]
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    status: r.status,
    failureReason: r.failure_reason,
    createdAt: r.created_at
  }))
}

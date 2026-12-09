import { searchKey, stripAccents } from '@shared/normalize'
import type { Participant, ParticipantInput, PrintKind, PrintStatus } from '@shared/types'

import type { Db } from '../types'

interface Row {
  id: number
  uuid: string
  first_name: string
  last_name: string
  email: string
  phone: string
  company: string
  job_title: string
  created_at: string
  updated_at: string | null
  origin: string | null
  excel_row: number | null
  excel_pending: number
  sync_pending: number
  job_id: number | null
  job_kind: string | null
  job_status: string | null
  job_reason: string | null
  job_created: string | null
}

/**
 * Projeção única usada em todas as leituras: traz o participante já com o
 * estado da planilha e da última impressão, para a interface não precisar
 * montar isso com várias chamadas.
 */
const SELECT = `
  SELECT p.id, p.uuid, p.first_name, p.last_name, p.email, p.phone,
         p.company, p.job_title, p.created_at, p.updated_at, p.origin,
         er.row_index AS excel_row,
         (SELECT COUNT(*) FROM excel_outbox o
           WHERE o.uuid = p.uuid AND o.done_at IS NULL) AS excel_pending,
         (SELECT COUNT(*) FROM sync_outbox s
           WHERE s.uuid = p.uuid AND s.done_at IS NULL) AS sync_pending,
         j.id AS job_id, j.kind AS job_kind, j.status AS job_status,
         j.failure_reason AS job_reason, j.created_at AS job_created
    FROM participants p
    LEFT JOIN excel_rows er ON er.uuid = p.uuid
    LEFT JOIN print_jobs j ON j.id = (
      SELECT id FROM print_jobs WHERE participant_id = p.id ORDER BY id DESC LIMIT 1
    )
`

function map(row: Row): Participant {
  return {
    id: row.id,
    uuid: row.uuid,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    company: row.company,
    jobTitle: row.job_title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    origin: row.origin,
    excelRow: row.excel_row,
    excelPending: row.excel_pending > 0,
    syncPending: row.sync_pending > 0,
    lastPrint:
      row.job_id == null
        ? null
        : {
            id: row.job_id,
            kind: row.job_kind as PrintKind,
            status: row.job_status as PrintStatus,
            failureReason: row.job_reason,
            createdAt: row.job_created as string
          }
  }
}

export interface InsertArgs {
  uuid: string
  requestToken: string
  value: ParticipantInput
  createdAt: string
  createdDay: string
}

export function insert(db: Db, args: InsertArgs): number {
  const { value } = args
  const result = db
    .prepare(
      `INSERT INTO participants
         (uuid, request_token, first_name, last_name, email, phone, company,
          job_title, email_norm, search_norm, created_at, created_day)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      args.uuid,
      args.requestToken,
      value.firstName,
      value.lastName,
      value.email,
      value.phone,
      value.company,
      value.jobTitle,
      value.email,
      searchKey(value),
      args.createdAt,
      args.createdDay
    )
  return Number(result.lastInsertRowid)
}

export interface RemoteRecord {
  uuid: string
  requestToken: string
  value: ParticipantInput
  createdAt: string
  createdDay: string
  updatedAt: string | null
  origin: string
}

/**
 * Ingestão na Central: grava o cadastro vindo de um balcão.
 *
 * `ON CONFLICT(uuid)` é o que torna o reenvio inofensivo — é a mesma garantia
 * que faz a planilha ser à prova de repetição. Um balcão pode reenviar o mesmo
 * lote quantas vezes quiser sem criar duplicata.
 */
export function upsertFromRemote(db: Db, record: RemoteRecord): boolean {
  const { value } = record
  const result = db.prepare(
    `INSERT INTO participants
       (uuid, request_token, first_name, last_name, email, phone, company,
        job_title, email_norm, search_norm, created_at, created_day,
        updated_at, origin)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(uuid) DO UPDATE SET
       first_name  = excluded.first_name,
       last_name   = excluded.last_name,
       email       = excluded.email,
       phone       = excluded.phone,
       company     = excluded.company,
       job_title   = excluded.job_title,
       email_norm  = excluded.email_norm,
       search_norm = excluded.search_norm,
       updated_at  = excluded.updated_at,
       origin      = excluded.origin
     WHERE participants.deleted_at IS NULL`
  ).run(
    record.uuid,
    record.requestToken,
    value.firstName,
    value.lastName,
    value.email,
    value.phone,
    value.company,
    value.jobTitle,
    value.email,
    searchKey(value),
    record.createdAt,
    record.createdDay,
    record.updatedAt,
    record.origin
  )
  return result.changes > 0
}

/** Cadastros com o mesmo e-mail vindos de balcões diferentes. */
export function crossCounterDuplicates(db: Db): string[] {
  const rows = db
    .prepare(
      `SELECT email_norm FROM participants
        WHERE deleted_at IS NULL AND email_norm <> ''
        GROUP BY email_norm
       HAVING COUNT(*) > 1`
    )
    .all() as Array<{ email_norm: string }>
  return rows.map((r) => r.email_norm)
}

export function update(db: Db, id: number, value: ParticipantInput, updatedAt: string): void {
  db.prepare(
    `UPDATE participants
        SET first_name = ?, last_name = ?, email = ?, phone = ?, company = ?,
            job_title = ?, email_norm = ?, search_norm = ?, updated_at = ?
      WHERE id = ? AND deleted_at IS NULL`
  ).run(
    value.firstName,
    value.lastName,
    value.email,
    value.phone,
    value.company,
    value.jobTitle,
    value.email,
    searchKey(value),
    updatedAt,
    id
  )
}

export function findById(db: Db, id: number): Participant | null {
  const row = db.prepare(`${SELECT} WHERE p.id = ? AND p.deleted_at IS NULL`).get(id) as
    | Row
    | undefined
  return row ? map(row) : null
}

export function findByUuid(db: Db, uuid: string): Participant | null {
  const row = db.prepare(`${SELECT} WHERE p.uuid = ? AND p.deleted_at IS NULL`).get(uuid) as
    | Row
    | undefined
  return row ? map(row) : null
}

/** Idempotência do clique repetido: o mesmo token devolve o mesmo cadastro. */
export function findByRequestToken(db: Db, token: string): Participant | null {
  const row = db.prepare(`${SELECT} WHERE p.request_token = ?`).get(token) as Row | undefined
  return row ? map(row) : null
}

/** Cadastro ativo mais recente com o mesmo e-mail normalizado. */
export function findByEmail(db: Db, emailNorm: string): Participant | null {
  if (!emailNorm) return null

  const row = db
    .prepare(
      `${SELECT} WHERE p.email_norm = ? AND p.deleted_at IS NULL
         ORDER BY p.id DESC LIMIT 1`
    )
    .get(emailNorm) as Row | undefined
  return row ? map(row) : null
}

export function search(db: Db, query: string, limit = 200): Participant[] {
  const term = stripAccents(query).toLowerCase().trim()
  if (!term) return recent(db, limit)
  const rows = db
    .prepare(
      `${SELECT} WHERE p.deleted_at IS NULL AND p.search_norm LIKE ?
         ORDER BY p.id DESC LIMIT ?`
    )
    .all(`%${term}%`, limit) as Row[]
  return rows.map(map)
}

/**
 * Cadastros mais recentes. `origin` filtra por balcão: uma string seleciona
 * aquele balcão, `null` seleciona o que foi cadastrado na própria máquina, e
 * omitir traz todos.
 */
export function recent(db: Db, limit = 20, origin?: string | null): Participant[] {
  if (origin === undefined) {
    const rows = db
      .prepare(`${SELECT} WHERE p.deleted_at IS NULL ORDER BY p.id DESC LIMIT ?`)
      .all(limit) as Row[]
    return rows.map(map)
  }

  const condicao = origin === null ? 'p.origin IS NULL' : 'p.origin = ?'
  const parametros = origin === null ? [limit] : [origin, limit]
  const rows = db
    .prepare(
      `${SELECT} WHERE p.deleted_at IS NULL AND ${condicao} ORDER BY p.id DESC LIMIT ?`
    )
    .all(...parametros) as Row[]
  return rows.map(map)
}

export function byUuids(db: Db, uuids: string[]): Participant[] {
  if (uuids.length === 0) return []
  const placeholders = uuids.map(() => '?').join(',')
  const rows = db
    .prepare(`${SELECT} WHERE p.uuid IN (${placeholders}) AND p.deleted_at IS NULL`)
    .all(...uuids) as Row[]
  return rows.map(map)
}

/** Todos os cadastros ativos, na ordem do cadastro — base para regerar a planilha. */
export function listAll(db: Db): Participant[] {
  const rows = db
    .prepare(`${SELECT} WHERE p.deleted_at IS NULL ORDER BY p.id ASC`)
    .all() as Row[]
  return rows.map(map)
}

export function countActive(db: Db): number {
  const row = db
    .prepare('SELECT COUNT(*) AS c FROM participants WHERE deleted_at IS NULL')
    .get() as { c: number }
  return row.c
}

export function countOnDay(db: Db, day: string): number {
  const row = db
    .prepare(
      'SELECT COUNT(*) AS c FROM participants WHERE deleted_at IS NULL AND created_day = ?'
    )
    .get(day) as { c: number }
  return row.c
}

export function softDelete(db: Db, id: number, at: string): void {
  db.prepare('UPDATE participants SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').run(at, id)
}

/**
 * Lista de inscritos.
 *
 * A lista é sempre substituída por inteiro, nunca mesclada: ela é um espelho
 * do arquivo que o organizador carregou. Mesclar criaria um estado que não
 * corresponde a planilha nenhuma, e ninguém saberia dizer o que está valendo.
 */

import { searchKey, stripAccents } from '@shared/normalize'
import type { Invitee, InviteeList } from '@shared/invitees'
import type { ParticipantInput } from '@shared/types'

import type { Db } from '../types'

interface Row {
  id: number
  first_name: string
  last_name: string
  email: string
  phone: string
  company: string
  job_title: string
}

const map = (r: Row): Invitee => ({
  id: r.id,
  firstName: r.first_name,
  lastName: r.last_name,
  email: r.email,
  phone: r.phone,
  company: r.company,
  jobTitle: r.job_title
})

/** Troca a lista inteira numa transação: ou entra tudo, ou nada muda. */
export function replaceAll(
  db: Db,
  pessoas: ParticipantInput[],
  meta: { version: string; source: string; importedAt: string }
): InviteeList {
  const inserir = db.prepare(
    `INSERT INTO invitees
       (first_name, last_name, email, phone, company, job_title, search_norm)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM invitees').run()
    for (const p of pessoas) {
      inserir.run(p.firstName, p.lastName, p.email, p.phone, p.company, p.jobTitle, searchKey(p))
    }
    db.prepare(
      `INSERT INTO invitee_list (id, version, source, count, imported_at)
       VALUES (1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         version = excluded.version, source = excluded.source,
         count = excluded.count, imported_at = excluded.imported_at`
    ).run(meta.version, meta.source, pessoas.length, meta.importedAt)
  })
  tx()

  return { version: meta.version, source: meta.source, count: pessoas.length, importedAt: meta.importedAt }
}

export function current(db: Db): InviteeList | null {
  const row = db
    .prepare('SELECT version, source, count, imported_at FROM invitee_list WHERE id = 1')
    .get() as
    | { version: string; source: string; count: number; imported_at: string }
    | undefined
  if (!row) return null
  return {
    version: row.version,
    source: row.source,
    count: row.count,
    importedAt: row.imported_at
  }
}

export function clear(db: Db): void {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM invitees').run()
    db.prepare('DELETE FROM invitee_list').run()
  })
  tx()
}

export function all(db: Db): Invitee[] {
  const rows = db
    .prepare(
      `SELECT id, first_name, last_name, email, phone, company, job_title
         FROM invitees ORDER BY id ASC`
    )
    .all() as Row[]
  return rows.map(map)
}

/**
 * Busca para o autocompletar do balcão.
 *
 * Cada palavra digitada precisa aparecer em algum lugar do inscrito, em
 * qualquer ordem — assim "lima ana" acha "Ana Lima", e "ana acme" acha a Ana
 * da Acme sem o operador ter de lembrar a ordem dos campos.
 */
export function search(db: Db, termo: string, limit = 8): Invitee[] {
  const palavras = stripAccents(termo)
    .toLowerCase()
    .split(/\s+/)
    .filter((p) => p.length > 0)

  if (palavras.length === 0) return []

  const condicoes = palavras.map(() => 'search_norm LIKE ?').join(' AND ')
  const parametros = palavras.map((p) => `%${p}%`)

  const rows = db
    .prepare(
      `SELECT id, first_name, last_name, email, phone, company, job_title
         FROM invitees WHERE ${condicoes}
        ORDER BY first_name ASC, last_name ASC LIMIT ?`
    )
    .all(...parametros, limit) as Row[]
  return rows.map(map)
}

export function count(db: Db): number {
  const row = db.prepare('SELECT COUNT(*) AS c FROM invitees').get() as { c: number }
  return row.c
}

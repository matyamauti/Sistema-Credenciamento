/**
 * Lista de inscritos.
 *
 * Carregar um arquivo **substitui** a lista: ela é o espelho do que o
 * organizador carregou, e é assim que se corrige uma importação errada.
 *
 * Quando as pessoas vêm de mais de uma origem — uma planilha do sistema de
 * inscrição e um PDF de convidados, por exemplo —, **adicionar** soma à lista
 * que já está lá. Nesse caso quem já está não entra de novo: o mesmo e-mail,
 * ou o mesmo nome quando não há e-mail, aparece uma vez só. Sugestão repetida
 * atrapalha quem está atendendo com fila na frente.
 */

import { normalizarIngresso } from '@shared/ingresso'
import { fullName, searchKey, stripAccents } from '@shared/normalize'
import type { Invitee, InviteeInput, InviteeList } from '@shared/invitees'

import type { Db } from '../types'

interface Row {
  id: number
  first_name: string
  last_name: string
  email: string
  phone: string
  company: string
  job_title: string
  ticket_code: string
  badge_name: string
}

/** Colunas lidas em toda consulta; uma lista só, para não divergirem. */
const COLUNAS = `id, first_name, last_name, email, phone, company, job_title,
                 ticket_code, badge_name`

const map = (r: Row): Invitee => ({
  id: r.id,
  firstName: r.first_name,
  lastName: r.last_name,
  email: r.email,
  phone: r.phone,
  company: r.company,
  jobTitle: r.job_title,
  ticketCode: r.ticket_code,
  badgeName: r.badge_name
})

export interface ListMeta {
  version: string
  source: string
  importedAt: string
}

export interface WriteResult {
  list: InviteeList
  /** Quantos entraram de fato. */
  added: number
  /** Quantos foram descartados por já estarem na lista. */
  duplicates: number
}

/**
 * Identidade de um inscrito: o e-mail quando existe, senão o nome.
 *
 * Nome aqui é só nome e sobrenome, sem acento — não dá para usar a chave de
 * busca, que também carrega empresa e cargo: a mesma pessoa vinda de dois
 * arquivos costuma ter a empresa escrita de um jeito em cada um.
 */
function identidade(
  p: Pick<InviteeInput, 'firstName' | 'lastName' | 'email'> & { ticketCode?: string }
): string {
  // O ingresso é a identidade mais forte que existe aqui: único por pessoa,
  // e presente mesmo quando o e-mail vem vazio.
  const ingresso = normalizarIngresso(p.ticketCode ?? '')
  if (ingresso !== '') return `ingresso:${ingresso}`
  const email = p.email.trim().toLowerCase()
  if (email !== '') return `email:${email}`
  return `nome:${stripAccents(fullName(p)).toLowerCase()}`
}

function totalDeInscritos(db: Db): number {
  return (db.prepare('SELECT COUNT(*) AS c FROM invitees').get() as { c: number }).c
}

function gravarMeta(db: Db, meta: ListMeta, count: number): void {
  db.prepare(
    `INSERT INTO invitee_list (id, version, source, count, imported_at)
     VALUES (1, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       version = excluded.version, source = excluded.source,
       count = excluded.count, imported_at = excluded.imported_at`
  ).run(meta.version, meta.source, count, meta.importedAt)
}

function preparaInsercao(db: Db): (p: InviteeInput) => void {
  const inserir = db.prepare(
    `INSERT INTO invitees
       (first_name, last_name, email, phone, company, job_title, search_norm,
        ticket_code, ticket_norm, badge_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  return (p) =>
    void inserir.run(
      p.firstName,
      p.lastName,
      p.email,
      p.phone,
      p.company,
      p.jobTitle,
      searchKey(p),
      p.ticketCode,
      normalizarIngresso(p.ticketCode),
      p.badgeName
    )
}

/** Troca a lista inteira numa transação: ou entra tudo, ou nada muda. */
export function replaceAll(db: Db, pessoas: InviteeInput[], meta: ListMeta): InviteeList {
  const inserir = preparaInsercao(db)

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM invitees').run()
    for (const p of pessoas) inserir(p)
    gravarMeta(db, meta, pessoas.length)
  })
  tx()

  return { version: meta.version, source: meta.source, count: pessoas.length, importedAt: meta.importedAt }
}

/**
 * Soma à lista que já está carregada, sem apagar nada.
 *
 * Quem já está não entra de novo — nem o que se repete dentro do próprio
 * arquivo. A versão muda de qualquer jeito, para os balcões baixarem a lista
 * nova no batimento seguinte.
 */
export function appendAll(db: Db, pessoas: InviteeInput[], meta: ListMeta): WriteResult {
  const inserir = preparaInsercao(db)

  let added = 0
  let duplicates = 0

  const tx = db.transaction(() => {
    const existentes = new Set(
      (
        db.prepare('SELECT first_name, last_name, email, ticket_code FROM invitees').all() as Array<{
          first_name: string
          last_name: string
          email: string
          ticket_code: string
        }>
      ).map((r) =>
        identidade({
          firstName: r.first_name,
          lastName: r.last_name,
          email: r.email,
          ticketCode: r.ticket_code
        })
      )
    )

    for (const p of pessoas) {
      const chave = identidade(p)
      if (existentes.has(chave)) {
        duplicates += 1
        continue
      }
      existentes.add(chave)
      inserir(p)
      added += 1
    }

    gravarMeta(db, meta, totalDeInscritos(db))
  })
  tx()

  const count = totalDeInscritos(db)
  return {
    list: { version: meta.version, source: meta.source, count, importedAt: meta.importedAt },
    added,
    duplicates
  }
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
    .prepare(`SELECT ${COLUNAS} FROM invitees ORDER BY id ASC`)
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
      `SELECT ${COLUNAS} FROM invitees WHERE ${condicoes}
        ORDER BY first_name ASC, last_name ASC LIMIT ?`
    )
    .all(...parametros, limit) as Row[]
  return rows.map(map)
}

/**
 * Inscrito pelo número do ingresso.
 *
 * Recebe o código JÁ normalizado — a normalização é do chamador, para que a
 * mesma forma canônica valha na gravação e na busca.
 */
export function findByTicket(db: Db, ticketNorm: string): Invitee | null {
  if (!ticketNorm) return null
  const row = db
    .prepare(`SELECT ${COLUNAS} FROM invitees WHERE ticket_norm = ? LIMIT 1`)
    .get(ticketNorm) as Row | undefined
  return row ? map(row) : null
}

/** Quantos inscritos da lista têm número de ingresso utilizável. */
export function countComIngresso(db: Db): number {
  const row = db
    .prepare("SELECT COUNT(*) AS c FROM invitees WHERE ticket_norm <> ''")
    .get() as { c: number }
  return row.c
}

export function count(db: Db): number {
  const row = db.prepare('SELECT COUNT(*) AS c FROM invitees').get() as { c: number }
  return row.c
}

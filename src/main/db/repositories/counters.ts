/**
 * Balcões conhecidos pela Central, para o painel ao vivo.
 *
 * Um balcão entra aqui no primeiro contato — batimento ou cadastro — e não
 * apenas quando envia gente. Era isso que fazia um balcão recém-configurado
 * não aparecer no painel e dar a impressão de que a rede não funcionava.
 */

import { COUNTER_ACTIVE_MS } from '@shared/sync'
import type { CounterState, CounterStatus } from '@shared/types'

import type { Db } from '../types'

/** Registra contato do balcão e desfaz uma desconexão anterior. */
export function touch(db: Db, name: string, received: number, at: string): void {
  db.prepare(
    `INSERT INTO counters (name, last_seen_at, received, disconnected_at)
     VALUES (?, ?, ?, NULL)
     ON CONFLICT(name) DO UPDATE SET
       last_seen_at    = excluded.last_seen_at,
       received        = counters.received + excluded.received,
       disconnected_at = NULL`
  ).run(name, at, received)
}

/** O balcão avisou que está saindo da rede. */
export function markDisconnected(db: Db, name: string, at: string): boolean {
  const result = db
    .prepare('UPDATE counters SET disconnected_at = ? WHERE name = ?')
    .run(at, name)
  return result.changes > 0
}

export function forget(db: Db, name: string): boolean {
  return db.prepare('DELETE FROM counters WHERE name = ?').run(name).changes > 0
}

interface Raw {
  name: string
  last_seen_at: string
  disconnected_at: string | null
  received: number
}

/**
 * Deriva o estado de cada balcão na hora da leitura:
 * avisou que saiu → `desconectado`; contato recente → `ativo`; passou do
 * limite sem dar sinal → `sem-contato` (queda de rede, notebook suspenso ou
 * aplicativo fechado sem avisar).
 */
export function list(db: Db, agora = Date.now()): CounterStatus[] {
  const rows = db
    .prepare(
      `SELECT c.name, c.last_seen_at, c.disconnected_at,
              (SELECT COUNT(*) FROM participants p
                WHERE p.origin = c.name AND p.deleted_at IS NULL) AS received
         FROM counters c ORDER BY c.name ASC`
    )
    .all() as Raw[]

  return rows.map((r) => {
    const visto = new Date(r.last_seen_at).getTime()
    let state: CounterState = 'ativo'
    if (r.disconnected_at) state = 'desconectado'
    else if (!Number.isFinite(visto) || agora - visto > COUNTER_ACTIVE_MS) state = 'sem-contato'

    return {
      name: r.name,
      lastSeenAt: r.last_seen_at,
      disconnectedAt: r.disconnected_at,
      received: r.received,
      state
    }
  })
}

export function countActive(db: Db, agora = Date.now()): number {
  return list(db, agora).filter((c) => c.state === 'ativo').length
}

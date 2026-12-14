/**
 * Migrações sequenciais versionadas por `PRAGMA user_version`.
 *
 * Regra: uma migração nunca é editada depois de distribuída — acrescente a
 * próxima. É isso que garante que uma atualização do aplicativo preserve os
 * cadastros já existentes no notebook.
 */

import type { Db } from './types'

export interface Migration {
  version: number
  name: string
  up(db: Db): void
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'esquema-inicial',
    up(db) {
      db.exec(`
        CREATE TABLE participants (
          id            INTEGER PRIMARY KEY,
          uuid          TEXT NOT NULL UNIQUE,
          request_token TEXT NOT NULL UNIQUE,
          first_name    TEXT NOT NULL,
          last_name     TEXT NOT NULL,
          email         TEXT NOT NULL,
          phone         TEXT NOT NULL DEFAULT '',
          company       TEXT NOT NULL DEFAULT '',
          job_title     TEXT NOT NULL DEFAULT '',
          email_norm    TEXT NOT NULL,
          search_norm   TEXT NOT NULL,
          created_at    TEXT NOT NULL,
          created_day   TEXT NOT NULL,
          updated_at    TEXT,
          deleted_at    TEXT
        );

        CREATE INDEX idx_participants_email_norm ON participants(email_norm);
        CREATE INDEX idx_participants_search     ON participants(search_norm);
        CREATE INDEX idx_participants_created    ON participants(created_at);
        CREATE INDEX idx_participants_day        ON participants(created_day);

        CREATE TABLE excel_outbox (
          id         INTEGER PRIMARY KEY,
          uuid       TEXT NOT NULL,
          op         TEXT NOT NULL CHECK (op IN ('append','update')),
          attempts   INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          created_at TEXT NOT NULL,
          done_at    TEXT
        );

        -- Índice parcial: no máximo UMA pendência por (uuid, op).
        -- Um UNIQUE comum não serviria, porque em SQLite valores NULL são
        -- distintos entre si e permitiriam várias linhas com done_at NULL.
        CREATE UNIQUE INDEX idx_outbox_pendente
          ON excel_outbox(uuid, op) WHERE done_at IS NULL;

        CREATE TABLE excel_rows (
          uuid      TEXT PRIMARY KEY,
          row_index INTEGER NOT NULL,
          synced_at TEXT NOT NULL
        );

        CREATE TABLE print_jobs (
          id             INTEGER PRIMARY KEY,
          participant_id INTEGER REFERENCES participants(id),
          kind           TEXT NOT NULL CHECK (kind IN ('first','reprint','test')),
          printer_name   TEXT,
          label_w_mm     REAL,
          label_h_mm     REAL,
          status         TEXT NOT NULL
                         CHECK (status IN ('queued','sent','failed','unconfirmed')),
          failure_reason TEXT,
          created_at     TEXT NOT NULL,
          settled_at     TEXT
        );

        CREATE INDEX idx_print_jobs_participant ON print_jobs(participant_id);
        CREATE INDEX idx_print_jobs_status      ON print_jobs(status);

        CREATE TABLE settings (
          key   TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
      `)
    }
  },
  {
    version: 2,
    name: 'balcoes-em-rede',
    up(db) {
      db.exec(`
        -- De qual balcão veio o cadastro. NULL = esta própria máquina, que é
        -- como ficam todos os registros feitos antes desta migração.
        ALTER TABLE participants ADD COLUMN origin TEXT;
        CREATE INDEX idx_participants_origin ON participants(origin);

        -- Fila de replicação para a Central. Mesma forma da excel_outbox:
        -- carrega só o uuid, nunca os dados, para que o envio sempre leve o
        -- estado atual do banco e repetir seja inofensivo.
        CREATE TABLE sync_outbox (
          id         INTEGER PRIMARY KEY,
          uuid       TEXT NOT NULL,
          attempts   INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          created_at TEXT NOT NULL,
          done_at    TEXT
        );

        -- Índice parcial: no máximo UMA pendência por cadastro.
        CREATE UNIQUE INDEX idx_sync_pendente
          ON sync_outbox(uuid) WHERE done_at IS NULL;

        -- Balcões que já enviaram algo, para o painel mostrar quem está ativo.
        CREATE TABLE counters (
          name         TEXT PRIMARY KEY,
          last_seen_at TEXT NOT NULL,
          received     INTEGER NOT NULL DEFAULT 0
        );
      `)
    }
  },
  {
    version: 3,
    name: 'estado-de-conexao-do-balcao',
    up(db) {
      db.exec(`
        -- Quando o balcão avisou que estava saindo. NULL = não avisou, então
        -- o estado dele é deduzido do último contato.
        ALTER TABLE counters ADD COLUMN disconnected_at TEXT;
      `)
    }
  },
  {
    version: 4,
    name: 'lista-de-inscritos',
    up(db) {
      db.exec(`
        -- Pessoas já inscritas antes do evento, carregadas de uma planilha na
        -- Central e distribuídas aos balcões. Serve só para preencher o
        -- formulário mais rápido: credenciar quem não está aqui continua
        -- funcionando normalmente.
        CREATE TABLE invitees (
          id          INTEGER PRIMARY KEY,
          first_name  TEXT NOT NULL,
          last_name   TEXT NOT NULL,
          email       TEXT NOT NULL DEFAULT '',
          phone       TEXT NOT NULL DEFAULT '',
          company     TEXT NOT NULL DEFAULT '',
          job_title   TEXT NOT NULL DEFAULT '',
          search_norm TEXT NOT NULL
        );

        CREATE INDEX idx_invitees_search ON invitees(search_norm);

        -- Uma linha só: qual lista está carregada. A versão é o que o balcão
        -- compara para saber se precisa baixar de novo.
        CREATE TABLE invitee_list (
          id          INTEGER PRIMARY KEY CHECK (id = 1),
          version     TEXT NOT NULL,
          source      TEXT NOT NULL,
          count       INTEGER NOT NULL,
          imported_at TEXT NOT NULL
        );
      `)
    }
  },
  {
    version: 5,
    name: 'ingresso-e-nome-do-cracha',
    up(db) {
      db.exec(`
        -- Código do ingresso: identidade de verdade da pessoa no evento, bem
        -- mais confiável que o e-mail (que pode vir vazio) ou o nome (que pode
        -- repetir). Guardado como veio no arquivo e, ao lado, na forma
        -- canônica usada para comparar — ver normalizarIngresso.
        ALTER TABLE invitees ADD COLUMN ticket_code TEXT NOT NULL DEFAULT '';
        ALTER TABLE invitees ADD COLUMN ticket_norm TEXT NOT NULL DEFAULT '';
        -- Nome que a própria pessoa escolheu para o crachá na inscrição.
        ALTER TABLE invitees ADD COLUMN badge_name  TEXT NOT NULL DEFAULT '';

        CREATE INDEX idx_invitees_ticket ON invitees(ticket_norm);

        ALTER TABLE participants ADD COLUMN ticket_code TEXT NOT NULL DEFAULT '';
        ALTER TABLE participants ADD COLUMN ticket_norm TEXT NOT NULL DEFAULT '';
        ALTER TABLE participants ADD COLUMN badge_name  TEXT NOT NULL DEFAULT '';

        -- Índice comum, não UNIQUE: "Cadastrar mesmo assim" precisa continuar
        -- podendo criar um segundo registro com o mesmo ingresso. A regra de
        -- duplicidade mora no serviço de cadastro, onde o operador decide.
        CREATE INDEX idx_participants_ticket ON participants(ticket_norm);
      `)
    }
  }
]

export const LATEST_VERSION = MIGRATIONS.reduce((max, m) => Math.max(max, m.version), 0)

export function currentVersion(db: Db): number {
  const rows = db.pragma('user_version') as Array<{ user_version: number }>
  return rows[0]?.user_version ?? 0
}

export interface MigrationOutcome {
  from: number
  to: number
  applied: string[]
}

/**
 * Aplica cada migração pendente em sua própria transação. `onBeforeUpgrade` é
 * chamado apenas quando há um banco já existente a ser atualizado — é o gancho
 * usado para gerar o backup antes de mexer nos dados.
 */
export function runMigrations(
  db: Db,
  onBeforeUpgrade?: (from: number, to: number) => void
): MigrationOutcome {
  const from = currentVersion(db)
  const pending = MIGRATIONS.filter((m) => m.version > from).sort((a, b) => a.version - b.version)
  if (pending.length === 0) return { from, to: from, applied: [] }

  if (from > 0) onBeforeUpgrade?.(from, LATEST_VERSION)

  const applied: string[] = []
  for (const migration of pending) {
    const tx = db.transaction(() => {
      migration.up(db)
      db.pragma(`user_version = ${migration.version}`)
    })
    tx()
    applied.push(`${migration.version}-${migration.name}`)
  }

  return { from, to: currentVersion(db), applied }
}

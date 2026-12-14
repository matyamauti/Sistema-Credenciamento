import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { toLocalIso } from '@shared/time'

import { loadSettings, saveSettings } from '../src/main/config'
import { openDatabase } from '../src/main/db/index'
import { LATEST_VERSION, MIGRATIONS, currentVersion } from '../src/main/db/migrations'
import * as outbox from '../src/main/db/repositories/outbox'
import * as printJobs from '../src/main/db/repositories/printJobs'
import * as participantsRepo from '../src/main/db/repositories/participants'
import { getAllRaw, setManyRaw } from '../src/main/db/repositories/settings'
import { register } from '../src/main/services/registration'
import { input, makeEnv, token, type TestEnv } from './helpers'

let env: TestEnv

beforeEach(() => {
  env = makeEnv()
})

afterEach(() => {
  env.cleanup()
})

describe('migrações', () => {
  it('aplica o esquema e marca a versão', () => {
    expect(currentVersion(env.db)).toBe(LATEST_VERSION)
  })

  it('não reaplica ao reabrir o mesmo banco', () => {
    env.db.close()
    const reopened = openDatabase(env.dbFile, { backupDir: env.backupDir })
    expect(reopened.migration.applied).toEqual([])
    expect(currentVersion(reopened.db)).toBe(LATEST_VERSION)
    reopened.db.close()
  })

  it('preserva os cadastros ao reabrir', () => {
    register(env.db, input(), { requestToken: token() })
    env.db.close()
    const reopened = openDatabase(env.dbFile, { backupDir: env.backupDir })
    expect(participantsRepo.countActive(reopened.db)).toBe(1)
    reopened.db.close()
  })

  it('atualiza um banco de versão anterior sem perder cadastro', () => {
    // O notebook do evento é atualizado instalando por cima, e a migração roda
    // sobre o banco que já tem os cadastros do dia. Aqui o banco antigo é
    // montado de verdade — só as migrações daquela época — e é por isso que
    // este teste pega uma coluna nova esquecida em algum INSERT.
    const antigo = join(env.dir, 'versao-anterior.db')
    const anterior = LATEST_VERSION - 1
    const cru = new Database(antigo)
    for (const migration of MIGRATIONS.filter((m) => m.version <= anterior)) {
      migration.up(cru)
      cru.pragma(`user_version = ${migration.version}`)
    }
    cru
      .prepare(
        `INSERT INTO participants
           (uuid, request_token, first_name, last_name, email, phone, company,
            job_title, email_norm, search_norm, created_at, created_day)
         VALUES ('uuid-antigo', 'tok-antigo', 'Ana', 'Lima', 'ana@acme.com.br',
                 '11987654321', 'Acme', 'Gerente', 'ana@acme.com.br', 'ana lima',
                 '2026-12-10T09:00:00-03:00', '2026-12-10')`
      )
      .run()
    cru.close()

    const reopened = openDatabase(antigo, { backupDir: env.backupDir })
    try {
      expect(currentVersion(reopened.db)).toBe(LATEST_VERSION)
      expect(participantsRepo.countActive(reopened.db)).toBe(1)
      // Quem já estava cadastrado fica sem ingresso — vazio, não quebrado.
      const ana = participantsRepo.findByUuid(reopened.db, 'uuid-antigo')
      expect(ana?.firstName).toBe('Ana')
      expect(ana?.ticketCode).toBe('')
      expect(ana?.badgeName).toBe('')
    } finally {
      reopened.db.close()
    }
  })

  it('usa WAL', () => {
    const mode = env.db.pragma('journal_mode') as Array<{ journal_mode: string }>
    expect(mode[0]?.journal_mode).toBe('wal')
  })
})

describe('outbox', () => {
  const now = () => toLocalIso(new Date())

  it('mantém no máximo uma pendência por uuid e operação', () => {
    outbox.enqueue(env.db, 'u1', 'append', now())
    outbox.enqueue(env.db, 'u1', 'append', now())
    outbox.enqueue(env.db, 'u1', 'append', now())
    expect(outbox.countPending(env.db)).toBe(1)
  })

  it('ignora um update enquanto o append ainda está pendente', () => {
    outbox.enqueue(env.db, 'u1', 'append', now())
    outbox.enqueue(env.db, 'u1', 'update', now())
    const pending = outbox.pending(env.db)
    expect(pending).toHaveLength(1)
    expect(pending[0]?.op).toBe('append')
  })

  it('aceita um update depois que o append foi concluído', () => {
    outbox.enqueue(env.db, 'u1', 'append', now())
    outbox.markDone(
      env.db,
      outbox.pending(env.db).map((r) => r.id),
      now()
    )
    outbox.enqueue(env.db, 'u1', 'update', now())
    expect(outbox.countPending(env.db)).toBe(1)
    expect(outbox.pending(env.db)[0]?.op).toBe('update')
  })

  it('conta tentativas e guarda o último erro', () => {
    outbox.enqueue(env.db, 'u1', 'append', now())
    const ids = outbox.pending(env.db).map((r) => r.id)
    outbox.markError(env.db, ids, 'planilha aberta')
    outbox.markError(env.db, ids, 'planilha aberta')
    expect(outbox.maxAttempts(env.db)).toBe(2)
    expect(outbox.lastError(env.db)).toBe('planilha aberta')
  })
})

describe('configuração de impressão', () => {
  it('preserva a impressora e ignora ajustes laterais de instalações antigas', () => {
    setManyRaw(env.db, { printerName: '4BARCODE 3B-320B', printerOffsetXmm: '-1.25' })
    const loaded = loadSettings(env.db, env.backupDir)
    expect(loaded.printerName).toBe('4BARCODE 3B-320B')
    expect(loaded).not.toHaveProperty('printerOffsetXmm')
    const oldPatch = { printerName: 'Outra térmica', printerOffsetXmm: 3 }
    expect(saveSettings(env.db, env.backupDir, oldPatch).printerName).toBe('Outra térmica')
    expect(getAllRaw(env.db).printerOffsetXmm).toBe('-1.25')
  })

  it('aplica a etiqueta fixa também em instalações com medidas antigas', () => {
    const old = { labelWidthMm: '90', labelHeightMm: '29', labelPaddingMm: '5', labelNameScale: '1.4' }
    const fixed = { labelWidthMm: 80, labelHeightMm: 50, labelPaddingMm: 2, labelNameScale: 1 }
    setManyRaw(env.db, { ...old, printerName: 'Térmica' })
    expect(loadSettings(env.db, env.backupDir)).toMatchObject({ ...fixed, printerName: 'Térmica' })
    expect(saveSettings(env.db, env.backupDir, { printerName: 'Balcão 2', labelWidthMm: 100 }))
      .toMatchObject({ ...fixed, printerName: 'Balcão 2' })
    expect(getAllRaw(env.db)).toMatchObject(old)
  })
})

describe('trabalhos de impressão', () => {
  it('marca órfãos como não confirmados, sem reimprimir', () => {
    const result = register(env.db, input(), { requestToken: token() })
    if (result.kind !== 'created') throw new Error('esperado created')

    const jobId = printJobs.create(env.db, {
      participantId: result.participant.id,
      kind: 'first',
      printerName: 'Impressora',
      labelWidthMm: 100,
      labelHeightMm: 50,
      createdAt: toLocalIso(new Date())
    })

    const changed = printJobs.markOrphansUnconfirmed(env.db, toLocalIso(new Date()))
    expect(changed).toBe(1)

    const jobs = printJobs.byParticipant(env.db, result.participant.id)
    expect(jobs[0]?.id).toBe(jobId)
    expect(jobs[0]?.status).toBe('unconfirmed')
    expect(jobs[0]?.failureReason).toContain('encerrado antes da confirmação')
    expect(printJobs.countUnconfirmed(env.db)).toBe(1)
  })

  it('o contador zera depois de uma reimpressão bem-sucedida', () => {
    const result = register(env.db, input(), { requestToken: token() })
    if (result.kind !== 'created') throw new Error('esperado created')
    const now = () => toLocalIso(new Date())

    const falhou = printJobs.create(env.db, {
      participantId: result.participant.id,
      kind: 'first',
      printerName: 'Impressora',
      labelWidthMm: 100,
      labelHeightMm: 50,
      createdAt: now()
    })
    printJobs.settle(env.db, falhou, 'failed', 'Sem papel', now())
    expect(printJobs.countUnconfirmed(env.db)).toBe(1)

    const reimpressao = printJobs.create(env.db, {
      participantId: result.participant.id,
      kind: 'reprint',
      printerName: 'Impressora',
      labelWidthMm: 100,
      labelHeightMm: 50,
      createdAt: now()
    })
    printJobs.settle(env.db, reimpressao, 'sent', null, now())

    // A falha antiga continua no histórico, mas não conta mais como pendência.
    expect(printJobs.byParticipant(env.db, result.participant.id)).toHaveLength(2)
    expect(printJobs.countUnconfirmed(env.db)).toBe(0)
  })

  it('etiqueta de teste que falha não entra no contador operacional', () => {
    const id = printJobs.create(env.db, {
      participantId: null,
      kind: 'test',
      printerName: 'Impressora',
      labelWidthMm: 100,
      labelHeightMm: 50,
      createdAt: toLocalIso(new Date())
    })
    printJobs.settle(env.db, id, 'failed', 'Sem impressora', toLocalIso(new Date()))
    expect(printJobs.countUnconfirmed(env.db)).toBe(0)
  })
})

describe('consulta de participantes', () => {
  it('busca por nome sem acento, e-mail e empresa', () => {
    register(env.db, input({ firstName: 'José', lastName: 'Gonçalves', email: 'jose@x.com', company: 'Açaí Ltda' }), {
      requestToken: token()
    })

    expect(participantsRepo.search(env.db, 'jose')).toHaveLength(1)
    expect(participantsRepo.search(env.db, 'goncalves')).toHaveLength(1)
    expect(participantsRepo.search(env.db, 'JOSÉ')).toHaveLength(1)
    expect(participantsRepo.search(env.db, 'acai')).toHaveLength(1)
    expect(participantsRepo.search(env.db, 'jose@x')).toHaveLength(1)
    expect(participantsRepo.search(env.db, 'inexistente')).toHaveLength(0)
  })

  it('conta cadastros do dia', () => {
    const day = new Date(2026, 10, 26, 10, 0, 0)
    register(env.db, input(), { requestToken: token() }, day)
    register(env.db, input(), { requestToken: token() }, day)
    register(env.db, input(), { requestToken: token() }, new Date(2026, 10, 27, 10, 0, 0))

    expect(participantsRepo.countOnDay(env.db, '2026-11-26')).toBe(2)
    expect(participantsRepo.countOnDay(env.db, '2026-11-27')).toBe(1)
    expect(participantsRepo.countActive(env.db)).toBe(3)
  })
})

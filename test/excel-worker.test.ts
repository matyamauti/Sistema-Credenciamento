import { existsSync, rmSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import * as excelRows from '../src/main/db/repositories/excelRows'
import * as outbox from '../src/main/db/repositories/outbox'
import * as participantsRepo from '../src/main/db/repositories/participants'
import { openDatabase } from '../src/main/db/index'
import { ExcelSyncWorker } from '../src/main/excel/worker'
import { register, updateParticipant } from '../src/main/services/registration'
import { silentLogger } from '../src/main/util/logger'
import { FileLock, input, makeEnv, readSheet, token, type TestEnv } from './helpers'

let env: TestEnv
let worker: ExcelSyncWorker

function makeWorker(e: TestEnv = env): ExcelSyncWorker {
  return new ExcelSyncWorker({
    db: e.db,
    excelPath: () => e.excelFile,
    backupDir: () => e.backupDir,
    logger: silentLogger
  })
}

beforeEach(() => {
  env = makeEnv()
  worker = makeWorker()
})

afterEach(() => {
  worker.stop()
  env.cleanup()
})

describe('sincronização normal', () => {
  it('grava as pendências e limpa a fila', async () => {
    register(env.db, input(), { requestToken: token() })
    register(env.db, input(), { requestToken: token() })

    const report = await worker.drain()
    expect(report.appended).toBe(2)
    expect(report.pending).toBe(0)
    expect(report.error).toBeNull()

    const sheet = await readSheet(env.excelFile)
    expect(sheet.rowCount).toBe(2)
  })

  it('não faz nada quando não há pendência', async () => {
    const report = await worker.drain()
    expect(report).toMatchObject({ appended: 0, updated: 0, pending: 0, error: null })
    expect(existsSync(env.excelFile)).toBe(false)
  })

  it('registra em que linha cada cadastro ficou', async () => {
    const created = register(env.db, input(), { requestToken: token() })
    if (created.kind !== 'created') throw new Error('esperado created')

    await worker.drain()
    expect(excelRows.getRow(env.db, created.participant.uuid)).toBe(2)
    expect(participantsRepo.findById(env.db, created.participant.id)?.excelRow).toBe(2)
    expect(participantsRepo.findById(env.db, created.participant.id)?.excelPending).toBe(false)
  })

  it('duas passadas seguidas não duplicam linha', async () => {
    register(env.db, input(), { requestToken: token() })
    await worker.drain()
    await worker.drain()
    expect((await readSheet(env.excelFile)).rowCount).toBe(1)
  })

  it('correção reescreve a mesma linha, sem acrescentar', async () => {
    const created = register(env.db, input({ firstName: 'Mara' }), { requestToken: token() })
    if (created.kind !== 'created') throw new Error('esperado created')
    await worker.drain()

    updateParticipant(env.db, created.participant.id, {
      ...created.participant,
      firstName: 'Maria'
    })
    const report = await worker.drain()

    expect(report.updated).toBe(1)
    expect(report.appended).toBe(0)
    const sheet = await readSheet(env.excelFile)
    expect(sheet.rowCount).toBe(1)
    expect(sheet.rows[0]?.firstName).toBe('Maria')
    expect(sheet.rows[0]?.row).toBe(2)
  })

  it('grava também uma correção feita durante a escrita da planilha', async () => {
    const created = register(env.db, input({ firstName: 'Mara' }), { requestToken: token() })
    if (created.kind !== 'created') throw new Error('esperado created')

    const writing = worker.drain()
    updateParticipant(env.db, created.participant.id, {
      ...created.participant,
      firstName: 'Maria'
    })
    await writing
    await worker.drain()

    expect((await readSheet(env.excelFile)).rows).toMatchObject([
      { row: 2, firstName: 'Maria' }
    ])
    expect(outbox.countPending(env.db)).toBe(0)
  })

  it('encerra pendência de cadastro cancelado sem travar a fila', async () => {
    const created = register(env.db, input(), { requestToken: token() })
    if (created.kind !== 'created') throw new Error('esperado created')
    participantsRepo.softDelete(env.db, created.participant.id, new Date().toISOString())

    const report = await worker.drain()
    expect(report.pending).toBe(0)
  })

  it('remove o cadastro gravado e atualiza o número da linha dos registros restantes', async () => {
    const removed = register(env.db, input({ firstName: 'Ana' }), { requestToken: token() })
    const kept = register(env.db, input({ firstName: 'Bruno' }), { requestToken: token() })
    if (removed.kind !== 'created' || kept.kind !== 'created') throw new Error('Esperado created')
    await worker.drain()

    const at = new Date().toISOString()
    participantsRepo.softDelete(env.db, removed.participant.id, at)
    outbox.enqueue(env.db, removed.participant.uuid, 'update', at)
    const lock = await FileLock.acquire(env.excelFile)
    try {
      expect(await worker.drain()).toMatchObject({ locked: true, pending: 1 })
      expect(participantsRepo.countActive(env.db)).toBe(1)
    } finally {
      await lock.release()
    }

    expect(await worker.drain()).toMatchObject({ pending: 0, error: null })
    expect((await readSheet(env.excelFile)).rows).toMatchObject([
      { uuid: kept.participant.uuid, row: 2 }
    ])
    expect(excelRows.getRow(env.db, removed.participant.uuid)).toBeNull()
    expect(excelRows.getRow(env.db, kept.participant.uuid)).toBe(2)
  })

  it('propaga a remoção feita durante uma gravação em andamento', async () => {
    const result = register(env.db, input(), { requestToken: token() })
    if (result.kind !== 'created') throw new Error('Esperado created')
    const writing = worker.drain()
    const at = new Date().toISOString()
    participantsRepo.softDelete(env.db, result.participant.id, at)
    outbox.enqueue(env.db, result.participant.uuid, 'update', at)
    await writing
    await worker.drain()
    expect((await readSheet(env.excelFile)).rows).toEqual([])
    expect(outbox.countPending(env.db)).toBe(0)
  })
})

describe('planilha aberta no Excel (arquivo travado)', () => {
  it('mantém o cadastro, deixa a pendência e não duplica ao liberar', async () => {
    // A planilha precisa existir para ser travada.
    register(env.db, input(), { requestToken: token() })
    await worker.drain()
    expect((await readSheet(env.excelFile)).rowCount).toBe(1)

    const lock = await FileLock.acquire(env.excelFile)
    try {
      const created = register(env.db, input({ firstName: 'Bruno' }), { requestToken: token() })
      expect(created.kind).toBe('created')

      const report = await worker.drain()

      // O cadastro está salvo e a pendência permanece para nova tentativa.
      expect(report.locked).toBe(true)
      expect(report.error).toContain('aberta no Excel')
      expect(report.pending).toBe(1)
      expect(participantsRepo.countActive(env.db)).toBe(2)
      expect(outbox.maxAttempts(env.db)).toBeGreaterThan(0)

      // A planilha no disco continua íntegra, com a linha anterior.
      expect((await readSheet(env.excelFile)).rowCount).toBe(1)
    } finally {
      await lock.release()
    }

    // Depois de fechar o Excel, a pendência drena e gera UMA linha nova.
    const after = await worker.drain()
    expect(after.appended).toBe(1)
    expect(after.pending).toBe(0)

    const sheet = await readSheet(env.excelFile)
    expect(sheet.rowCount).toBe(2)
    expect(new Set(sheet.rows.map((r) => r.uuid)).size).toBe(2)
  })

  it('várias tentativas durante o bloqueio não geram linhas repetidas', async () => {
    register(env.db, input(), { requestToken: token() })
    await worker.drain()

    const lock = await FileLock.acquire(env.excelFile)
    try {
      register(env.db, input(), { requestToken: token() })
      register(env.db, input(), { requestToken: token() })
      for (let i = 0; i < 5; i++) await worker.drain()
      expect(outbox.countPending(env.db)).toBe(2)
    } finally {
      await lock.release()
    }

    await worker.drain()
    const sheet = await readSheet(env.excelFile)
    expect(sheet.rowCount).toBe(3)
    expect(new Set(sheet.rows.map((r) => r.uuid)).size).toBe(3)
  })

  it('cadastros feitos durante o bloqueio aparecem todos depois', async () => {
    const lock0 = await (async () => {
      register(env.db, input(), { requestToken: token() })
      await worker.drain()
      return FileLock.acquire(env.excelFile)
    })()

    try {
      for (let i = 0; i < 10; i++) {
        register(env.db, input(), { requestToken: token() })
      }
      await worker.drain()
      expect(outbox.countPending(env.db)).toBe(10)
    } finally {
      await lock0.release()
    }

    await worker.drain()
    expect((await readSheet(env.excelFile)).rowCount).toBe(11)
    expect(outbox.countPending(env.db)).toBe(0)
  })
})

describe('reinício do aplicativo', () => {
  it('drena no próximo start o que ficou pendente', async () => {
    register(env.db, input(), { requestToken: token() })
    register(env.db, input(), { requestToken: token() })
    // Encerramento abrupto: nada foi sincronizado.
    expect(outbox.countPending(env.db)).toBe(2)
    env.db.close()

    const reopened = openDatabase(env.dbFile, { backupDir: env.backupDir })
    const restarted = new ExcelSyncWorker({
      db: reopened.db,
      excelPath: () => env.excelFile,
      backupDir: () => env.backupDir,
      logger: silentLogger
    })
    try {
      const report = await restarted.drain()
      expect(report.appended).toBe(2)
      expect(report.pending).toBe(0)
      expect((await readSheet(env.excelFile)).rowCount).toBe(2)
    } finally {
      restarted.stop()
      reopened.db.close()
    }
  })

  it('não reescreve o que já havia sido sincronizado antes do reinício', async () => {
    register(env.db, input(), { requestToken: token() })
    await worker.drain()
    register(env.db, input(), { requestToken: token() })
    env.db.close()

    const reopened = openDatabase(env.dbFile, { backupDir: env.backupDir })
    const restarted = new ExcelSyncWorker({
      db: reopened.db,
      excelPath: () => env.excelFile,
      backupDir: () => env.backupDir,
      logger: silentLogger
    })
    try {
      const report = await restarted.drain()
      expect(report.appended).toBe(1)
      expect(report.updated).toBe(0)
      expect((await readSheet(env.excelFile)).rowCount).toBe(2)
    } finally {
      restarted.stop()
      reopened.db.close()
    }
  })
})

describe('verificar planilha', () => {
  it('reacrescenta os registros que faltam no arquivo', async () => {
    register(env.db, input(), { requestToken: token() })
    register(env.db, input(), { requestToken: token() })
    await worker.drain()
    expect((await readSheet(env.excelFile)).rowCount).toBe(2)

    // Alguém apagou a planilha durante o evento.
    rmSync(env.excelFile)

    const report = await worker.verify()
    expect(report.appended).toBe(2)
    expect((await readSheet(env.excelFile)).rowCount).toBe(2)
  })

  it('reaprende as linhas de uma planilha existente', async () => {
    const created = register(env.db, input(), { requestToken: token() })
    if (created.kind !== 'created') throw new Error('esperado created')
    await worker.drain()

    excelRows.clear(env.db)
    expect(excelRows.getRow(env.db, created.participant.uuid)).toBeNull()

    await worker.verify()
    expect(excelRows.getRow(env.db, created.participant.uuid)).toBe(2)
  })

  it('não duplica quando tudo já está na planilha', async () => {
    register(env.db, input(), { requestToken: token() })
    await worker.drain()
    const report = await worker.verify()
    expect(report.appended).toBe(0)
    expect((await readSheet(env.excelFile)).rowCount).toBe(1)
  })
})

describe('regerar planilha', () => {
  it('reconstrói do banco, guarda backup e zera as pendências', async () => {
    register(env.db, input(), { requestToken: token() })
    await worker.drain()
    register(env.db, input(), { requestToken: token() })
    expect(outbox.countPending(env.db)).toBe(1)

    const report = await worker.regenerateAll()
    expect(report.rows).toBe(2)
    expect(report.backupPath).toBeTruthy()
    expect(existsSync(report.backupPath!)).toBe(true)
    expect(outbox.countPending(env.db)).toBe(0)
    expect((await readSheet(env.excelFile)).rowCount).toBe(2)
  })

  it('mantém a ordem de cadastro', async () => {
    const names = ['Ana', 'Bruno', 'Carla']
    for (const firstName of names) {
      register(env.db, input({ firstName }), { requestToken: token() })
    }
    await worker.regenerateAll()
    const sheet = await readSheet(env.excelFile)
    expect(sheet.rows.map((r) => r.firstName)).toEqual(names)
  })
})

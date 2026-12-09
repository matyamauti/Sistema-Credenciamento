/**
 * Trocar a pasta da planilha (ou o nome do evento) muda o arquivo de destino.
 * O mapa "uuid -> linha" apontava para o arquivo antigo, então o novo precisa
 * nascer completo — e não apenas com os cadastros feitos daqui em diante.
 */

import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { toLocalIso } from '@shared/time'
import { cloudServiceName, isCloudSyncedPath } from '@shared/storage'

import * as excelRows from '../src/main/db/repositories/excelRows'
import * as outbox from '../src/main/db/repositories/outbox'
import * as participantsRepo from '../src/main/db/repositories/participants'
import { ExcelSyncWorker } from '../src/main/excel/worker'
import { register } from '../src/main/services/registration'
import { silentLogger } from '../src/main/util/logger'
import { input, makeEnv, readSheet, token, type TestEnv } from './helpers'

let env: TestEnv

beforeEach(() => {
  env = makeEnv()
})

afterEach(() => {
  env.cleanup()
})

/**
 * Reproduz o que o núcleo faz quando o arquivo de destino muda: esquece as
 * linhas do arquivo antigo e reenfileira todos os cadastros.
 */
function rebindDestino(e: TestEnv): void {
  const now = toLocalIso(new Date())
  const tx = e.db.transaction(() => {
    excelRows.clear(e.db)
    for (const p of participantsRepo.listAll(e.db)) {
      outbox.enqueue(e.db, p.uuid, 'append', now)
    }
  })
  tx()
}

function makeWorker(e: TestEnv, arquivo: string): ExcelSyncWorker {
  return new ExcelSyncWorker({
    db: e.db,
    excelPath: () => arquivo,
    backupDir: () => e.backupDir,
    logger: silentLogger
  })
}

describe('troca da pasta de destino', () => {
  it('a planilha nova nasce completa, com todos os cadastros', async () => {
    const antigo = env.excelFile
    const novo = join(env.dir, 'pasta-local', 'credenciados.xlsx')

    const primeiro = makeWorker(env, antigo)
    register(env.db, input({ firstName: 'Ana' }), { requestToken: token() })
    register(env.db, input({ firstName: 'Bruno' }), { requestToken: token() })
    await primeiro.drain()
    primeiro.stop()
    expect((await readSheet(antigo)).rowCount).toBe(2)

    // Troca de destino.
    rebindDestino(env)
    const segundo = makeWorker(env, novo)
    try {
      register(env.db, input({ firstName: 'Carla' }), { requestToken: token() })
      await segundo.drain()

      const planilhaNova = await readSheet(novo)
      expect(planilhaNova.rowCount).toBe(3)
      expect(planilhaNova.rows.map((r) => r.firstName)).toEqual(['Ana', 'Bruno', 'Carla'])
    } finally {
      segundo.stop()
    }
  })

  it('a planilha antiga permanece intacta', async () => {
    const antigo = env.excelFile
    const novo = join(env.dir, 'outra', 'credenciados.xlsx')

    const primeiro = makeWorker(env, antigo)
    register(env.db, input({ firstName: 'Ana' }), { requestToken: token() })
    await primeiro.drain()
    primeiro.stop()

    rebindDestino(env)
    const segundo = makeWorker(env, novo)
    try {
      await segundo.drain()
      const planilhaAntiga = await readSheet(antigo)
      expect(planilhaAntiga.rowCount).toBe(1)
      expect(planilhaAntiga.rows[0]?.firstName).toBe('Ana')
    } finally {
      segundo.stop()
    }
  })

  it('não duplica se a mesma troca for aplicada duas vezes', async () => {
    const novo = join(env.dir, 'destino', 'credenciados.xlsx')
    register(env.db, input(), { requestToken: token() })
    register(env.db, input(), { requestToken: token() })

    rebindDestino(env)
    rebindDestino(env)

    const worker = makeWorker(env, novo)
    try {
      await worker.drain()
      expect((await readSheet(novo)).rowCount).toBe(2)
      expect(outbox.countPending(env.db)).toBe(0)
    } finally {
      worker.stop()
    }
  })

  it('o mapa de linhas passa a apontar para o arquivo novo', async () => {
    const novo = join(env.dir, 'destino', 'credenciados.xlsx')
    const criado = register(env.db, input(), { requestToken: token() })
    if (criado.kind !== 'created') throw new Error('esperado created')

    const primeiro = makeWorker(env, env.excelFile)
    await primeiro.drain()
    primeiro.stop()

    rebindDestino(env)
    expect(excelRows.getRow(env.db, criado.participant.uuid)).toBeNull()

    const segundo = makeWorker(env, novo)
    try {
      await segundo.drain()
      expect(excelRows.getRow(env.db, criado.participant.uuid)).toBe(2)
    } finally {
      segundo.stop()
    }
  })
})

describe('detecção de pasta sincronizada', () => {
  it('reconhece os serviços mais comuns', () => {
    expect(isCloudSyncedPath('C:\\Users\\ana\\OneDrive\\Documentos\\Credenciamento')).toBe(true)
    expect(cloudServiceName('C:\\Users\\ana\\OneDrive\\Documentos')).toBe('OneDrive')
    expect(cloudServiceName('C:\\Users\\ana\\Dropbox\\eventos')).toBe('Dropbox')
    expect(cloudServiceName('C:\\Users\\ana\\Google Drive\\Meu Drive')).toBe('Google Drive')
  })

  it('não acusa pastas locais', () => {
    expect(isCloudSyncedPath('C:\\Users\\Public\\Documents\\Credenciamento')).toBe(false)
    expect(isCloudSyncedPath('D:\\Eventos\\Credenciamento')).toBe(false)
    expect(cloudServiceName('C:\\Users\\Public\\Documents')).toBeNull()
  })

  it('ignora maiúsculas e barras invertidas', () => {
    expect(isCloudSyncedPath('c:/users/ana/onedrive/docs')).toBe(true)
  })

  it('lida com caminho vazio', () => {
    expect(isCloudSyncedPath('')).toBe(false)
  })
})

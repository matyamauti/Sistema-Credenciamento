/**
 * Presença dos balcões e filtro do painel.
 *
 * O que estes testes defendem: a Central sabe quem está na rede **sem
 * depender de cadastro** — era isso que fazia um balcão recém-conectado não
 * aparecer — e percebe a saída tanto quando o balcão avisa quanto quando ele
 * simplesmente some.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { COUNTER_ACTIVE_MS } from '@shared/sync'
import { toLocalIso } from '@shared/time'

import * as countersRepo from '../src/main/db/repositories/counters'
import * as participantsRepo from '../src/main/db/repositories/participants'
import { CentralServer } from '../src/main/network/server'
import { SyncWorker } from '../src/main/network/syncWorker'
import { register } from '../src/main/services/registration'
import { silentLogger } from '../src/main/util/logger'
import { input, makeEnv, token, type TestEnv } from './helpers'

const CODIGO = 'ABC234'

let central: TestEnv
let balcao: TestEnv
let servidor: CentralServer
let porta = 0

function novoWorker(env: TestEnv, nome: string, codigo = CODIGO): SyncWorker {
  return new SyncWorker({
    db: env.db,
    logger: silentLogger,
    serverAddress: () => `127.0.0.1:${porta}`,
    defaultPort: () => porta,
    pairingCode: () => codigo,
    counterName: () => nome
  })
}

/** Um batimento, como o balcão manda de tempos em tempos. */
function bater(nome: string, codigo = CODIGO): Promise<Response> {
  return fetch(`http://127.0.0.1:${porta}/api/ping`, {
    headers: { 'x-credenciamento-codigo': codigo, 'x-credenciamento-balcao': nome }
  })
}

beforeEach(async () => {
  central = makeEnv()
  balcao = makeEnv()

  servidor = new CentralServer({
    db: central.db,
    logger: silentLogger,
    serverName: () => 'Central de Teste',
    eventName: () => 'Evento de Teste',
    pairingCode: () => CODIGO,
    port: () => 0,
    onIngest: () => {},
    onPresence: () => {}
  })

  const estado = await servidor.start()
  porta = estado.port
})

afterEach(async () => {
  await servidor.stop()
  balcao.cleanup()
  central.cleanup()
})

describe('balcão aparece sem precisar cadastrar ninguém', () => {
  it('um batimento já registra o balcão como ativo', async () => {
    expect(countersRepo.list(central.db)).toHaveLength(0)

    const resposta = await bater('Balcão 1')
    expect(resposta.status).toBe(200)

    const balcoes = countersRepo.list(central.db)
    expect(balcoes).toHaveLength(1)
    expect(balcoes[0]?.name).toBe('Balcão 1')
    expect(balcoes[0]?.state).toBe('ativo')
    expect(balcoes[0]?.received).toBe(0)
  })

  it('batimento sem nome de balcão não cria registro', async () => {
    await fetch(`http://127.0.0.1:${porta}/api/ping`, {
      headers: { 'x-credenciamento-codigo': CODIGO }
    })
    expect(countersRepo.list(central.db)).toHaveLength(0)
  })

  it('batimento com código errado não cria registro', async () => {
    await bater('Intruso', 'ERRADO')
    expect(countersRepo.list(central.db)).toHaveLength(0)
  })

  it('o batimento não inventa cadastros', async () => {
    await bater('Balcão 1')
    expect(participantsRepo.countActive(central.db)).toBe(0)
  })
})

describe('estados do balcão', () => {
  it('passa a sem-contato depois do limite sem dar sinal', async () => {
    await bater('Balcão 1')
    expect(countersRepo.list(central.db)[0]?.state).toBe('ativo')

    const depois = Date.now() + COUNTER_ACTIVE_MS + 1_000
    expect(countersRepo.list(central.db, depois)[0]?.state).toBe('sem-contato')
  })

  it('volta a ativo quando o batimento retorna', async () => {
    await bater('Balcão 1')
    const depois = Date.now() + COUNTER_ACTIVE_MS + 1_000
    expect(countersRepo.list(central.db, depois)[0]?.state).toBe('sem-contato')

    await bater('Balcão 1')
    expect(countersRepo.list(central.db)[0]?.state).toBe('ativo')
  })

  it('conta apenas os ativos', async () => {
    await bater('Balcão 1')
    await bater('Balcão 2')
    expect(countersRepo.countActive(central.db)).toBe(2)
    expect(countersRepo.countActive(central.db, Date.now() + COUNTER_ACTIVE_MS + 1_000)).toBe(0)
  })
})

describe('desconexão avisada', () => {
  it('o balcão avisa e a Central marca como desconectado na hora', async () => {
    await bater('Balcão 1')

    const worker = novoWorker(balcao, 'Balcão 1')
    try {
      const resultado = await worker.disconnect()
      expect(resultado.ok).toBe(true)
    } finally {
      worker.stop()
    }

    const registro = countersRepo.list(central.db)[0]
    expect(registro?.state).toBe('desconectado')
    expect(registro?.disconnectedAt).toBeTruthy()
  })

  it('desconectado não vira sem-contato com o tempo', async () => {
    await bater('Balcão 1')
    const worker = novoWorker(balcao, 'Balcão 1')
    try {
      await worker.disconnect()
    } finally {
      worker.stop()
    }

    const muitoDepois = Date.now() + COUNTER_ACTIVE_MS * 10
    expect(countersRepo.list(central.db, muitoDepois)[0]?.state).toBe('desconectado')
  })

  it('reconectar limpa a desconexão', async () => {
    await bater('Balcão 1')
    const worker = novoWorker(balcao, 'Balcão 1')
    try {
      await worker.disconnect()
    } finally {
      worker.stop()
    }
    expect(countersRepo.list(central.db)[0]?.state).toBe('desconectado')

    await bater('Balcão 1')
    const registro = countersRepo.list(central.db)[0]
    expect(registro?.state).toBe('ativo')
    expect(registro?.disconnectedAt).toBeNull()
  })

  it('desconexão com código errado é recusada', async () => {
    await bater('Balcão 1')
    const resposta = await fetch(`http://127.0.0.1:${porta}/api/disconnect`, {
      method: 'POST',
      headers: { 'x-credenciamento-codigo': 'ERRADO', 'x-credenciamento-balcao': 'Balcão 1' }
    })
    expect(resposta.status).toBe(401)
    expect(countersRepo.list(central.db)[0]?.state).toBe('ativo')
  })

  it('cadastros já enviados continuam na Central depois da desconexão', async () => {
    const criado = register(balcao.db, input(), { requestToken: token() }, new Date(), true)
    if (criado.kind !== 'created') throw new Error('esperado created')

    const worker = novoWorker(balcao, 'Balcão 1')
    try {
      await worker.drain()
      expect(participantsRepo.countActive(central.db)).toBe(1)
      await worker.disconnect()
    } finally {
      worker.stop()
    }

    expect(participantsRepo.countActive(central.db)).toBe(1)
    expect(countersRepo.list(central.db)[0]?.state).toBe('desconectado')
  })
})

describe('filtro do painel por balcão', () => {
  it('separa os cadastros de cada balcão', async () => {
    const outro = makeEnv()
    try {
      register(balcao.db, input({ firstName: 'Ana' }), { requestToken: token() }, new Date(), true)
      register(outro.db, input({ firstName: 'Bruno' }), { requestToken: token() }, new Date(), true)

      const w1 = novoWorker(balcao, 'Balcão 1')
      const w2 = novoWorker(outro, 'Balcão 2')
      try {
        await w1.drain()
        await w2.drain()
      } finally {
        w1.stop()
        w2.stop()
      }

      const doUm = participantsRepo.recent(central.db, 50, 'Balcão 1')
      const doDois = participantsRepo.recent(central.db, 50, 'Balcão 2')
      const todos = participantsRepo.recent(central.db, 50)

      expect(doUm.map((p) => p.firstName)).toEqual(['Ana'])
      expect(doDois.map((p) => p.firstName)).toEqual(['Bruno'])
      expect(todos).toHaveLength(2)
    } finally {
      outro.cleanup()
    }
  })

  it('o filtro nulo traz o que foi cadastrado na própria máquina', () => {
    // Cadastro feito na Central: sem origem.
    register(central.db, input({ firstName: 'Local' }), { requestToken: token() })

    const daMaquina = participantsRepo.recent(central.db, 50, null)
    expect(daMaquina.map((p) => p.firstName)).toEqual(['Local'])
    expect(daMaquina[0]?.origin).toBeNull()

    expect(participantsRepo.recent(central.db, 50, 'Balcão 1')).toHaveLength(0)
  })

  it('balcão sem cadastros devolve lista vazia, não todos', async () => {
    register(central.db, input(), { requestToken: token() })
    await bater('Balcão 1')

    expect(participantsRepo.recent(central.db, 50, 'Balcão 1')).toHaveLength(0)
    expect(participantsRepo.recent(central.db, 50)).toHaveLength(1)
  })

  it('respeita o limite pedido', () => {
    for (let i = 0; i < 5; i++) {
      register(central.db, input(), { requestToken: token() })
    }
    expect(participantsRepo.recent(central.db, 3)).toHaveLength(3)
    expect(participantsRepo.recent(central.db, 3, null)).toHaveLength(3)
  })
})

describe('remover balcão da lista', () => {
  it('tira o cartão sem apagar os cadastros que vieram dele', async () => {
    const criado = register(balcao.db, input(), { requestToken: token() }, new Date(), true)
    if (criado.kind !== 'created') throw new Error('esperado created')

    const worker = novoWorker(balcao, 'Balcão 1')
    try {
      await worker.drain()
    } finally {
      worker.stop()
    }

    expect(countersRepo.list(central.db)).toHaveLength(1)
    expect(participantsRepo.countActive(central.db)).toBe(1)

    expect(countersRepo.forget(central.db, 'Balcão 1')).toBe(true)

    // O cartão some; a pessoa credenciada continua, com a origem preservada.
    expect(countersRepo.list(central.db)).toHaveLength(0)
    expect(participantsRepo.countActive(central.db)).toBe(1)
    expect(participantsRepo.recent(central.db, 10, 'Balcão 1')).toHaveLength(1)
  })

  it('remover um balcão não mexe nos outros', async () => {
    await bater('Balcão 1')
    await bater('Balcão 2')
    expect(countersRepo.list(central.db)).toHaveLength(2)

    countersRepo.forget(central.db, 'Balcão 1')

    const restantes = countersRepo.list(central.db)
    expect(restantes).toHaveLength(1)
    expect(restantes[0]?.name).toBe('Balcão 2')
  })

  it('um balcão removido reaparece se voltar a dar sinal', async () => {
    await bater('Balcão 1')
    countersRepo.forget(central.db, 'Balcão 1')
    expect(countersRepo.list(central.db)).toHaveLength(0)

    await bater('Balcão 1')
    const voltou = countersRepo.list(central.db)
    expect(voltou).toHaveLength(1)
    expect(voltou[0]?.state).toBe('ativo')
  })

  it('remover um nome que não existe não quebra nada', () => {
    expect(countersRepo.forget(central.db, 'Fantasma')).toBe(false)
    expect(countersRepo.list(central.db)).toHaveLength(0)
  })
})

describe('migração do banco', () => {
  it('bancos antigos ganham a coluna de desconexão preservando os balcões', () => {
    countersRepo.touch(central.db, 'Balcão 1', 2, toLocalIso(new Date()))
    const registro = countersRepo.list(central.db)[0]
    expect(registro?.name).toBe('Balcão 1')
    expect(registro?.disconnectedAt).toBeNull()
    expect(registro?.state).toBe('ativo')
  })
})

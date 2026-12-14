/**
 * Replicação Balcão → Central.
 *
 * A propriedade que estes testes defendem é uma só: **nada na rede pode
 * impedir um cadastro.** Com a Central fora do ar o balcão continua gravando,
 * a pendência fica, e ao voltar tudo sobe — exatamente uma vez.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { enderecosParaBalcao } from '@shared/sync'
import { toLocalIso } from '@shared/time'
import type { ParticipantExtras } from '@shared/types'

import * as countersRepo from '../src/main/db/repositories/counters'
import * as participantsRepo from '../src/main/db/repositories/participants'
import * as syncOutbox from '../src/main/db/repositories/syncOutbox'
import { ExcelSyncWorker } from '../src/main/excel/worker'
import { CentralServer } from '../src/main/network/server'
import { SyncWorker } from '../src/main/network/syncWorker'
import { register, updateParticipant } from '../src/main/services/registration'
import { silentLogger } from '../src/main/util/logger'
import { input, makeEnv, readSheet, token, type TestEnv } from './helpers'

const CODIGO = 'ABC234'

let central: TestEnv
let balcao: TestEnv
let servidor: CentralServer
let porta = 0
let codigoDoServidor = CODIGO

function novoWorker(env: TestEnv, nome: string, codigo = CODIGO): SyncWorker {
  return new SyncWorker({
    db: env.db,
    logger: silentLogger,
    serverAddress: () => (porta > 0 ? `127.0.0.1:${porta}` : ''),
    defaultPort: () => porta,
    pairingCode: () => codigo,
    counterName: () => nome
  })
}

/** Cadastra no balcão já enfileirando a replicação. */
function cadastrar(env: TestEnv, overrides = {}, extras?: ParticipantExtras): string {
  const result = register(
    env.db,
    input(overrides),
    { requestToken: token(), ...(extras ? { extras } : {}) },
    new Date(),
    true
  )
  if (result.kind !== 'created') throw new Error(`esperado created, veio ${result.kind}`)
  return result.participant.uuid
}

beforeEach(async () => {
  central = makeEnv()
  balcao = makeEnv()
  codigoDoServidor = CODIGO

  servidor = new CentralServer({
    db: central.db,
    logger: silentLogger,
    serverName: () => 'Central de Teste',
    eventName: () => 'Evento de Teste',
    pairingCode: () => codigoDoServidor,
    port: () => 0,
    onIngest: () => {},
    onPresence: () => {}
  })

  const estado = await servidor.start()
  porta = estado.port
  expect(estado.running).toBe(true)
})

afterEach(async () => {
  await servidor.stop()
  balcao.cleanup()
  central.cleanup()
})

describe('replicação normal', () => {
  it('o cadastro chega à Central com o balcão de origem', async () => {
    const uuid = cadastrar(balcao, { firstName: 'Ana' })

    const worker = novoWorker(balcao, 'Balcão 1')
    try {
      const status = await worker.drain()
      expect(status.state).toBe('conectado')
      expect(status.pending).toBe(0)
    } finally {
      worker.stop()
    }

    const naCentral = participantsRepo.findByUuid(central.db, uuid)
    expect(naCentral).not.toBeNull()
    expect(naCentral?.firstName).toBe('Ana')
    expect(naCentral?.origin).toBe('Balcão 1')
  })

  it('registra o balcão para o painel', async () => {
    cadastrar(balcao)
    cadastrar(balcao)
    const worker = novoWorker(balcao, 'Balcão 2')
    try {
      await worker.drain()
    } finally {
      worker.stop()
    }

    const balcoes = countersRepo.list(central.db)
    expect(balcoes).toHaveLength(1)
    expect(balcoes[0]?.name).toBe('Balcão 2')
    expect(balcoes[0]?.received).toBe(2)
  })

  it('preserva o telefone como texto ao atravessar a rede', async () => {
    const uuid = cadastrar(balcao, { phone: '011998877665' })
    const worker = novoWorker(balcao, 'Balcão 1')
    try {
      await worker.drain()
    } finally {
      worker.stop()
    }
    expect(participantsRepo.findByUuid(central.db, uuid)?.phone).toBe('011998877665')
  })

  it('o ingresso e o nome do crachá chegam à Central', async () => {
    // A Central precisa deles para a planilha consolidada e para saber que
    // aquele ingresso já foi usado, mesmo tendo sido lido em outro balcão.
    const uuid = cadastrar(
      balcao,
      {},
      { ticketCode: 'V08Z-24-YPFJ', badgeName: 'Beatriz Nunes' }
    )
    const worker = novoWorker(balcao, 'Balcão 1')
    try {
      await worker.drain()
    } finally {
      worker.stop()
    }

    const naCentral = participantsRepo.findByUuid(central.db, uuid)
    expect(naCentral?.ticketCode).toBe('V08Z-24-YPFJ')
    expect(naCentral?.badgeName).toBe('Beatriz Nunes')
    expect(participantsRepo.findByTicket(central.db, 'V08Z24YPFJ')?.uuid).toBe(uuid)
  })
})

describe('idempotência', () => {
  it('confirma o reenvio sem recolocar um cadastro removido nos totais da Central', async () => {
    const uuid = cadastrar(balcao)
    const worker = novoWorker(balcao, 'Balcão 1')
    try {
      await worker.drain()
      const cadastro = participantsRepo.findByUuid(central.db, uuid)
      if (!cadastro) throw new Error('Cadastro ausente na Central')
      const at = toLocalIso(new Date())
      participantsRepo.softDelete(central.db, cadastro.id, at)
      syncOutbox.enqueueAllActive(balcao.db, at)
      expect(await worker.drain()).toMatchObject({ state: 'conectado', pending: 0 })
      expect(participantsRepo.findByUuid(central.db, uuid)).toBeNull()
      expect(participantsRepo.countActive(central.db)).toBe(0)
      expect(countersRepo.list(central.db)).toMatchObject([{ name: 'Balcão 1', received: 0 }])
      expect(participantsRepo.findByUuid(balcao.db, uuid)).not.toBeNull()
    } finally {
      worker.stop()
    }
  })

  it('drenar duas vezes não duplica na Central', async () => {
    cadastrar(balcao)
    cadastrar(balcao)

    const worker = novoWorker(balcao, 'Balcão 1')
    try {
      await worker.drain()
      // Reenfileira tudo de propósito, como se a Central tivesse mudado.
      syncOutbox.enqueueAllActive(balcao.db, toLocalIso(new Date()))
      await worker.drain()
    } finally {
      worker.stop()
    }

    expect(participantsRepo.countActive(central.db)).toBe(2)
  })

  it('publica na planilha consolidada e corrige a mesma linha após reenvios', async () => {
    const uuid = cadastrar(balcao, { firstName: 'Mara', phone: '011998877665' })
    const participant = participantsRepo.findByUuid(balcao.db, uuid)!
    const worker = novoWorker(balcao, 'Balcão 1')
    const excel = new ExcelSyncWorker({
      db: central.db,
      excelPath: () => central.excelFile,
      backupDir: () => central.backupDir,
      logger: silentLogger
    })
    try {
      for (let i = 0; i < 4; i++) {
        syncOutbox.enqueueAllActive(balcao.db, toLocalIso(new Date()))
        await worker.drain()
        await excel.drain()
      }
      expect((await readSheet(central.excelFile)).rows).toMatchObject([
        { uuid, row: 2, firstName: 'Mara', phone: '011998877665' }
      ])

      updateParticipant(balcao.db, participant.id, { ...participant, firstName: 'Maria' }, new Date(), true)
      await worker.drain()
      const report = await excel.drain()
      expect(report).toMatchObject({ appended: 0, updated: 1, pending: 0, error: null })
      expect((await readSheet(central.excelFile)).rows).toMatchObject([
        { uuid, row: 2, firstName: 'Maria', phone: '011998877665' }
      ])
    } finally {
      worker.stop()
      excel.stop()
    }
    expect(participantsRepo.countActive(central.db)).toBe(1)
  })
})

/**
 * A Central do evento também atende pela aba Cadastro. O que ela credencia é
 * dela: fica como origem própria, entra na planilha consolidada e continua lá
 * quando os balcões reenviam, somem do painel ou mudam de nome.
 */
describe('Central que também atende', () => {
  /** Cadastro feito na própria Central: sem fila de replicação. */
  function cadastrarNaCentral(overrides = {}): string {
    const result = register(central.db, input(overrides), { requestToken: token() }, new Date(), false)
    if (result.kind !== 'created') throw new Error(`esperado created, veio ${result.kind}`)
    return result.participant.uuid
  }

  async function receberDoBalcao(nome = 'Balcão 1'): Promise<void> {
    const worker = novoWorker(balcao, nome)
    try {
      await worker.drain()
    } finally {
      worker.stop()
    }
  }

  it('separa o que foi cadastrado aqui do que vem dos balcões', async () => {
    const daCentral = cadastrarNaCentral({ firstName: 'Clara' })
    cadastrar(balcao, { firstName: 'Bento' })
    await receberDoBalcao()

    expect(participantsRepo.countActive(central.db)).toBe(2)
    expect(participantsRepo.countFromHere(central.db)).toBe(1)

    // O filtro do painel: `null` é esta máquina, o nome é o balcão.
    const aqui = participantsRepo.recent(central.db, 10, null)
    expect(aqui).toHaveLength(1)
    expect(aqui[0]?.uuid).toBe(daCentral)
    expect(aqui[0]?.origin).toBeNull()
    expect(participantsRepo.recent(central.db, 10, 'Balcão 1')).toHaveLength(1)

    // O cartão do balcão conta só o que ele enviou.
    expect(countersRepo.list(central.db)[0]).toMatchObject({ name: 'Balcão 1', received: 1 })
  })

  it('o cadastro feito aqui não entra na fila de envio', () => {
    cadastrarNaCentral()
    expect(syncOutbox.countPending(central.db)).toBe(0)
  })

  it('o atendimento da Central entra na planilha consolidada', async () => {
    const daCentral = cadastrarNaCentral({ firstName: 'Clara' })
    const doBalcao = cadastrar(balcao, { firstName: 'Bento' })
    await receberDoBalcao()

    const excel = new ExcelSyncWorker({
      db: central.db,
      excelPath: () => central.excelFile,
      backupDir: () => central.backupDir,
      logger: silentLogger
    })
    try {
      await excel.drain()
    } finally {
      excel.stop()
    }

    const planilha = await readSheet(central.excelFile)
    expect(planilha.rows.map((linha) => linha.uuid).sort()).toEqual([daCentral, doBalcao].sort())
  })

  it('os cadastros da Central sobrevivem a reenvios e à remoção do balcão', async () => {
    const daCentral = cadastrarNaCentral({ firstName: 'Clara' })
    cadastrar(balcao)
    await receberDoBalcao()

    // Reenvio do lote inteiro: a ingestão é idempotente e não toca em quem foi
    // cadastrado aqui.
    syncOutbox.enqueueAllActive(balcao.db, toLocalIso(new Date()))
    await receberDoBalcao()
    expect(participantsRepo.countFromHere(central.db)).toBe(1)

    // Tirar o balcão do painel também não leva ninguém embora.
    expect(countersRepo.forget(central.db, 'Balcão 1')).toBe(true)
    expect(participantsRepo.countFromHere(central.db)).toBe(1)
    expect(participantsRepo.findByUuid(central.db, daCentral)).not.toBeNull()
    expect(participantsRepo.countActive(central.db)).toBe(2)
  })

  it('um balcão com o mesmo nome da Central não absorve o que foi cadastrado aqui', async () => {
    const daCentral = cadastrarNaCentral({ firstName: 'Clara' })
    cadastrar(balcao, { firstName: 'Bento' })
    await receberDoBalcao('Central de Teste')

    expect(participantsRepo.countFromHere(central.db)).toBe(1)
    expect(participantsRepo.recent(central.db, 10, null)[0]?.uuid).toBe(daCentral)
    expect(participantsRepo.recent(central.db, 10, 'Central de Teste')).toHaveLength(1)
  })
})

describe('Central fora do ar', () => {
  it('o cadastro é salvo e a pendência fica para depois', async () => {
    await servidor.stop()

    const uuid = cadastrar(balcao, { firstName: 'Bruno' })
    const worker = novoWorker(balcao, 'Balcão 1')
    try {
      const status = await worker.drain()

      // O que importa: o cadastro está salvo no balcão.
      expect(participantsRepo.findByUuid(balcao.db, uuid)).not.toBeNull()
      expect(status.state).toBe('erro')
      expect(status.pending).toBe(1)
      expect(status.lastError).toBeTruthy()
      expect(syncOutbox.maxAttempts(balcao.db)).toBeGreaterThan(0)
    } finally {
      worker.stop()
    }
  })

  it('ao voltar, a fila drena e nada duplica', async () => {
    await servidor.stop()

    cadastrar(balcao)
    cadastrar(balcao)
    cadastrar(balcao)

    const offline = novoWorker(balcao, 'Balcão 1')
    try {
      await offline.drain()
      expect(syncOutbox.countPending(balcao.db)).toBe(3)
    } finally {
      offline.stop()
    }

    const estado = await servidor.start()
    porta = estado.port

    const online = novoWorker(balcao, 'Balcão 1')
    try {
      const status = await online.drain()
      expect(status.pending).toBe(0)
    } finally {
      online.stop()
    }

    expect(participantsRepo.countActive(central.db)).toBe(3)
  })
})

describe('pareamento', () => {
  it('código errado é recusado e a pendência permanece', async () => {
    cadastrar(balcao)
    const worker = novoWorker(balcao, 'Balcão 1', 'ERRADO')
    try {
      const status = await worker.drain()
      expect(status.state).toBe('erro')
      expect(status.lastError).toContain('pareamento')
      expect(status.pending).toBe(1)
    } finally {
      worker.stop()
    }
    expect(participantsRepo.countActive(central.db)).toBe(0)
  })

  it('testar conexão informa quando o código não confere', async () => {
    const worker = novoWorker(balcao, 'Balcão 1', 'ERRADO')
    try {
      const resultado = await worker.testConnection()
      expect(resultado.ok).toBe(false)
      expect(resultado.message).toContain('pareamento')
    } finally {
      worker.stop()
    }
  })

  it('testar conexão confirma quando tudo está certo', async () => {
    const worker = novoWorker(balcao, 'Balcão 1')
    try {
      const resultado = await worker.testConnection()
      expect(resultado.ok).toBe(true)
      expect(resultado.message).toContain('Central de Teste')
    } finally {
      worker.stop()
    }
  })

  it('Central sem código aceita qualquer balcão', async () => {
    codigoDoServidor = ''
    cadastrar(balcao)
    const worker = novoWorker(balcao, 'Balcão 1', '')
    try {
      await worker.drain()
    } finally {
      worker.stop()
    }
    expect(participantsRepo.countActive(central.db)).toBe(1)
  })
})

describe('dois balcões', () => {
  it('cadastros de balcões diferentes convivem na Central', async () => {
    const outro = makeEnv()
    try {
      cadastrar(balcao, { firstName: 'Ana' })
      cadastrar(outro, { firstName: 'Bruno' })

      const w1 = novoWorker(balcao, 'Balcão 1')
      const w2 = novoWorker(outro, 'Balcão 2')
      try {
        await w1.drain()
        await w2.drain()
      } finally {
        w1.stop()
        w2.stop()
      }

      expect(participantsRepo.countActive(central.db)).toBe(2)
      const origens = participantsRepo
        .listAll(central.db)
        .map((p) => p.origin)
        .sort()
      expect(origens).toEqual(['Balcão 1', 'Balcão 2'])
    } finally {
      outro.cleanup()
    }
  })

  it('o mesmo e-mail nos dois balcões é aceito e sinalizado', async () => {
    const outro = makeEnv()
    try {
      const email = 'mesma.pessoa@exemplo.com.br'
      cadastrar(balcao, { email, firstName: 'Ana' })
      cadastrar(outro, { email, firstName: 'Ana' })

      const w1 = novoWorker(balcao, 'Balcão 1')
      const w2 = novoWorker(outro, 'Balcão 2')
      try {
        await w1.drain()
        await w2.drain()
      } finally {
        w1.stop()
        w2.stop()
      }

      // Nenhum é recusado: a etiqueta já saiu nos dois balcões. A Central
      // apenas marca para o organizador reconciliar.
      expect(participantsRepo.countActive(central.db)).toBe(2)
      expect(participantsRepo.crossCounterDuplicates(central.db)).toContain(email)
    } finally {
      outro.cleanup()
    }
  })
})

describe('protocolo', () => {
  it('recusa lote de versão incompatível sem derrubar o servidor', async () => {
    const resposta = await fetch(`http://127.0.0.1:${porta}/api/participants`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-credenciamento-codigo': CODIGO
      },
      body: JSON.stringify({ protocol: 999, counterName: 'X', records: [] })
    })
    expect(resposta.status).toBe(409)

    // O servidor continua atendendo normalmente depois disso.
    const ping = await fetch(`http://127.0.0.1:${porta}/api/ping`)
    expect(ping.status).toBe(200)
  })

  it('recusa um registro sem nome e aceita um cadastro antigo no mesmo lote', async () => {
    const valido = cadastrar(balcao, { firstName: 'Ana' })
    const participante = participantsRepo.findByUuid(balcao.db, valido)

    const resposta = await fetch(`http://127.0.0.1:${porta}/api/participants`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-credenciamento-codigo': CODIGO,
        'x-credenciamento-balcao': 'Balcão 1'
      },
      body: JSON.stringify({
        protocol: 1,
        counterName: 'Balcão 1',
        records: [
          { uuid: 'sem-nome', requestToken: 't1', createdAt: toLocalIso(new Date()) },
          {
            uuid: participante!.uuid,
            requestToken: participante!.uuid,
            firstName: participante!.firstName,
            lastName: participante!.lastName,
            email: '',
            phone: '',
            company: '',
            jobTitle: '',
            createdAt: participante!.createdAt,
            createdDay: participante!.createdAt.slice(0, 10),
            updatedAt: null
          }
        ]
      })
    })

    expect(resposta.status).toBe(200)
    const corpo = (await resposta.json()) as {
      accepted: string[]
      rejected: Array<{ uuid: string }>
    }
    expect(corpo.accepted).toEqual([participante!.uuid])
    expect(corpo.rejected.map((r) => r.uuid)).toEqual(['sem-nome'])
    expect(participantsRepo.countActive(central.db)).toBe(1)
  })

  it('o ping identifica o aplicativo e o evento', async () => {
    const resposta = await fetch(`http://127.0.0.1:${porta}/api/ping`)
    const corpo = (await resposta.json()) as { app: string; eventName: string; paired: boolean }
    expect(corpo.app).toBe('credenciamento-empreenda')
    expect(corpo.eventName).toBe('Evento de Teste')
    expect(corpo.paired).toBe(false)
  })

  it('endpoint desconhecido devolve 404', async () => {
    const resposta = await fetch(`http://127.0.0.1:${porta}/api/outra-coisa`)
    expect(resposta.status).toBe(404)
  })
})

/**
 * O endereço que a Central mostra é ditado por telefone para quem está no
 * balcão. Um notebook de evento tem meia dúzia de IPv4 e só um funciona:
 * mostrar os outros faz o operador perder o dia tentando conectar.
 */
describe('endereço que a Central mostra', () => {
  const PORTA = 45777

  it('deixa só o que um balcão consegue alcançar', () => {
    const interfaces = {
      'Wi-Fi': [{ address: '192.168.148.114', family: 'IPv4', internal: false }],
      Ethernet: [{ address: '10.0.0.5', family: 'IPv4', internal: false }],
      'vEthernet (WSL (Hyper-V firewall))': [
        { address: '172.22.128.1', family: 'IPv4', internal: false }
      ],
      'McAfee VPN': [{ address: '169.254.124.200', family: 'IPv4', internal: false }],
      'Conexão de Rede Bluetooth': [
        { address: '169.254.231.11', family: 'IPv4', internal: false }
      ],
      // Placa ligada mas sem rede: o Windows inventa um 169.254.
      'Conexão Local* 2': [{ address: '169.254.143.62', family: 'IPv4', internal: false }],
      'Loopback Pseudo-Interface 1': [
        { address: '127.0.0.1', family: 'IPv4', internal: true }
      ],
      'Wi-Fi (IPv6)': [{ address: 'fe80::1', family: 'IPv6', internal: false }]
    }

    expect(enderecosParaBalcao(interfaces, PORTA)).toEqual([
      '192.168.148.114:45777',
      '10.0.0.5:45777'
    ])
  })

  it('sem rede nenhuma, não inventa endereço', () => {
    const interfaces = {
      'Conexão Local* 1': [{ address: '169.254.215.148', family: 'IPv4', internal: false }],
      'vEthernet (WSL)': [{ address: '172.22.128.1', family: 'IPv4', internal: false }]
    }

    expect(enderecosParaBalcao(interfaces, PORTA)).toEqual([])
  })
})

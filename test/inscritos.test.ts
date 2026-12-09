/**
 * Lista de inscritos: importar na Central, distribuir para os balcões, buscar.
 *
 * Duas propriedades sustentam estes testes:
 *
 * 1. **Nada é gravado sem ser reconhecido.** Um cabeçalho que não casa recusa
 *    a importação inteira; meia lista importada em silêncio apareceria no
 *    balcão, no meio da fila.
 * 2. **A lista é aditiva.** Central sem lista, rede fora, planilha removida —
 *    nada disso pode impedir um cadastro nem derrubar o balcão.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'

import * as inviteesRepo from '../src/main/db/repositories/invitees'
import { InviteeImportError, previewInvitees, readInvitees } from '../src/main/invitees/importer'
import { CentralServer } from '../src/main/network/server'
import { SyncWorker } from '../src/main/network/syncWorker'
import { silentLogger } from '../src/main/util/logger'
import { makeEnv, type TestEnv } from './helpers'

const CODIGO = 'ABC234'

let pasta = ''

beforeEach(() => {
  pasta = mkdtempSync(join(tmpdir(), 'cred-inscritos-'))
})

afterEach(() => {
  rmSync(pasta, { recursive: true, force: true })
})

/** Escreve um CSV de inscritos e devolve o caminho. */
function csv(nome: string, linhas: string[]): string {
  const file = join(pasta, nome)
  writeFileSync(file, linhas.join('\r\n'), 'utf8')
  return file
}

async function xlsx(nome: string, linhas: Array<Array<string | number>>): Promise<string> {
  const file = join(pasta, nome)
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Inscritos')
  for (const linha of linhas) ws.addRow(linha)
  await wb.xlsx.writeFile(file)
  return file
}

describe('leitura da planilha de inscritos', () => {
  it('reconhece as variações comuns de cabeçalho', async () => {
    const file = csv('variacoes.csv', [
      'Primeiro nome;Sobrenome;E-mail;Celular;Organização;Função',
      'Ana;Lima;ANA@Acme.com.BR;(11) 98877-6655;Acme;Gerente'
    ])

    const previa = await previewInvitees(file)

    expect(previa.matched).toEqual({
      firstName: 'Primeiro nome',
      lastName: 'Sobrenome',
      email: 'E-mail',
      phone: 'Celular',
      company: 'Organização',
      jobTitle: 'Função'
    })
    expect(previa.validRows).toBe(1)
    // Mesma normalização dos cadastros: e-mail em minúsculas, telefone em dígitos.
    expect(previa.sample[0]).toMatchObject({
      firstName: 'Ana',
      lastName: 'Lima',
      email: 'ana@acme.com.br',
      phone: '11988776655'
    })
  })

  it('não deixa "Nome" roubar a coluna de "Nome da empresa"', async () => {
    const file = csv('colisao.csv', [
      'Nome da empresa;Nome;Sobrenome',
      'Acme;Ana;Lima'
    ])

    const previa = await previewInvitees(file)

    expect(previa.matched.firstName).toBe('Nome')
    expect(previa.ignoredColumns).toContain('Nome da empresa')
    expect(previa.sample[0]?.firstName).toBe('Ana')
  })

  it('lê .xlsx e detecta o separador do CSV em pt-BR', async () => {
    const planilha = await xlsx('inscritos.xlsx', [
      ['Nome', 'Sobrenome', 'E-mail'],
      ['José', 'Álvares', 'jose@acme.com.br']
    ])
    expect((await previewInvitees(planilha)).sample[0]?.firstName).toBe('José')

    const virgula = csv('virgula.csv', ['Nome,Sobrenome', 'Ana,Lima'])
    expect((await previewInvitees(virgula)).sample[0]?.lastName).toBe('Lima')
  })

  it('recusa cabeçalho irreconhecível sem gravar nada', async () => {
    const env = makeEnv()
    try {
      const file = csv('ruim.csv', ['Coluna A;Coluna B', 'Ana;Lima'])

      await expect(previewInvitees(file)).rejects.toThrow(InviteeImportError)
      // A mensagem precisa dizer o que a planilha tem, senão o organizador
      // fica adivinhando qual coluna renomear.
      await expect(previewInvitees(file)).rejects.toThrow(/Coluna A, Coluna B/)

      expect(inviteesRepo.count(env.db)).toBe(0)
      expect(inviteesRepo.current(env.db)).toBeNull()
    } finally {
      env.cleanup()
    }
  })

  it('recusa formato que não sabe ler', async () => {
    const file = join(pasta, 'lista.docx')
    writeFileSync(file, 'qualquer coisa', 'utf8')
    await expect(previewInvitees(file)).rejects.toThrow(/\.xlsx ou \.csv/)
  })

  it('ignora linhas sem nome em vez de derrubar a importação', async () => {
    const file = csv('vazias.csv', [
      'Nome;Sobrenome;Empresa',
      'Ana;Lima;Acme',
      ';;Beta',
      'Bruno;Souza;Gama'
    ])

    const previa = await previewInvitees(file)
    expect(previa.totalRows).toBe(3)
    expect(previa.validRows).toBe(2)
    expect(previa.skipped).toHaveLength(1)
    // Linha 3 da planilha: cabeçalho + duas linhas lidas antes dela.
    expect(previa.skipped[0]?.row).toBe(3)
  })

  it('preserva o telefone com zero à esquerda como texto', async () => {
    const file = csv('telefone.csv', [
      'Nome;Sobrenome;Telefone',
      'Ana;Lima;011998877665',
      'Bruno;Souza;+55 11 98877-6655'
    ])

    const pessoas = await readInvitees(file)
    expect(pessoas[0]?.phone).toBe('011998877665')
    expect(pessoas[1]?.phone).toBe('+5511988776655')
  })
})

describe('busca local dos inscritos', () => {
  let env: TestEnv

  beforeEach(() => {
    env = makeEnv()
    inviteesRepo.replaceAll(
      env.db,
      [
        { firstName: 'José', lastName: 'Álvares', email: 'jose@acme.com.br', phone: '', company: 'Acme', jobTitle: '' },
        { firstName: 'Ana', lastName: 'Lima', email: 'ana@acme.com.br', phone: '', company: 'Acme', jobTitle: '' },
        { firstName: 'Ana', lastName: 'Lins', email: 'ana@beta.com.br', phone: '', company: 'Beta', jobTitle: '' }
      ],
      { version: 'v1', source: 'inscritos.csv', importedAt: '2026-12-01T09:00:00-03:00' }
    )
  })

  afterEach(() => env.cleanup())

  it('acha sem acento e pelo sobrenome', () => {
    expect(inviteesRepo.search(env.db, 'jose').map((i) => i.lastName)).toEqual(['Álvares'])
    expect(inviteesRepo.search(env.db, 'alvares').map((i) => i.firstName)).toEqual(['José'])
    expect(inviteesRepo.search(env.db, 'lins').map((i) => i.firstName)).toEqual(['Ana'])
  })

  it('combina as palavras em qualquer ordem', () => {
    expect(inviteesRepo.search(env.db, 'ana lima')).toHaveLength(1)
    expect(inviteesRepo.search(env.db, 'lima ana')).toHaveLength(1)
    expect(inviteesRepo.search(env.db, 'ana beta').map((i) => i.lastName)).toEqual(['Lins'])
    expect(inviteesRepo.search(env.db, 'ana')).toHaveLength(2)
  })

  it('termo vazio não devolve a lista inteira', () => {
    expect(inviteesRepo.search(env.db, '   ')).toEqual([])
  })

  it('trocar a lista substitui tudo, sem sobrar ninguém', () => {
    inviteesRepo.replaceAll(
      env.db,
      [{ firstName: 'Carla', lastName: 'Dias', email: '', phone: '', company: '', jobTitle: '' }],
      { version: 'v2', source: 'nova.csv', importedAt: '2026-12-01T10:00:00-03:00' }
    )
    expect(inviteesRepo.count(env.db)).toBe(1)
    expect(inviteesRepo.search(env.db, 'ana')).toEqual([])
    expect(inviteesRepo.current(env.db)?.version).toBe('v2')
  })
})

describe('a lista chega ao balcão sozinha', () => {
  let central: TestEnv
  let balcao: TestEnv
  let servidor: CentralServer
  let porta = 0

  function novoWorker(): SyncWorker {
    return new SyncWorker({
      db: balcao.db,
      logger: silentLogger,
      serverAddress: () => `127.0.0.1:${porta}`,
      defaultPort: () => porta,
      pairingCode: () => CODIGO,
      counterName: () => 'Balcão 1'
    })
  }

  function carregarNaCentral(version: string, pessoas = 2): void {
    const lista = [
      { firstName: 'Ana', lastName: 'Lima', email: 'ana@acme.com.br', phone: '011998877665', company: 'Acme', jobTitle: 'Gerente' },
      { firstName: 'José', lastName: 'Álvares', email: 'jose@acme.com.br', phone: '', company: 'Beta', jobTitle: 'Diretor' }
    ].slice(0, pessoas)
    inviteesRepo.replaceAll(central.db, lista, {
      version,
      source: 'inscritos.csv',
      importedAt: '2026-12-01T09:00:00-03:00'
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
    expect(estado.running).toBe(true)
  })

  afterEach(async () => {
    await servidor.stop()
    balcao.cleanup()
    central.cleanup()
  })

  it('baixa no primeiro batimento e passa a sugerir', async () => {
    carregarNaCentral('v1')
    const worker = novoWorker()
    try {
      await worker.beat()
    } finally {
      worker.stop()
    }

    expect(inviteesRepo.current(balcao.db)?.version).toBe('v1')
    expect(inviteesRepo.count(balcao.db)).toBe(2)
    // O telefone atravessa a rede como texto, com o zero à esquerda.
    expect(inviteesRepo.search(balcao.db, 'ana')[0]?.phone).toBe('011998877665')
    expect(inviteesRepo.search(balcao.db, 'jose')[0]?.lastName).toBe('Álvares')
  })

  it('não rebaixa quando a versão é a mesma', async () => {
    carregarNaCentral('v1')
    const worker = novoWorker()
    try {
      await worker.beat()
      expect(inviteesRepo.count(balcao.db)).toBe(2)

      // Esvazia só as pessoas, mantendo a versão: se o balcão rebaixasse,
      // elas voltariam. É a prova de que o batimento não repete o download.
      balcao.db.prepare('DELETE FROM invitees').run()
      await worker.beat()
      expect(inviteesRepo.count(balcao.db)).toBe(0)

      // Versão nova na Central: aí sim baixa de novo.
      carregarNaCentral('v2')
      await worker.beat()
      expect(inviteesRepo.count(balcao.db)).toBe(2)
      expect(inviteesRepo.current(balcao.db)?.version).toBe('v2')
    } finally {
      worker.stop()
    }
  })

  it('Central sem lista não quebra o balcão, apenas não sugere', async () => {
    const worker = novoWorker()
    try {
      await worker.beat()
    } finally {
      worker.stop()
    }

    expect(inviteesRepo.current(balcao.db)).toBeNull()
    expect(inviteesRepo.search(balcao.db, 'ana')).toEqual([])
  })

  it('remover a lista na Central limpa a do balcão', async () => {
    carregarNaCentral('v1')
    const worker = novoWorker()
    try {
      await worker.beat()
      expect(inviteesRepo.count(balcao.db)).toBe(2)

      inviteesRepo.clear(central.db)
      await worker.beat()
      expect(inviteesRepo.current(balcao.db)).toBeNull()
      expect(inviteesRepo.count(balcao.db)).toBe(0)
    } finally {
      worker.stop()
    }
  })

  it('código de pareamento errado não traz lista nenhuma', async () => {
    carregarNaCentral('v1')
    const worker = new SyncWorker({
      db: balcao.db,
      logger: silentLogger,
      serverAddress: () => `127.0.0.1:${porta}`,
      defaultPort: () => porta,
      pairingCode: () => 'ZZZZZZ',
      counterName: () => 'Balcão 1'
    })
    try {
      await worker.beat()
    } finally {
      worker.stop()
    }

    expect(inviteesRepo.current(balcao.db)).toBeNull()
  })
})

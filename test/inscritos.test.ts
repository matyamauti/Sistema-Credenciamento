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

import { normalizarIngresso } from '@shared/ingresso'
import type { InviteeInput } from '@shared/invitees'

import * as inviteesRepo from '../src/main/db/repositories/invitees'
import {
  aplicarEmpresaPadrao,
  InviteeImportError,
  previewInvitees,
  readInvitees
} from '../src/main/invitees/importer'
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
    await expect(previewInvitees(file)).rejects.toThrow(/\.xlsx, \.csv ou \.pdf/)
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

  it('acha o cabeçalho depois do título do evento na planilha', async () => {
    // Exportação de sistema de inscrição: nome do evento, data, local e uma
    // linha em branco antes da tabela de verdade.
    const planilha = await xlsx('exportada.xlsx', [
      ['Empreenda Sim - Etapa Campinas'],
      ['Data:', 'Local:'],
      ['10/12/2026 08h30', 'Hotel Monreale'],
      [],
      ['Ordem de inscrição', 'Nº ingresso', 'Nome', 'Sobrenome', 'Email', 'Empresa'],
      ['1', 'V08Z-24', 'Beatriz', 'dos Santos Nunes', 'bia@acme.com.br', 'Acme'],
      ['2', 'V08U-JG', 'Luciane', 'Nakamura', 'lu@beta.com.br', 'Beta'],
      ['Exportado em 09/12/2026 às 22h16*']
    ])

    const previa = await previewInvitees(planilha)

    expect(previa.matched.firstName).toBe('Nome')
    expect(previa.matched.lastName).toBe('Sobrenome')
    expect(previa.validRows).toBe(2)
    expect(previa.sample[0]?.firstName).toBe('Beatriz')
    // O rodapé cai fora, e o aviso aponta a linha que ele ocupa na planilha.
    expect(previa.skipped).toHaveLength(1)
    expect(previa.skipped[0]?.row).toBe(8)
  })

  it('acha o cabeçalho depois de linhas de título no CSV', async () => {
    const file = csv('exportado.csv', [
      'Lista de participantes',
      '',
      'Nome;Sobrenome;E-mail',
      'Ana;Lima;ana@acme.com.br'
    ])

    const previa = await previewInvitees(file)
    expect(previa.matched.firstName).toBe('Nome')
    expect(previa.validRows).toBe(1)
    expect(previa.sample[0]?.email).toBe('ana@acme.com.br')
  })

  it('entre duas colunas de mesmo título, fica com a que tem dados', async () => {
    // O "Telefone" do ingresso vem vazio; o do formulário vem preenchido.
    const file = csv('telefone-repetido.csv', [
      'Nome;Sobrenome;Telefone;Telefone',
      'Ana;Lima;;(11) 98877-6655',
      'Bruno;Souza;;(19) 98830-1006'
    ])

    const pessoas = await readInvitees(file)
    expect(pessoas[0]?.phone).toBe('11988776655')
    expect(pessoas[1]?.phone).toBe('19988301006')
  })

  it('ainda recusa o arquivo quando nenhuma linha é cabeçalho', async () => {
    const file = csv('sem-cabecalho.csv', [
      'Relação de presentes',
      'Coluna A;Coluna B',
      'Ana;Lima'
    ])

    // A mensagem mostra a primeira linha do arquivo, que é o que o organizador
    // vê ao abrir a planilha.
    await expect(previewInvitees(file)).rejects.toThrow(/Relação de presentes/)
  })

  it('separa o nome inteiro quando não há coluna de sobrenome', async () => {
    const file = csv('nome-inteiro.csv', [
      'Nome;E-mail',
      'Ana Lima;ana@acme.com.br',
      'Gilmar Junior Oliveira Biazon;gilmar@acme.com.br',
      'Madonna;madonna@acme.com.br'
    ])

    const previa = await previewInvitees(file)
    expect(previa.fullNameColumn).toBe('Nome')

    const pessoas = await readInvitees(file)
    expect(pessoas[0]).toMatchObject({ firstName: 'Ana', lastName: 'Lima' })
    // O resto inteiro vai para o sobrenome, não só a segunda palavra: é assim
    // que a busca por "Biazon" encontra a pessoa no balcão.
    expect(pessoas[1]).toMatchObject({
      firstName: 'Gilmar',
      lastName: 'Junior Oliveira Biazon'
    })
    // Nome de uma palavra só não inventa sobrenome.
    expect(pessoas[2]).toMatchObject({ firstName: 'Madonna', lastName: '' })
  })

  it('com coluna de sobrenome, não mexe no nome', async () => {
    const file = csv('duas-colunas.csv', [
      'Nome;Sobrenome',
      'Ana Carolina;Lima Souza'
    ])

    const previa = await previewInvitees(file)
    expect(previa.fullNameColumn).toBeUndefined()
    expect(previa.sample[0]).toMatchObject({
      firstName: 'Ana Carolina',
      lastName: 'Lima Souza'
    })
  })

  it('empresa de todos preenche só quem veio sem empresa', () => {
    const lidas: InviteeInput[] = [
      { firstName: 'Ana', lastName: 'Lima', email: '', phone: '', company: '', jobTitle: '', ticketCode: '', badgeName: '' },
      { firstName: 'Bruno', lastName: 'Souza', email: '', phone: '', company: 'Acme', jobTitle: '', ticketCode: '', badgeName: '' }
    ]

    const comEmpresa = aplicarEmpresaPadrao(lidas, '  Sicredi  ')
    expect(comEmpresa[0]?.company).toBe('Sicredi')
    // O que o arquivo trouxe tem precedência sobre o palpite de quem importa.
    expect(comEmpresa[1]?.company).toBe('Acme')

    // Em branco, nada muda — nem uma cópia nova da lista.
    expect(aplicarEmpresaPadrao(lidas, '   ')).toBe(lidas)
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

/**
 * O formato real exportado do Sympla, que é o que chega no evento: linhas de
 * título antes da tabela, "Telefone" em duas colunas (uma vazia, do ingresso,
 * outra preenchida, do formulário), o número do ingresso na segunda coluna e
 * o nome escolhido para o crachá lá no fim.
 */
describe('planilha exportada do sistema de inscrição', () => {
  it('lê o ingresso e o nome do crachá junto com o resto', async () => {
    const file = await xlsx('sympla.xlsx', [
      ['Empreenda Sim - Etapa Campinas'],
      ['Data:', 'Local:'],
      ['10/12/2026 08h30', 'Hotel Monreale'],
      [],
      [
        'Ordem de inscrição',
        'Nº ingresso',
        'Nome',
        'Sobrenome',
        'Tipo de ingresso',
        'Email',
        'Telefone',
        'Telefone',
        'Nome para Crachá',
        'Empresa'
      ],
      [
        1,
        'V08Z-24-YPFJ',
        'Beatriz',
        'dos Santos Nunes',
        'Ingresso',
        'beatriz@exemplo.com.br',
        '',
        '(13) 99772-8765',
        'Beatriz Nunes',
        'wordcom'
      ]
    ])

    const previa = await previewInvitees(file)
    expect(previa.matched.ticketCode).toBe('Nº ingresso')
    expect(previa.matched.badgeName).toBe('Nome para Crachá')
    // A coluna "Nome" não pode ter sido roubada por "Nome para Crachá".
    expect(previa.matched.firstName).toBe('Nome')
    expect(previa.validRows).toBe(1)

    const [pessoa] = await readInvitees(file)
    expect(pessoa).toMatchObject({
      ticketCode: 'V08Z-24-YPFJ',
      badgeName: 'Beatriz Nunes',
      firstName: 'Beatriz',
      lastName: 'dos Santos Nunes',
      // Entre as duas colunas "Telefone", vence a que tem dados.
      phone: '13997728765',
      company: 'wordcom'
    })
  })

  it('lista sem ingresso continua entrando, com o campo vazio', async () => {
    const file = csv('sem-ingresso.csv', [
      'Nome;Sobrenome;E-mail',
      'Ana;Lima;ana@acme.com.br'
    ])

    const [pessoa] = await readInvitees(file)
    expect(pessoa?.ticketCode).toBe('')
    expect(pessoa?.badgeName).toBe('')
  })
})

describe('busca local dos inscritos', () => {
  let env: TestEnv

  beforeEach(() => {
    env = makeEnv()
    inviteesRepo.replaceAll(
      env.db,
      [
        { firstName: 'José', lastName: 'Álvares', email: 'jose@acme.com.br', phone: '', company: 'Acme', jobTitle: '', ticketCode: '', badgeName: '' },
        { firstName: 'Ana', lastName: 'Lima', email: 'ana@acme.com.br', phone: '', company: 'Acme', jobTitle: '', ticketCode: '', badgeName: '' },
        { firstName: 'Ana', lastName: 'Lins', email: 'ana@beta.com.br', phone: '', company: 'Beta', jobTitle: '', ticketCode: '', badgeName: '' }
      ],
      { version: 'v1', source: 'inscritos.csv', importedAt: '2026-12-01T09:00:00-03:00' }
    )
  })

  afterEach(() => env.cleanup())

  it('acha pelo número do ingresso, com ou sem hífen', () => {
    inviteesRepo.replaceAll(
      env.db,
      [
        {
          firstName: 'Beatriz',
          lastName: 'Nunes',
          email: 'beatriz@exemplo.com.br',
          phone: '',
          company: 'wordcom',
          jobTitle: '',
          ticketCode: 'V08Z-24-YPFJ',
          badgeName: 'Beatriz Nunes'
        }
      ],
      { version: 'v2', source: 'sympla.xlsx', importedAt: '2026-12-01T09:00:00-03:00' }
    )

    expect(inviteesRepo.findByTicket(env.db, normalizarIngresso('V08Z-24-YPFJ'))?.badgeName).toBe(
      'Beatriz Nunes'
    )
    expect(inviteesRepo.findByTicket(env.db, normalizarIngresso('v08z24ypfj'))?.firstName).toBe(
      'Beatriz'
    )
    expect(inviteesRepo.findByTicket(env.db, normalizarIngresso('XXXX-XX-XXXX'))).toBeNull()
    // Código vazio nunca casa com ninguém.
    expect(inviteesRepo.findByTicket(env.db, '')).toBeNull()
  })

  it('sabe quando a lista inteira veio sem número de ingresso', async () => {
    // É o estado de uma lista importada por uma versão do aplicativo anterior
    // à coluna de ingresso: a busca por código não vai achar ninguém, e a tela
    // precisa dizer "reimporte a lista" em vez de "confira o código".
    const semIngresso = csv('sem-ingresso-2.csv', [
      'Nome;Sobrenome;E-mail',
      'Ana;Lima;ana@acme.com.br'
    ])
    inviteesRepo.replaceAll(env.db, await readInvitees(semIngresso), {
      version: 'v2',
      source: 'antiga.csv',
      importedAt: '2026-12-01T09:00:00-03:00'
    })

    expect(inviteesRepo.count(env.db)).toBe(1)
    expect(inviteesRepo.countComIngresso(env.db)).toBe(0)

    inviteesRepo.appendAll(
      env.db,
      [
        {
          firstName: 'Beatriz',
          lastName: 'Nunes',
          email: 'beatriz@exemplo.com.br',
          phone: '',
          company: '',
          jobTitle: '',
          ticketCode: 'V08Z-24-YPFJ',
          badgeName: ''
        }
      ],
      { version: 'v3', source: 'sympla.xlsx', importedAt: '2026-12-01T10:00:00-03:00' }
    )
    expect(inviteesRepo.countComIngresso(env.db)).toBe(1)
  })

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
      [{ firstName: 'Carla', lastName: 'Dias', email: '', phone: '', company: '', jobTitle: '', ticketCode: '', badgeName: '' }],
      { version: 'v2', source: 'nova.csv', importedAt: '2026-12-01T10:00:00-03:00' }
    )
    expect(inviteesRepo.count(env.db)).toBe(1)
    expect(inviteesRepo.search(env.db, 'ana')).toEqual([])
    expect(inviteesRepo.current(env.db)?.version).toBe('v2')
  })
})

/**
 * Somar duas origens — a planilha do sistema de inscrição e um PDF de
 * convidados, por exemplo — numa lista só. O que se defende aqui é que
 * adicionar nunca apague o que já estava e nunca sugira a mesma pessoa duas
 * vezes.
 */
describe('somar listas de origens diferentes', () => {
  let env: TestEnv

  const pessoa = (over: Partial<InviteeInput> = {}): InviteeInput => ({
    firstName: 'Ana',
    lastName: 'Lima',
    email: 'ana@acme.com.br',
    phone: '',
    company: 'Acme',
    jobTitle: '',
    ticketCode: '',
    badgeName: '',
    ...over
  })

  beforeEach(() => {
    env = makeEnv()
    inviteesRepo.replaceAll(env.db, [pessoa(), pessoa({ firstName: 'Bento', lastName: 'Rocha', email: 'bento@acme.com.br' })], {
      version: 'v1',
      source: 'inscritos.xlsx',
      importedAt: '2026-12-01T09:00:00-03:00'
    })
  })

  afterEach(() => env.cleanup())

  it('adiciona sem apagar quem já estava', () => {
    const resultado = inviteesRepo.appendAll(
      env.db,
      [pessoa({ firstName: 'Carla', lastName: 'Dias', email: 'carla@beta.com.br' })],
      { version: 'v2', source: 'inscritos.xlsx + convidados.pdf', importedAt: '2026-12-01T10:00:00-03:00' }
    )

    expect(resultado).toMatchObject({ added: 1, duplicates: 0 })
    expect(resultado.list.count).toBe(3)
    expect(inviteesRepo.count(env.db)).toBe(3)
    expect(inviteesRepo.search(env.db, 'ana')).toHaveLength(1)
    expect(inviteesRepo.search(env.db, 'carla')).toHaveLength(1)
  })

  it('não repete quem já está, pelo e-mail', () => {
    const resultado = inviteesRepo.appendAll(
      env.db,
      [
        // Mesmo e-mail, escrito diferente e com outro sobrenome: é a mesma pessoa.
        pessoa({ lastName: 'Lima e Silva', email: 'ANA@acme.com.br' }),
        pessoa({ firstName: 'Carla', lastName: 'Dias', email: 'carla@beta.com.br' })
      ],
      { version: 'v2', source: 'duas.pdf', importedAt: '2026-12-01T10:00:00-03:00' }
    )

    expect(resultado).toMatchObject({ added: 1, duplicates: 1 })
    expect(inviteesRepo.count(env.db)).toBe(3)
  })

  it('o mesmo ingresso não entra duas vezes, mesmo com e-mail diferente', () => {
    // O ingresso é identidade mais forte que o e-mail: a mesma pessoa pode
    // aparecer com o e-mail do trabalho numa origem e o pessoal na outra.
    inviteesRepo.appendAll(
      env.db,
      [pessoa({ firstName: 'Davi', email: 'davi@acme.com.br', ticketCode: 'V08Z-24-YPFJ' })],
      { version: 'v2', source: 'sympla.xlsx', importedAt: '2026-12-01T10:00:00-03:00' }
    )

    const resultado = inviteesRepo.appendAll(
      env.db,
      [pessoa({ firstName: 'Davi', email: 'davi@pessoal.com.br', ticketCode: 'v08z 24 ypfj' })],
      { version: 'v3', source: 'convidados.pdf', importedAt: '2026-12-01T11:00:00-03:00' }
    )

    expect(resultado).toMatchObject({ added: 0, duplicates: 1 })
  })

  it('sem e-mail, o nome é a identidade', () => {
    inviteesRepo.appendAll(env.db, [pessoa({ firstName: 'Davi', lastName: 'Nunes', email: '' })], {
      version: 'v2',
      source: 'convidados.pdf',
      importedAt: '2026-12-01T10:00:00-03:00'
    })

    const resultado = inviteesRepo.appendAll(
      env.db,
      [pessoa({ firstName: 'Davi', lastName: 'Nunes', email: '' })],
      { version: 'v3', source: 'convidados.pdf', importedAt: '2026-12-01T11:00:00-03:00' }
    )

    expect(resultado).toMatchObject({ added: 0, duplicates: 1 })
    expect(inviteesRepo.count(env.db)).toBe(3)
  })

  it('o arquivo que se repete por dentro entra uma vez só', () => {
    const repetida = pessoa({ firstName: 'Elis', lastName: 'Prado', email: 'elis@gama.com.br' })
    const resultado = inviteesRepo.appendAll(env.db, [repetida, repetida, repetida], {
      version: 'v2',
      source: 'convidados.pdf',
      importedAt: '2026-12-01T10:00:00-03:00'
    })

    expect(resultado).toMatchObject({ added: 1, duplicates: 2 })
    expect(inviteesRepo.count(env.db)).toBe(3)
  })

  it('a versão muda, para os balcões baixarem a lista nova', () => {
    inviteesRepo.appendAll(
      env.db,
      [pessoa({ firstName: 'Carla', lastName: 'Dias', email: 'carla@beta.com.br' })],
      { version: 'v2', source: 'inscritos.xlsx + convidados.pdf', importedAt: '2026-12-01T10:00:00-03:00' }
    )

    const atual = inviteesRepo.current(env.db)
    expect(atual?.version).toBe('v2')
    expect(atual?.count).toBe(3)
    expect(atual?.source).toBe('inscritos.xlsx + convidados.pdf')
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
      { firstName: 'Ana', lastName: 'Lima', email: 'ana@acme.com.br', phone: '011998877665', company: 'Acme', jobTitle: 'Gerente', ticketCode: 'V08Z-24-YPFJ', badgeName: 'Ana Lima' },
      { firstName: 'José', lastName: 'Álvares', email: 'jose@acme.com.br', phone: '', company: 'Beta', jobTitle: 'Diretor', ticketCode: '', badgeName: '' }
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
    // O ingresso e o nome do crachá atravessam a rede: é o que permite ao
    // balcão credenciar pelo código sem falar com a Central na hora.
    const porIngresso = inviteesRepo.findByTicket(balcao.db, normalizarIngresso('v08z 24 ypfj'))
    expect(porIngresso?.firstName).toBe('Ana')
    expect(porIngresso?.badgeName).toBe('Ana Lima')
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

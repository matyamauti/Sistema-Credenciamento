/**
 * Lista de inscritos em PDF.
 *
 * O PDF não tem colunas: tem texto com coordenadas. Estes testes defendem a
 * remontagem da tabela — e, principalmente, que um arquivo que o leitor não
 * entende produza uma frase que diga ao operador o que fazer, em vez de uma
 * lista silenciosamente errada.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'

import { InviteeImportError, previewInvitees, readInvitees } from '../src/main/invitees/importer'
import { makeEnv, pdfRow, writePdf, type PdfLine, type TestEnv } from './helpers'

const COLUNAS = [60, 170, 290, 430]
const CABECALHO = ['Nome', 'Sobrenome', 'E-mail', 'Empresa']

let env: TestEnv

beforeEach(() => {
  env = makeEnv()
})

afterEach(() => {
  env.cleanup()
})

/** Monta um PDF de uma página com cabeçalho e as linhas dadas. */
function listaEmPdf(linhas: string[][], nome = 'inscritos.pdf'): string {
  const pagina: PdfLine[] = [pdfRow(760, CABECALHO, COLUNAS)]
  linhas.forEach((celulas, i) => pagina.push(pdfRow(730 - i * 24, celulas, COLUNAS)))
  return writePdf(join(env.dir, nome), [pagina])
}

describe('leitura do PDF', () => {
  it('lê a tabela e casa as colunas pelo cabeçalho', async () => {
    const file = listaEmPdf([
      ['Ana', 'Lima', 'ana.lima@exemplo.com.br', 'Acme'],
      ['Maria Clara', 'Souza', 'maria@exemplo.com.br', 'Gama']
    ])

    const previa = await previewInvitees(file)

    expect(previa.matched).toEqual({
      firstName: 'Nome',
      lastName: 'Sobrenome',
      email: 'E-mail',
      company: 'Empresa'
    })
    expect(previa.validRows).toBe(2)
    expect(previa.sample[0]).toMatchObject({
      firstName: 'Ana',
      lastName: 'Lima',
      email: 'ana.lima@exemplo.com.br',
      company: 'Acme'
    })
  })

  it('preserva acentos e nomes compostos', async () => {
    const file = listaEmPdf([['José', 'Álvares de Castro', 'jose@exemplo.com.br', 'Beta']])

    const pessoas = await readInvitees(file)

    expect(pessoas).toHaveLength(1)
    expect(pessoas[0]).toMatchObject({
      firstName: 'José',
      lastName: 'Álvares de Castro',
      email: 'jose@exemplo.com.br'
    })
  })

  /**
   * O leitor junta trechos vizinhos num item só quando acha que são
   * contíguos. Duas colunas grudadas precisam voltar a se separar, ou a
   * empresa vira parte do e-mail.
   */
  it('separa colunas que o leitor entregou grudadas', async () => {
    const file = listaEmPdf([
      ['José', 'Álvares', 'jose.alvares@exemplo.com.br', 'Beta Participações']
    ])

    const pessoas = await readInvitees(file)

    expect(pessoas[0]).toMatchObject({
      email: 'jose.alvares@exemplo.com.br',
      company: 'Beta Participações'
    })
  })

  it('ignora o título acima do cabeçalho', async () => {
    const pagina: PdfLine[] = [
      { y: 800, cells: [{ x: 60, text: 'Lista de inscritos — Evento 2026' }] },
      pdfRow(760, CABECALHO, COLUNAS),
      pdfRow(730, ['Ana', 'Lima', 'ana@exemplo.com.br', 'Acme'], COLUNAS)
    ]
    const file = writePdf(join(env.dir, 'com-titulo.pdf'), [pagina])

    const previa = await previewInvitees(file)

    expect(previa.totalRows).toBe(1)
    expect(previa.validRows).toBe(1)
    expect(previa.sample[0]).toMatchObject({ firstName: 'Ana', lastName: 'Lima' })
  })

  it('não transforma o cabeçalho repetido da página 2 em inscrito', async () => {
    const pagina1: PdfLine[] = [
      pdfRow(760, CABECALHO, COLUNAS),
      pdfRow(730, ['Ana', 'Lima', 'ana@exemplo.com.br', 'Acme'], COLUNAS)
    ]
    const pagina2: PdfLine[] = [
      pdfRow(760, CABECALHO, COLUNAS),
      pdfRow(730, ['Bento', 'Rocha', 'bento@exemplo.com.br', 'Delta'], COLUNAS)
    ]
    const file = writePdf(join(env.dir, 'duas-paginas.pdf'), [pagina1, pagina2])

    const pessoas = await readInvitees(file)

    expect(pessoas.map((p) => p.firstName)).toEqual(['Ana', 'Bento'])
  })

  it('aceita uma lista só com nome e sobrenome', async () => {
    const pagina: PdfLine[] = [
      pdfRow(760, ['Nome', 'Sobrenome'], [60, 200]),
      pdfRow(730, ['Ana', 'Lima'], [60, 200]),
      pdfRow(706, ['Bento', 'Rocha'], [60, 200])
    ]
    const file = writePdf(join(env.dir, 'simples.pdf'), [pagina])

    const pessoas = await readInvitees(file)

    expect(pessoas.map((p) => `${p.firstName} ${p.lastName}`)).toEqual(['Ana Lima', 'Bento Rocha'])
  })
})

describe('PDF que não dá para importar', () => {
  it('avisa quando o arquivo não tem texto (digitalizado)', async () => {
    const file = writePdf(join(env.dir, 'digitalizado.pdf'), [[]])

    await expect(previewInvitees(file)).rejects.toThrow(/não tem texto/i)
  })

  it('avisa quando não há linha de cabeçalho', async () => {
    const pagina: PdfLine[] = [
      { y: 760, cells: [{ x: 60, text: 'Relatório financeiro do evento' }] },
      { y: 730, cells: [{ x: 60, text: 'Total arrecadado: R$ 10.000,00' }] }
    ]
    const file = writePdf(join(env.dir, 'sem-cabecalho.pdf'), [pagina])

    await expect(previewInvitees(file)).rejects.toThrow(InviteeImportError)
    // A mensagem precisa dizer as duas formas aceitas, senão o organizador
    // fica tentando o mesmo arquivo de novo.
    await expect(previewInvitees(file)).rejects.toThrow(/Não entendi a lista/i)
    await expect(previewInvitees(file)).rejects.toThrow(/uma pessoa por linha/i)
  })

  it('aceita tabela sem coluna de sobrenome, separando o nome inteiro', async () => {
    const pagina: PdfLine[] = [
      pdfRow(760, ['Nome', 'E-mail'], [60, 200]),
      pdfRow(730, ['Ana Lima', 'ana@exemplo.com.br'], [60, 200])
    ]
    const file = writePdf(join(env.dir, 'sem-sobrenome.pdf'), [pagina])

    const previa = await previewInvitees(file)
    expect(previa.fullNameColumn).toBe('Nome')
    expect(previa.sample[0]).toMatchObject({ firstName: 'Ana', lastName: 'Lima' })
  })

  it('não quebra com um arquivo que só tem a extensão de PDF', async () => {
    const file = join(env.dir, 'falso.pdf')
    writeFileSync(file, 'isto não é um PDF', 'utf8')

    await expect(previewInvitees(file)).rejects.toThrow(InviteeImportError)
  })
})

/**
 * A lista que chega de verdade nem sempre é tabela: muita gente escreve uma
 * pessoa por linha, com o e-mail no meio da frase. Sem cabeçalho não há
 * régua de colunas, e o e-mail passa a ser a âncora da leitura.
 */
describe('lista em texto corrido', () => {
  /** Uma linha de texto corrido, começando na margem. */
  function linha(y: number, texto: string): PdfLine {
    return { y, cells: [{ x: 85, text: texto }] }
  }

  it('lê nome inteiro, e-mail e telefone de cada linha', async () => {
    const file = writePdf(join(env.dir, 'corrida.pdf'), [
      [
        linha(760, 'EMPREENDA SIM, 10/12/2026'),
        linha(735, '1º Turno - 8h às 13h'),
        linha(710, 'Otavio Hiromi Itokazu - otavio_itokazu@exemplo.com - 19 995827847'),
        linha(685, 'Luis Salicano - luis_salicano@exemplo.com.br – 19 993771679')
      ]
    ])

    const previa = await previewInvitees(file)

    // Título do evento e nome do turno não têm e-mail: ficam de fora sozinhos.
    expect(previa.validRows).toBe(2)
    expect(previa.fullNameColumn).toBe('Nome')
    expect(previa.sample[0]).toMatchObject({
      firstName: 'Otavio',
      lastName: 'Hiromi Itokazu',
      email: 'otavio_itokazu@exemplo.com',
      phone: '19995827847'
    })
    expect(previa.sample[1]).toMatchObject({
      firstName: 'Luis',
      lastName: 'Salicano',
      phone: '19993771679'
    })
  })

  it('junta o telefone que continua na linha de baixo', async () => {
    const file = writePdf(join(env.dir, 'quebrado.pdf'), [
      [
        linha(760, 'Guilherme Ribeiro de Lima Barbieri - guilherme@exemplo.com.br – 11'),
        linha(740, '972972277'),
        linha(715, 'Alan Marques - alan@exemplo.com.br – 19 999125465')
      ]
    ])

    const pessoas = await readInvitees(file)

    expect(pessoas).toHaveLength(2)
    expect(pessoas[0]).toMatchObject({
      firstName: 'Guilherme',
      lastName: 'Ribeiro de Lima Barbieri',
      phone: '11972972277'
    })
    expect(pessoas[1]?.firstName).toBe('Alan')
  })

  it('tolera hífen colado no nome e telefone sem separador', async () => {
    const file = writePdf(join(env.dir, 'bagunçada.pdf'), [
      [
        linha(760, 'Fernando de Melo- melo_fernando@exemplo.com.br – 19 995231436'),
        linha(735, 'Gustavo Gomes Carvalho - gustavo@exemplo.com.br 19 988174752'),
        linha(710, '3. Laura Mendes Caran - laura@exemplo.com.br')
      ]
    ])

    const pessoas = await readInvitees(file)

    expect(pessoas[0]).toMatchObject({ firstName: 'Fernando', lastName: 'de Melo' })
    expect(pessoas[1]?.phone).toBe('19988174752')
    // Numeração da lista não é nome; sem telefone, o campo fica vazio.
    expect(pessoas[2]).toMatchObject({ firstName: 'Laura', lastName: 'Mendes Caran', phone: '' })
  })
})

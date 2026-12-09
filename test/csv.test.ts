import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { CSV_SEPARATOR, toCsv, writeCsv } from '../src/main/excel/csv'
import { HEADERS, type SheetRecord } from '../src/main/excel/writer'
import { makeEnv, type TestEnv } from './helpers'

let env: TestEnv

beforeEach(() => {
  env = makeEnv()
})

afterEach(() => {
  env.cleanup()
})

let seq = 0

function record(overrides: Partial<SheetRecord> = {}): SheetRecord {
  seq += 1
  return {
    uuid: `uuid-${seq}`,
    firstName: 'Maria',
    lastName: `Souza ${seq}`,
    email: `maria${seq}@acme.com.br`,
    phone: '11987654321',
    ...overrides
  }
}

function linhas(csv: string): string[] {
  return csv.replace(/^﻿/, '').trimEnd().split('\r\n')
}

/**
 * Desfaz o escape do CSV, para os testes afirmarem sobre o valor que uma
 * planilha realmente recebe — e não sobre os bytes do arquivo.
 */
function colunas(linha: string): string[] {
  const campos: string[] = []
  let atual = ''
  let entreAspas = false
  let i = 0

  while (i < linha.length) {
    const c = linha[i]
    if (entreAspas) {
      if (c === '"') {
        if (linha[i + 1] === '"') {
          atual += '"'
          i += 2
          continue
        }
        entreAspas = false
        i++
        continue
      }
      atual += c
      i++
      continue
    }
    if (c === '"') {
      entreAspas = true
      i++
      continue
    }
    if (c === ';') {
      campos.push(atual)
      atual = ''
      i++
      continue
    }
    atual += c
    i++
  }
  campos.push(atual)
  return campos
}

/** Coluna do telefone, já desescapada, da primeira linha de dados. */
function telefoneDe(csv: string): string {
  return colunas(linhas(csv)[1] as string)[3] as string
}

describe('campos exportados', () => {
  it('grava só os quatro campos de contato', () => {
    const participant = record()
    const [header, row] = linhas(toCsv([participant]))
    expect(colunas(header!)).toEqual(['Nome', 'Sobrenome', 'E-mail', 'Telefone'])
    expect(colunas(row!)).toEqual([
      participant.firstName, participant.lastName, participant.email, '="11987654321"'
    ])
  })
})

describe('formato do CSV', () => {
  it('começa com BOM, para o Excel não destruir os acentos', () => {
    expect(toCsv([record()]).startsWith('﻿')).toBe(true)
  })

  it('usa ponto e vírgula, que é o separador esperado em pt-BR', () => {
    expect(CSV_SEPARATOR).toBe(';')
    expect(linhas(toCsv([]))[0]).toBe(HEADERS.join(';'))
  })

  it('usa quebra de linha do Windows', () => {
    expect(toCsv([record()])).toContain('\r\n')
  })

  it('escreve o cabeçalho mesmo sem registros', () => {
    expect(linhas(toCsv([]))).toHaveLength(1)
  })

  it('tem uma linha por cadastro, além do cabeçalho', () => {
    expect(linhas(toCsv([record(), record(), record()]))).toHaveLength(4)
  })
})

describe('telefone preservado como texto', () => {
  it('mantém zeros à esquerda na forma de texto', () => {
    // ="..." é lido como texto por Excel, LibreOffice e Google Sheets.
    expect(telefoneDe(toCsv([record({ phone: '011998877665' })]))).toBe('="011998877665"')
  })

  it('mantém o prefixo internacional', () => {
    expect(telefoneDe(toCsv([record({ phone: '+5511987654321' })]))).toBe('="+5511987654321"')
  })

  it('deixa a coluna vazia quando não há telefone', () => {
    expect(telefoneDe(toCsv([record({ phone: '' })]))).toBe('')
  })

  it('a linha continua com todas as colunas', () => {
    const csv = toCsv([record({ phone: '011998877665' })])
    expect(colunas(linhas(csv)[1] as string)).toHaveLength(HEADERS.length)
  })
})

describe('escape de conteúdo', () => {
  it('protege valores que contêm o separador', () => {
    const csv = toCsv([record({ lastName: 'Souza; Lima' })])
    const campos = colunas(linhas(csv)[1] as string)
    // O ponto e vírgula fica dentro do campo, sem criar uma coluna a mais.
    expect(campos).toHaveLength(HEADERS.length)
    expect(campos[1]).toBe('Souza; Lima')
  })

  it('duplica aspas internas', () => {
    const csv = toCsv([record({ firstName: 'Maria "Malu"' })])
    expect(colunas(linhas(csv)[1] as string)[0]).toBe('Maria "Malu"')
  })

  it('protege valores com quebra de linha', () => {
    const csv = toCsv([record({ firstName: 'Maria\nAparecida' })])
    expect(csv).toContain('"Maria\nAparecida"')
  })

  it('não quebra o arquivo com acentos e cedilha', () => {
    const csv = toCsv([record({ firstName: 'João', lastName: 'Gonçalves' })])
    expect(csv).toContain('João;Gonçalves')
  })
})

describe('gravação do arquivo', () => {
  it('grava em UTF-8 e devolve a contagem de linhas', () => {
    const file = join(env.dir, 'saida', 'credenciados.csv')
    const rows = writeCsv(file, [record(), record()])
    expect(rows).toBe(2)

    const conteudo = readFileSync(file, 'utf8')
    expect(conteudo.startsWith('﻿')).toBe(true)
    expect(linhas(conteudo)).toHaveLength(3)
  })

  it('sobrescreve a exportação anterior sem acumular', () => {
    const file = join(env.dir, 'credenciados.csv')
    writeCsv(file, [record(), record(), record()])
    writeCsv(file, [record()])
    expect(linhas(readFileSync(file, 'utf8'))).toHaveLength(2)
  })

  it('cria a pasta de destino se ela não existir', () => {
    const file = join(env.dir, 'a', 'b', 'c.csv')
    expect(writeCsv(file, [record()])).toBe(1)
    expect(readFileSync(file, 'utf8').length).toBeGreaterThan(0)
  })

  it('não deixa arquivo temporário para trás', () => {
    const file = join(env.dir, 'credenciados.csv')
    writeCsv(file, [record()])
    const { readdirSync } = require('node:fs') as typeof import('node:fs')
    expect(readdirSync(env.dir).filter((f) => f.includes('.tmp'))).toEqual([])
  })
})

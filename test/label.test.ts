import { describe, expect, it } from 'vitest'

import { formatLabelName, labelName, mmToMicrons, mmToPx, printerOffsetXmm } from '@shared/label'

describe('conversões da etiqueta', () => {
  it('converte mm para px a 96 dpi', () => {
    expect(mmToPx(25.4)).toBeCloseTo(96, 5)
    expect(mmToPx(100)).toBeCloseTo(377.95, 2)
  })

  it('converte mm para mícrons, que é o que o Electron espera na impressão', () => {
    expect(mmToMicrons(100)).toBe(100_000)
    expect(mmToMicrons(50)).toBe(50_000)
    expect(mmToMicrons(28.5)).toBe(28_500)
  })
})

describe('formatação do nome na etiqueta', () => {
  it('normaliza caixa e espaços, mantendo as partículas em minúsculas', () => {
    expect(formatLabelName('  JOÃO   PEDRO DA SILVA E dOs SANTOS  ')).toBe(
      'João Pedro da Silva e dos Santos'
    )
  })

  it('preserva acentos, hífens, apóstrofos e sufixos romanos', () => {
    expect(formatLabelName('ANA-CLÁUDIA D’ÁVILA III')).toBe('Ana-Cláudia D’Ávila III')
  })
})

it('aplica a compensação fixa apenas à 4BARCODE 3B-320B', () => {
  expect(printerOffsetXmm('4BARCODE 3B-320B')).toBe(-2.5)
  expect(printerOffsetXmm('4Barcode 3B-320B (Cópia 1)')).toBe(-2.5)
  expect(printerOffsetXmm('Outra térmica')).toBe(0)
})

describe('nome que vai para a etiqueta', () => {
  const pessoa = { firstName: 'Beatriz', lastName: 'dos Santos Nunes' }

  it('o nome do crachá vence o nome completo', () => {
    // É como a pessoa escolheu ser chamada na inscrição; o cadastro continua
    // guardando o nome inteiro para a planilha e para a busca.
    expect(labelName({ ...pessoa, badgeName: 'Beatriz Nunes' })).toBe('Beatriz Nunes')
  })

  it('sem nome de crachá, usa Nome + Sobrenome', () => {
    expect(labelName({ ...pessoa, badgeName: '' })).toBe('Beatriz dos Santos Nunes')
    expect(labelName({ ...pessoa, badgeName: '   ' })).toBe('Beatriz dos Santos Nunes')
    expect(labelName(pessoa)).toBe('Beatriz dos Santos Nunes')
  })
})

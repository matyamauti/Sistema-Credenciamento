import { describe, expect, it } from 'vitest'

import { CONTATO_PADRAO } from '@shared/contato'
import { normalizarIngresso } from '@shared/ingresso'
import { whatsappLabelUrl } from '@shared/label'
import { formatPhoneBr, normalizePhone, searchKey, squish } from '@shared/normalize'
import { localDay, toLocalIso } from '@shared/time'
import { firstErrorField, validateParticipant } from '@shared/validate'

import { input } from './helpers'

describe('normalização de telefone', () => {
  it('preserva zeros à esquerda', () => {
    expect(normalizePhone('011998877665')).toBe('011998877665')
  })

  it('preserva o prefixo internacional', () => {
    expect(normalizePhone('+55 (11) 98765-4321')).toBe('+5511987654321')
  })

  it('remove máscara mas mantém os dígitos', () => {
    expect(normalizePhone('(11) 3456-7890')).toBe('1134567890')
  })

  it('devolve vazio para entrada vazia', () => {
    expect(normalizePhone('   ')).toBe('')
  })

  it('formata para exibição sem alterar o armazenado', () => {
    expect(formatPhoneBr('11987654321')).toBe('(11) 98765-4321')
    expect(formatPhoneBr('1134567890')).toBe('(11) 3456-7890')
    expect(formatPhoneBr('+5511987654321')).toBe('+5511987654321')
  })

  it('exibe o prefixo interurbano sem perdê-lo do armazenamento', () => {
    expect(normalizePhone('011 98765-4321')).toBe('011987654321')
    expect(formatPhoneBr('011987654321')).toBe('(11) 98765-4321')
  })
})

describe('normalização de texto', () => {
  it('colapsa espaços', () => {
    expect(squish('  Ana   Maria  ')).toBe('Ana Maria')
  })

  it('remove acentos na chave de busca', () => {
    const key = searchKey(input({ firstName: 'José', lastName: 'Gonçalves', company: 'Açaí' }))
    expect(key).toContain('jose')
    expect(key).toContain('goncalves')
    expect(key).toContain('acai')
  })
})

describe('validação do formulário', () => {
  it('aceita um cadastro completo', () => {
    const result = validateParticipant(input())
    expect(result.ok).toBe(true)
    expect(result.errors).toEqual({})
  })

  it('exige só o nome', () => {
    const result = validateParticipant(input({ firstName: '   ' }))
    expect(result.ok).toBe(false)
    expect(result.errors.firstName).toBe('Informe o nome')
    expect(firstErrorField(result.errors)).toBe('firstName')
  })

  it('aceita cadastro só com o nome: a fila não para por campo em branco', () => {
    const result = validateParticipant(
      input({ lastName: '  ', email: '', phone: '', company: '  ', jobTitle: '' })
    )
    expect(result.ok).toBe(true)
    expect(result.errors).toEqual({})
  })

  it('campo opcional preenchido continua tendo o formato conferido', () => {
    // "Opcional" é pode ficar vazio, não aceita qualquer coisa.
    expect(validateParticipant(input({ email: 'sem-arroba' })).ok).toBe(false)
    expect(validateParticipant(input({ phone: '123' })).ok).toBe(false)
  })

  it('o contato padrão da organização passa na validação', () => {
    const result = validateParticipant(
      input({ email: CONTATO_PADRAO.email, phone: CONTATO_PADRAO.phone })
    )
    expect(result.ok).toBe(true)
    // O telefone padrão precisa abrir conversa no QR da etiqueta.
    expect(whatsappLabelUrl(CONTATO_PADRAO.phone)).toBe(`https://wa.me/55${CONTATO_PADRAO.phone}`)
  })

  it('recusa e-mail sem domínio', () => {
    expect(validateParticipant(input({ email: 'maria@acme' })).errors.email).toBe(
      'E-mail inválido — verifique se há @ e domínio'
    )
    expect(validateParticipant(input({ email: 'maria.acme.com' })).errors.email).toBeDefined()
  })

  it('exige DDD e 8 ou 9 dígitos no telefone nacional', () => {
    expect(validateParticipant(input({ phone: '987654321' })).errors.phone).toBe(
      'Telefone deve ter DDD e 8 ou 9 dígitos'
    )
    expect(validateParticipant(input({ phone: '1134567890' })).ok).toBe(true)
    expect(validateParticipant(input({ phone: '11987654321' })).ok).toBe(true)
  })

  it('aceita o prefixo interurbano brasileiro (0 antes do DDD)', () => {
    // É assim que muita gente escreve, e é o caso que obriga a planilha a
    // guardar o telefone como texto.
    expect(validateParticipant(input({ phone: '011987654321' })).ok).toBe(true)
    expect(validateParticipant(input({ phone: '011 98765-4321' })).ok).toBe(true)
    expect(validateParticipant(input({ phone: '01134567890' })).ok).toBe(true)
    expect(validateParticipant(input({ phone: '011987654321' })).value.phone).toBe(
      '011987654321'
    )
    // Dígitos a mais continuam recusados.
    expect(validateParticipant(input({ phone: '0119876543210' })).errors.phone).toBeDefined()
  })

  it('aceita telefone internacional com 10 a 15 dígitos', () => {
    expect(validateParticipant(input({ phone: '+5511987654321' })).ok).toBe(true)
    expect(validateParticipant(input({ phone: '+551' })).errors.phone).toBeDefined()
  })

  it('limita o tamanho dos campos', () => {
    const result = validateParticipant(input({ company: 'x'.repeat(200) }))
    expect(result.errors.company).toContain('no máximo 90 caracteres')
  })

  it('normaliza o e-mail para minúsculas', () => {
    expect(validateParticipant(input({ email: '  Maria@ACME.com.BR ' })).value.email).toBe(
      'maria@acme.com.br'
    )
  })
})

describe('código do ingresso', () => {
  it('ignora hífen, espaço e caixa — é o mesmo ingresso', () => {
    expect(normalizarIngresso('V08Z-24-YPFJ')).toBe('V08Z24YPFJ')
    expect(normalizarIngresso('  v08z 24 ypfj ')).toBe('V08Z24YPFJ')
    expect(normalizarIngresso('V08Z24YPFJ')).toBe('V08Z24YPFJ')
  })

  it('extrai o código de uma URL, como um leitor de QR pode devolver', () => {
    expect(normalizarIngresso('https://sympla.com.br/ingresso/V08Z-24-YPFJ')).toBe('V08Z24YPFJ')
    expect(normalizarIngresso('https://sympla.com.br/ingresso/V08Z-24-YPFJ?utm=x')).toBe(
      'V08Z24YPFJ'
    )
  })

  it('devolve vazio para o que não é código', () => {
    // Vazio nunca casa com ninguém — é o que impede uma tecla batida sem
    // querer de credenciar a primeira pessoa da lista.
    expect(normalizarIngresso('')).toBe('')
    expect(normalizarIngresso('   ')).toBe('')
    expect(normalizarIngresso('abc')).toBe('')
    expect(normalizarIngresso('---')).toBe('')
  })
})

describe('data e hora', () => {
  it('gera ISO com deslocamento local', () => {
    const iso = toLocalIso(new Date(2026, 10, 26, 9, 42, 10, 512))
    expect(iso).toMatch(/^2026-11-26T09:42:10\.512[+-]\d{2}:\d{2}$/)
  })

  it('gera o dia local', () => {
    expect(localDay(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})

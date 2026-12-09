/**
 * Validação única, compartilhada: o renderer usa para feedback imediato e o
 * processo principal usa como autoridade final antes de gravar.
 */

import { normalizeInput } from './normalize'
import type { FieldErrors, ParticipantInput } from './types'

export const MAX_LENGTHS: Record<keyof ParticipantInput, number> = {
  firstName: 60,
  lastName: 60,
  email: 120,
  phone: 25,
  company: 90,
  jobTitle: 90
}

export const FIELD_LABELS: Record<keyof ParticipantInput, string> = {
  firstName: 'Nome',
  lastName: 'Sobrenome',
  email: 'E-mail',
  phone: 'Telefone',
  company: 'Empresa',
  jobTitle: 'Cargo'
}

/** Campos obrigatórios para concluir o cadastro. */
export const REQUIRED_FIELDS = [
  'firstName',
  'lastName',
  'email',
  'phone',
  'company',
  'jobTitle'
] as const

type RequiredField = (typeof REQUIRED_FIELDS)[number]

const REQUIRED_MESSAGES: Record<RequiredField, string> = {
  firstName: 'Informe o nome',
  lastName: 'Informe o sobrenome',
  email: 'Informe o e-mail',
  phone: 'Informe o telefone',
  company: 'Informe a empresa',
  jobTitle: 'Informe o cargo'
}

export const FIELD_ORDER: ReadonlyArray<keyof ParticipantInput> = [
  'firstName',
  'lastName',
  'email',
  'phone',
  'company',
  'jobTitle'
]

const EMAIL_RE = /^[^\s@,;]+@[^\s@,;.]+(\.[^\s@,;.]+)+$/

export interface ValidationResult {
  ok: boolean
  errors: FieldErrors
  value: ParticipantInput
}

export function validateParticipant(
  input: ParticipantInput,
  requiredFields: readonly RequiredField[] = REQUIRED_FIELDS
): ValidationResult {
  const value = normalizeInput(input)
  const errors: FieldErrors = {}

  for (const field of requiredFields) {
    if (!value[field]) errors[field] = REQUIRED_MESSAGES[field]
  }

  if (value.email && !EMAIL_RE.test(value.email)) {
    errors.email = 'E-mail inválido — verifique se há @ e domínio'
  }

  if (value.phone) {
    const digits = value.phone.replace(/\D/g, '')
    if (value.phone.startsWith('+')) {
      if (digits.length < 10 || digits.length > 15) {
        errors.phone = 'Telefone internacional deve ter de 10 a 15 dígitos'
      }
    } else {
      // No Brasil é comum escrever o prefixo interurbano: 011 98765-4321.
      // Ele é aceito e preservado no armazenamento; aqui só não conta.
      const national = digits.startsWith('0') ? digits.slice(1) : digits
      if (national.length !== 10 && national.length !== 11) {
        errors.phone = 'Telefone deve ter DDD e 8 ou 9 dígitos'
      }
    }
  }

  for (const field of FIELD_ORDER) {
    if (errors[field]) continue
    const max = MAX_LENGTHS[field]
    if (value[field].length > max) {
      errors[field] = `${FIELD_LABELS[field]} deve ter no máximo ${max} caracteres`
    }
  }

  return { ok: Object.keys(errors).length === 0, errors, value }
}

/** Primeiro campo com erro, na ordem visual do formulário. */
export function firstErrorField(errors: FieldErrors): keyof ParticipantInput | null {
  for (const field of FIELD_ORDER) {
    if (errors[field]) return field
  }
  return null
}

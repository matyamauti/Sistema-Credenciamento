/** Normalizações puras, usadas tanto pelo renderer quanto pelo processo principal. */

import type { ParticipantInput } from './types'

export function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '')
}

/** Remove espaços nas pontas e colapsa espaços internos. */
export function squish(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

export function normalizeEmail(value: string): string {
  return squish(value).toLowerCase()
}

/**
 * Mantém apenas dígitos, preservando um `+` inicial. O resultado é sempre
 * texto: zeros à esquerda e prefixo `+55` nunca são perdidos.
 */
export function normalizePhone(value: string): string {
  const raw = squish(value)
  if (!raw) return ''
  const international = raw.startsWith('+')
  const digits = raw.replace(/\D/g, '')
  if (!digits) return ''
  return international ? `+${digits}` : digits
}

/**
 * Formata para exibição, sem alterar o que foi armazenado. O prefixo
 * interurbano (0 antes do DDD) é ignorado na exibição, mas continua guardado
 * exatamente como foi digitado.
 */
export function formatPhoneBr(stored: string): string {
  if (!stored) return ''
  if (stored.startsWith('+')) return stored
  const d = stored.startsWith('0') ? stored.slice(1) : stored
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return stored
}

export function normalizeInput(input: ParticipantInput): ParticipantInput {
  return {
    firstName: squish(input.firstName ?? ''),
    lastName: squish(input.lastName ?? ''),
    email: normalizeEmail(input.email ?? ''),
    phone: normalizePhone(input.phone ?? ''),
    company: squish(input.company ?? ''),
    jobTitle: squish(input.jobTitle ?? '')
  }
}

/** Chave de busca sem acento e em minúsculas. */
export function searchKey(input: ParticipantInput): string {
  return stripAccents(
    [input.firstName, input.lastName, input.email, input.company, input.jobTitle]
      .filter(Boolean)
      .join(' ')
  ).toLowerCase()
}

export function fullName(input: Pick<ParticipantInput, 'firstName' | 'lastName'>): string {
  return squish(`${input.firstName} ${input.lastName}`)
}

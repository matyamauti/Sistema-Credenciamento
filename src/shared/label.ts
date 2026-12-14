/** Helpers puros da etiqueta — testáveis sem navegador e sem impressora. */

import { fullName, normalizePhone, squish } from './normalize'

/** 1 px CSS = 1/96 pol. É a referência usada para casar layout e @page. */
export const PX_PER_MM = 96 / 25.4
/**
 * Nome que vai para a etiqueta.
 *
 * O nome do crachá, quando a pessoa escolheu um na inscrição, vence o nome
 * completo: "Beatriz Nunes" é como ela quer ser chamada, enquanto o cadastro
 * guarda "Beatriz dos Santos Nunes" para a planilha e para a busca. Regra em
 * um lugar só, para etiqueta, reimpressão e tela de confirmação concordarem.
 */
export function labelName(p: {
  badgeName?: string
  firstName: string
  lastName: string
}): string {
  return squish(p.badgeName ?? '') || fullName(p)
}

export function printerOffsetXmm(printerName: string): number {
  // Compensa o deslocamento observado na etiqueta de 80 × 50 mm deste modelo.
  return /\b4BARCODE\s+3B-320B\b/i.test(printerName) ? -2.5 : 0
}

export const EVENT_LABEL = {
  labelWidthMm: 80,
  labelHeightMm: 50,
  labelPaddingMm: 2,
  labelNameScale: 1
} as const

export const LABEL_TEXT = {
  baseSizeMm: 4.2,
  nameRatio: 1.5,
  nameWeight: 700,
  gapMm: 2.5,
  roleGapMm: 5.5
} as const

export const LABEL_QR = {
  sizeMm: 26,
  gapMm: 2.5,
  samplePhone: '+12025550142'
} as const

export function whatsappLabelUrl(phone: string): string | null {
  const normalized = normalizePhone(phone)
  if (normalized.startsWith('+')) {
    return /^\+[1-9]\d{9,14}$/.test(normalized) ? `https://wa.me/${normalized.slice(1)}` : null
  }
  const national = normalized.replace(/^0/, '')
  return /^[1-9]\d{9,10}$/.test(national) ? `https://wa.me/55${national}` : null
}

export function mmToPx(mm: number): number {
  return mm * PX_PER_MM
}

/** O Electron recebe o tamanho da página em mícrons. */
export function mmToMicrons(mm: number): number {
  return Math.round(mm * 1000)
}

const NAME_PARTICLES = new Set(['da', 'das', 'de', 'do', 'dos', 'e'])
const ROMAN_SUFFIXES = new Set(['II', 'III', 'IV', 'V', 'VI'])

/** Padroniza o nome só na etiqueta, preservando acentos e pontuação. */
export function formatLabelName(fullName: string): string {
  const words = squish(fullName).toLocaleLowerCase('pt-BR').split(' ')
  return words.map((word, index) => {
    if (index > 0 && NAME_PARTICLES.has(word)) return word
    const upper = word.toLocaleUpperCase('pt-BR')
    if (index > 0 && index === words.length - 1 && ROMAN_SUFFIXES.has(upper)) return upper
    return word.replace(/(^|[-'’])\p{L}/gu, (start) => start.toLocaleUpperCase('pt-BR'))
  }).join(' ')
}

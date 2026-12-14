/**
 * Código do ingresso (Sympla e afins).
 *
 * O arquivo de inscritos traz um código único por ingresso — `V08Z-24-YPFJ` —
 * e o QR Code impresso no ingresso representa esse mesmo código. Comparar os
 * dois exige uma forma canônica: o operador digita com ou sem hífen, em
 * minúsculas, e um leitor de QR pode devolver uma URL terminada no código.
 *
 * Esta é a ÚNICA forma de comparar ingressos no sistema. O código original
 * continua guardado como veio, para aparecer na tela e na conferência.
 */

/** Abaixo disto não é código de ingresso: é tecla batida sem querer. */
const MIN_CARACTERES = 6

export function normalizarIngresso(bruto: string): string {
  let texto = String(bruto ?? '').trim()
  if (texto === '') return ''

  // Leitor de QR que devolve URL: o código é o fim do caminho, antes de
  // qualquer "?" de rastreamento.
  if (texto.includes('/')) {
    const semQuery = texto.split('?')[0] as string
    const partes = semQuery.split('/').filter((parte) => parte.trim() !== '')
    texto = partes[partes.length - 1] ?? ''
  }

  const limpo = texto.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return limpo.length >= MIN_CARACTERES ? limpo : ''
}

/**
 * Contato padrão da organização.
 *
 * Muita gente na fila não dá e-mail nem telefone, e a planilha do evento fica
 * melhor com o contato da organização do que com célula vazia. O operador
 * aplica isso clicando na label do campo — nunca automaticamente, porque o dado
 * da pessoa, quando existe, vale mais.
 *
 * Ficam aqui, juntos, para o próximo evento trocar em um lugar só.
 */

export const CONTATO_PADRAO = {
  email: 'administracao@wordcom.com.br',
  /**
   * Nacional com DDD e 11 dígitos: passa na validação e o QR de WhatsApp da
   * etiqueta abre conversa (ver `whatsappLabelUrl`). Um telefone fixo aqui
   * continuaria válido, mas o QR deixaria de abrir conversa.
   */
  phone: '11974256616'
} as const

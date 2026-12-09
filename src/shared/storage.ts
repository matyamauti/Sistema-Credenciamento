/**
 * Detecção de pastas sincronizadas com a nuvem.
 *
 * Importa porque o serviço de sincronização abre o arquivo para enviá-lo, e
 * nesse instante a gravação falha. A fila de pendências cobre o caso — o
 * cadastro não se perde e nada duplica — mas uma pasta local é mais previsível
 * num evento, e evita enviar dados de participantes para a nuvem sem querer.
 */

const MARCADORES = ['onedrive', 'dropbox', 'google drive', 'googledrive', 'icloud']

export function isCloudSyncedPath(caminho: string): boolean {
  if (!caminho) return false
  const normalizado = caminho.toLowerCase().replace(/\//g, '\\')
  return MARCADORES.some((marcador) => normalizado.includes(marcador))
}

/** Nome do serviço detectado, para a mensagem ficar específica. */
export function cloudServiceName(caminho: string): string | null {
  const normalizado = caminho.toLowerCase().replace(/\//g, '\\')
  if (normalizado.includes('onedrive')) return 'OneDrive'
  if (normalizado.includes('dropbox')) return 'Dropbox'
  if (normalizado.includes('google drive') || normalizado.includes('googledrive')) {
    return 'Google Drive'
  }
  if (normalizado.includes('icloud')) return 'iCloud'
  return null
}

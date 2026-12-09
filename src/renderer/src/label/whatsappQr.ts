import QRCode from 'qrcode'

import { whatsappLabelUrl } from '@shared/label'

const QUIET_ZONE = 4

export function makeWhatsappQr(phone: string): { size: number; path: string } | null {
  const url = whatsappLabelUrl(phone)
  if (!url) return null

  const { modules } = QRCode.create(url, { errorCorrectionLevel: 'M' })
  const squares: string[] = []
  for (let row = 0; row < modules.size; row++) {
    for (let column = 0; column < modules.size; column++) {
      if (modules.get(row, column)) {
        squares.push(`M${column + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`)
      }
    }
  }
  return { size: modules.size + QUIET_ZONE * 2, path: squares.join('') }
}

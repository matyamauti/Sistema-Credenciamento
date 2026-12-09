/**
 * Renderizador da etiqueta, carregado numa janela oculta do processo principal.
 *
 * Expõe `window.__renderLabel(payload)`, que posiciona o conteúdo, ajusta a
 * fonte ao espaço disponível e resolve com o resultado do ajuste.
 * O processo principal aguarda essa promessa antes de enviar à impressora.
 */

import { formatLabelName, LABEL_QR, LABEL_TEXT, mmToPx } from '@shared/label'
import type { LabelFitResult, LabelPayload } from '@shared/types'

import { makeWhatsappQr } from './whatsappQr'

function need<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error(`Elemento #${id} não encontrado na etiqueta`)
  return element as T
}

function buildRulers(container: HTMLElement, widthPx: number, heightPx: number): void {
  container.replaceChildren()
  const step = mmToPx(10)
  for (let x = step; x < widthPx; x += step) {
    const tick = document.createElement('div')
    tick.className = 'tick v'
    tick.style.left = `${x}px`
    tick.style.height = `${mmToPx(3)}px`
    container.appendChild(tick)
  }
  for (let y = step; y < heightPx; y += step) {
    const tick = document.createElement('div')
    tick.className = 'tick h'
    tick.style.top = `${y}px`
    tick.style.width = `${mmToPx(3)}px`
    container.appendChild(tick)
  }
}

async function render(payload: LabelPayload): Promise<LabelFitResult> {
  const sheet = need('sheet')
  const layout = need('layout')
  const content = need('content')
  const nameEl = need('name')
  const companyEl = need('company')
  const roleEl = need('role')
  const rulers = need('rulers')
  const frame = need('frame')

  const widthPx = mmToPx(payload.widthMm)
  const heightPx = mmToPx(payload.heightMm)
  const padPx = Math.min(mmToPx(payload.paddingMm), (Math.min(widthPx, heightPx) - mmToPx(1)) / 2)
  const offsetPx = mmToPx(payload.printerOffsetXmm ?? 0)
  // Reserve espaço nos dois lados para que a correção não corte uma linha longa.
  const horizontalPadPx = padPx + Math.abs(offsetPx)

  sheet.style.width = `${widthPx}px`
  sheet.style.height = `${heightPx}px`
  sheet.style.padding = `${padPx}px ${horizontalPadPx}px`
  sheet.style.setProperty('--printer-offset', `${offsetPx}px`)

  // @page precisa casar com o tamanho físico, senão o Chromium escala a página.
  let pageStyle = document.getElementById('page-style') as HTMLStyleElement | null
  if (!pageStyle) {
    pageStyle = document.createElement('style')
    pageStyle.id = 'page-style'
    document.head.appendChild(pageStyle)
  }
  pageStyle.textContent =
    `@page { size: ${payload.widthMm}mm ${payload.heightMm}mm; margin: 0; }` +
    `html, body { width: ${payload.widthMm}mm; height: ${payload.heightMm}mm; }`

  const innerHeight = heightPx - padPx * 2

  const company = payload.company.trim()
  const role = payload.jobTitle.trim()

  nameEl.textContent = formatLabelName(payload.fullName)
  // Cadastros antigos sem empresa ou cargo continuam imprimindo sem linhas vazias.
  companyEl.textContent = company
  companyEl.hidden = company.length === 0
  roleEl.textContent = role
  roleEl.hidden = role.length === 0

  const qr = sheet.querySelector<SVGSVGElement>('#qr')!
  const symbol = makeWhatsappQr(payload.phone ?? '')
  qr.toggleAttribute('hidden', symbol === null)
  if (symbol) {
    const sizePx = mmToPx(LABEL_QR.sizeMm)
    qr.style.width = `${sizePx}px`
    qr.style.height = `${sizePx}px`
    qr.setAttribute('viewBox', `0 0 ${symbol.size} ${symbol.size}`)
    qr.querySelector('path')!.setAttribute('d', symbol.path)
    layout.style.gap = `${mmToPx(LABEL_QR.gapMm)}px`
  }
  const textWidth = content.getBoundingClientRect().width

  frame.hidden = !payload.rulers
  need('alignment-marks').hidden = !payload.rulers
  if (payload.rulers) buildRulers(rulers, widthPx, heightPx)
  else rulers.replaceChildren()

  await document.fonts.ready

  const textSize = Math.min(innerHeight * 0.12, mmToPx(LABEL_TEXT.baseSizeMm)) * payload.nameScale
  const gap = Math.min(innerHeight * 0.12, mmToPx(LABEL_TEXT.gapMm))
  const roleGap = Math.min(innerHeight * 0.15, mmToPx(LABEL_TEXT.roleGapMm))
  content.style.gap = `${gap}px`
  nameEl.style.fontSize = `${LABEL_TEXT.nameRatio}em`
  nameEl.style.fontWeight = String(LABEL_TEXT.nameWeight)
  roleEl.style.marginTop = `${roleGap - gap}px`
  const inkAllowance = Math.min(mmToPx(1.2), innerHeight * 0.08)
  const fits = (): boolean =>
    content.getBoundingClientRect().height <= innerHeight - inkAllowance &&
    content.scrollWidth <= Math.ceil(textWidth)

  function applyScale(scale: number): void {
    content.style.fontSize = `${textSize * scale}px`
  }

  // Meça o bloco inteiro depois das quebras para ajustar todos os campos
  // na mesma proporção, sem diminuir os intervalos.
  let scale = 1
  applyScale(scale)
  if (!fits()) {
    let low = 0.05
    let high = 1
    for (let i = 0; i < 12; i++) {
      const candidate = (low + high) / 2
      applyScale(candidate)
      if (fits()) low = candidate
      else high = candidate
    }
    scale = low
    applyScale(scale)
  }

  const nameFontPx = textSize * scale * LABEL_TEXT.nameRatio
  const lineHeight =
    Number.parseFloat(getComputedStyle(nameEl).lineHeight) || nameFontPx * 1.18
  const nameLines = Math.max(1, Math.round(nameEl.getBoundingClientRect().height / lineHeight))

  return { nameFontPx: Math.round(nameFontPx * 10) / 10, nameLines, truncated: !fits() }
}

declare global {
  interface Window {
    __renderLabel: (payload: LabelPayload) => Promise<LabelFitResult>
    __labelReady: boolean
  }
}

window.__renderLabel = render
window.__labelReady = true

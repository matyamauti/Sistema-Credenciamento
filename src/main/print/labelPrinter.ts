/**
 * Janela oculta que desenha a etiqueta e a envia ao driver do Windows.
 *
 * O callback de `webContents.print` confirma apenas que o spooler ACEITOU o
 * trabalho. Isso não é prova de que a etiqueta saiu — e a interface nunca diz
 * que saiu. Impressoras térmicas comuns não oferecem confirmação física.
 */

import { BrowserWindow } from 'electron'

import { mmToMicrons, mmToPx } from '@shared/label'
import type { LabelFitResult, LabelPayload } from '@shared/types'

import type { Logger } from '../util/logger'

const PRINT_TIMEOUT_MS = 30_000

export interface PrintOutcome {
  ok: boolean
  reason: string | null
  fit: LabelFitResult | null
}

export interface LabelPrinterDeps {
  logger: Logger
  /** URL da página da etiqueta (dev server ou arquivo empacotado). */
  labelUrl: () => string
}

export class LabelPrinter {
  private window: BrowserWindow | null = null
  private chain: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: LabelPrinterDeps) {}

  /** Impressões são serializadas: uma etiqueta por vez, na ordem de chegada. */
  async print(
    payload: LabelPayload,
    options: { deviceName: string; silent: boolean }
  ): Promise<PrintOutcome> {
    const run = this.chain.then(
      () => this.doPrint(payload, options),
      () => this.doPrint(payload, options)
    )
    this.chain = run.catch(() => undefined)
    return run
  }

  private async doPrint(
    payload: LabelPayload,
    options: { deviceName: string; silent: boolean }
  ): Promise<PrintOutcome> {
    let fit: LabelFitResult | null = null
    try {
      const window = await this.ensureWindow()
      window.setContentSize(
        Math.max(1, Math.ceil(mmToPx(payload.widthMm))),
        Math.max(1, Math.ceil(mmToPx(payload.heightMm)))
      )

      fit = (await window.webContents.executeJavaScript(
        `window.__renderLabel(${JSON.stringify(payload)})`,
        true
      )) as LabelFitResult

      if (fit?.truncated) {
        this.deps.logger.warn('Nome não caberia na etiqueta e foi recortado', {
          fullName: payload.fullName
        })
      }

      const outcome = await this.send(window, payload, options)
      return { ...outcome, fit }
    } catch (error) {
      const reason = (error as Error).message || 'Erro desconhecido ao preparar a etiqueta'
      this.deps.logger.error('Falha ao preparar/enviar a etiqueta', error)
      return { ok: false, reason, fit }
    }
  }

  private send(
    window: BrowserWindow,
    payload: LabelPayload,
    options: { deviceName: string; silent: boolean }
  ): Promise<{ ok: boolean; reason: string | null }> {
    return new Promise((resolve) => {
      let settled = false
      const finish = (ok: boolean, reason: string | null): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ ok, reason })
      }

      const timer = setTimeout(
        () => finish(false, 'Tempo esgotado ao enviar para a impressora'),
        PRINT_TIMEOUT_MS
      )

      try {
        window.webContents.print(
          {
            silent: options.silent,
            deviceName: options.deviceName,
            printBackground: true,
            color: false,
            margins: { marginType: 'none' },
            // O tamanho precisa casar com o @page da etiqueta, senão o
            // Chromium reescala a página.
            pageSize: {
              width: mmToMicrons(payload.widthMm),
              height: mmToMicrons(payload.heightMm)
            },
            landscape: false,
            copies: 1,
            scaleFactor: 100,
            pagesPerSheet: 1,
            collate: false
          },
          (success, failureReason) => {
            if (success) {
              finish(true, null)
              return
            }
            // "cancelled" aparece quando o operador fecha o diálogo do Windows
            // (modo não silencioso).
            finish(
              false,
              failureReason === 'cancelled'
                ? 'Impressão cancelada no diálogo do Windows'
                : failureReason || 'O Windows recusou o trabalho de impressão'
            )
          }
        )
      } catch (error) {
        finish(false, (error as Error).message || 'Não foi possível acionar a impressão')
      }
    })
  }

  private async ensureWindow(): Promise<BrowserWindow> {
    if (this.window && !this.window.isDestroyed()) return this.window

    const window = new BrowserWindow({
      show: false,
      frame: false,
      useContentSize: true,
      width: 400,
      height: 200,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false
      }
    })
    window.setMenuBarVisibility(false)

    const url = this.deps.labelUrl()
    if (url.startsWith('http')) await window.loadURL(url)
    else await window.loadFile(url)

    // Garante que o script da etiqueta registrou o renderizador.
    const ready = (await window.webContents.executeJavaScript(
      'window.__labelReady === true',
      true
    )) as boolean
    if (!ready) throw new Error('A página da etiqueta não carregou corretamente')

    window.on('closed', () => {
      this.window = null
    })
    this.window = window
    return window
  }

  destroy(): void {
    if (this.window && !this.window.isDestroyed()) this.window.destroy()
    this.window = null
  }
}

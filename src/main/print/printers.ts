/**
 * Enumeração e diagnóstico das impressoras instaladas no Windows.
 *
 * O diagnóstico é *best-effort*: serve para avisar o operador antes de enviar,
 * mas nunca decide sozinho. Se a consulta falhar, o envio continua — perder uma
 * etiqueta é melhor do que travar a fila do balcão por um diagnóstico incerto.
 */

import { spawn } from 'node:child_process'
import type { BrowserWindow } from 'electron'

import type { PrinterHealth, PrinterInfo } from '@shared/types'

const HEALTH_TIMEOUT_MS = 5_000
const DEFAULT_PRINTER_TIMEOUT_MS = 1_500

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))
  ])
}

export async function listPrinters(window: BrowserWindow): Promise<PrinterInfo[]> {
  // A lista vem do Electron e é instantânea. A marcação de "padrão do Windows"
  // depende do PowerShell, então tem prazo curto: saber qual é a padrão não
  // vale segurar a lista na tela.
  const [printers, defaultName] = await Promise.all([
    window.webContents.getPrintersAsync(),
    withTimeout(getDefaultPrinterName(), DEFAULT_PRINTER_TIMEOUT_MS)
  ])

  return printers
    .map((printer) => ({
      name: printer.name,
      displayName: printer.displayName || printer.name,
      description: printer.description ?? '',
      isDefault: defaultName != null && printer.name === defaultName
    }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR'))
}

/**
 * O Electron não expõe mais qual é a impressora padrão do Windows; perguntamos
 * ao próprio sistema. Usado só na tela de configurações, nunca no cadastro.
 */
async function getDefaultPrinterName(): Promise<string | null> {
  const script = [
    `$ErrorActionPreference='Stop'`,
    `$d = Get-CimInstance -ClassName Win32_Printer | Where-Object { $_.Default } | Select-Object -First 1`,
    `if ($d) { Write-Output $d.Name }`
  ].join('; ')
  const output = await runPowerShell(script, {})
  return output?.trim() ? output.trim() : null
}

/** Códigos de Win32_Printer.DetectedErrorState. */
const ERROR_STATE: Record<number, PrinterHealth> = {
  3: { level: 'warning', message: 'Papel acabando' },
  4: { level: 'error', message: 'Sem papel' },
  5: { level: 'warning', message: 'Ribbon/toner acabando' },
  6: { level: 'error', message: 'Sem ribbon/toner' },
  7: { level: 'error', message: 'Tampa aberta' },
  8: { level: 'error', message: 'Papel preso' },
  9: { level: 'error', message: 'Impressora offline — verifique cabo e energia' },
  10: { level: 'warning', message: 'A impressora pediu manutenção' },
  11: { level: 'warning', message: 'Bandeja de saída cheia' }
}

/** Códigos de Win32_Printer.PrinterStatus. */
const PRINTER_STATUS: Record<number, PrinterHealth> = {
  6: { level: 'error', message: 'Impressão parada na impressora' },
  7: { level: 'error', message: 'Impressora offline — verifique cabo e energia' }
}

interface Probe {
  found: boolean
  status?: number
  offline?: boolean
  errorState?: number
}

export async function getPrinterHealth(name: string): Promise<PrinterHealth> {
  if (!name.trim()) {
    return { level: 'error', message: 'Nenhuma impressora configurada' }
  }

  const script = [
    `$ErrorActionPreference='Stop'`,
    `$p = Get-CimInstance -ClassName Win32_Printer | Where-Object { $_.Name -eq $env:CRED_PRINTER } | Select-Object -First 1`,
    `if (-not $p) { Write-Output '{"found":false}'; exit 0 }`,
    `[pscustomobject]@{ found=$true; status=[int]$p.PrinterStatus; offline=[bool]$p.WorkOffline; errorState=[int]$p.DetectedErrorState } | ConvertTo-Json -Compress`
  ].join('; ')

  // O nome vai por variável de ambiente: nada é interpolado no script, então
  // não há como um nome de impressora virar comando.
  const output = await runPowerShell(script, { CRED_PRINTER: name })
  if (output == null) return { level: 'unknown', message: 'Estado da impressora não verificado' }

  let probe: Probe
  try {
    probe = JSON.parse(output) as Probe
  } catch {
    return { level: 'unknown', message: 'Estado da impressora não verificado' }
  }

  if (!probe.found) {
    return {
      level: 'error',
      message: 'Impressora não encontrada no Windows — confirme o nome em Configurações'
    }
  }
  if (probe.offline) {
    return { level: 'error', message: 'Impressora offline — verifique cabo e energia' }
  }

  const byError = probe.errorState != null ? ERROR_STATE[probe.errorState] : undefined
  if (byError) return byError

  const byStatus = probe.status != null ? PRINTER_STATUS[probe.status] : undefined
  if (byStatus) return byStatus

  return { level: 'ok', message: 'Impressora pronta' }
}

function runPowerShell(script: string, env: Record<string, string>): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false
    const done = (value: string | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }

    const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, ...env }
    })

    const timer = setTimeout(() => {
      child.kill()
      done(null)
    }, HEALTH_TIMEOUT_MS)

    let out = ''
    child.stdout.on('data', (chunk) => {
      out += String(chunk)
    })
    child.on('error', () => done(null))
    child.on('close', (code) => done(code === 0 ? out.trim() : null))
  })
}

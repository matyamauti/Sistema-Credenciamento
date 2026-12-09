import { appendFileSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { localDay } from '@shared/time'

export interface Logger {
  info(message: string, meta?: unknown): void
  warn(message: string, meta?: unknown): void
  error(message: string, meta?: unknown): void
  readonly file: string
}

const RETENTION_DAYS = 7

function describe(meta: unknown): string {
  if (meta === undefined) return ''
  if (meta instanceof Error) return ` | ${meta.name}: ${meta.message}`
  if (typeof meta === 'string') return ` | ${meta}`
  try {
    return ` | ${JSON.stringify(meta)}`
  } catch {
    return ' | [meta não serializável]'
  }
}

/**
 * Log em arquivo, append síncrono. O volume é baixo (algumas linhas por
 * cadastro) e a escrita síncrona garante que o último evento antes de um
 * encerramento abrupto esteja no disco — é o que permite diagnosticar o
 * evento depois.
 */
export function createLogger(dir: string): Logger {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `app-${localDay(new Date())}.log`)
  purgeOld(dir)

  const write = (level: string, message: string, meta?: unknown): void => {
    const line = `${new Date().toISOString()} [${level}] ${message}${describe(meta)}\n`
    try {
      appendFileSync(file, line, 'utf8')
    } catch {
      // Falha ao escrever log nunca derruba o aplicativo.
    }
    const consoleLine = line.trimEnd()
    if (level === 'ERROR') console.error(consoleLine)
    else if (level === 'WARN') console.warn(consoleLine)
    else console.log(consoleLine)
  }

  return {
    file,
    info: (message, meta) => write('INFO', message, meta),
    warn: (message, meta) => write('WARN', message, meta),
    error: (message, meta) => write('ERROR', message, meta)
  }
}

function purgeOld(dir: string): void {
  const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000
  try {
    for (const name of readdirSync(dir)) {
      if (!name.startsWith('app-') || !name.endsWith('.log')) continue
      const path = join(dir, name)
      if (statSync(path).mtimeMs < cutoff) rmSync(path, { force: true })
    }
  } catch {
    // Pasta recém-criada ou inacessível: nada a limpar.
  }
}

export const silentLogger: Logger = {
  file: '',
  info: () => {},
  warn: () => {},
  error: () => {}
}

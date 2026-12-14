/** Registro dos canais de IPC. Toda escrita passa por aqui. */

import { copyFileSync, existsSync, rmSync, statSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { basename, extname, join } from 'node:path'
import {
  app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent, type WebContents
} from 'electron'

import { CH, type AppInfo, type SettingsUnlockResult, type ViewSettings } from '@shared/ipc'
import { enderecosParaBalcao, generatePairingCode } from '@shared/sync'
import type { AppSettings, ParticipantInput, RegisterOptions } from '@shared/types'

import type { AppCore } from './core'
import * as countersRepo from './db/repositories/counters'
import * as participantsRepo from './db/repositories/participants'
import * as printJobs from './db/repositories/printJobs'
import { discoverServers } from './network/discovery'
import { ensureDir } from './util/paths'
import { getPrinterHealth, listPrinters } from './print/printers'

const BACKGROUND_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp']
export const SETTINGS_PIN = '5603'
const SETTINGS_PIN_ATTEMPTS = 5
const SETTINGS_PIN_PAUSE_MS = 30_000

export function registerIpc(core: AppCore, getWindow: () => BrowserWindow | null): void {
  /**
   * Tokens de cadastro em voo. É a primeira das três barreiras contra clique
   * repetido: a segunda é o próprio token no banco e a terceira o UNIQUE.
   */
  const inFlight = new Set<string>()
  let authorizedSender: WebContents | null = null
  let failedAttempts = 0
  let blockedUntil = 0

  function isMainWindow(event: IpcMainInvokeEvent): boolean {
    return event.sender === getWindow()?.webContents && event.senderFrame === event.sender.mainFrame
  }

  function lockSettings(): void {
    authorizedSender?.off('did-start-navigation', lockSettings)
    authorizedSender = null
  }

  /**
   * Portão único das áreas restritas. O desbloqueio vale por sessão: o PIN
   * abre Painel, Consulta e Configurações e só fecha quando a interface volta
   * à tela de cadastro (ou a janela navega).
   */
  function requireSettingsAccess(event: IpcMainInvokeEvent): void {
    if (!isMainWindow(event) || event.sender !== authorizedSender) {
      throw new Error('Desbloqueie esta área com o PIN.')
    }
  }

  function handleSettings<Args extends unknown[], Result>(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: Args) => Result
  ): void {
    ipcMain.handle(channel, (event, ...args: Args) => {
      requireSettingsAccess(event)
      return handler(event, ...args)
    })
  }

  ipcMain.handle(CH.viewSettings, (): ViewSettings => {
    const { role, eventName, scrimOpacity } = core.settings()
    // `core.counterName` já aplica o nome do notebook quando ninguém batizou
    // a máquina: o painel nunca mostra um cartão sem nome.
    return { role, counterName: core.counterName, eventName, scrimOpacity }
  })

  ipcMain.handle(CH.settingsUnlock, (event, pin: unknown): SettingsUnlockResult => {
    if (!isMainWindow(event)) return { ok: false, message: 'Abra Configurações na janela principal.' }
    const now = Date.now()
    if (now < blockedUntil) {
      const seconds = Math.ceil((blockedUntil - now) / 1000)
      return { ok: false, message: `Muitas tentativas. Tente novamente em ${seconds} s.` }
    }

    if (pin !== SETTINGS_PIN) {
      failedAttempts += 1
      if (failedAttempts >= SETTINGS_PIN_ATTEMPTS) {
        failedAttempts = 0
        blockedUntil = now + SETTINGS_PIN_PAUSE_MS
        return { ok: false, message: 'Muitas tentativas. Tente novamente em 30 s.' }
      }
      return { ok: false, message: 'PIN incorreto. Tente novamente.' }
    }

    failedAttempts = 0
    lockSettings()
    authorizedSender = event.sender
    event.sender.once('did-start-navigation', lockSettings)
    return { ok: true, settings: core.settings() }
  })

  ipcMain.handle(CH.settingsLock, (event) => {
    if (isMainWindow(event)) lockSettings()
  })

  ipcMain.handle(
    CH.register,
    (_event, input: ParticipantInput, options: RegisterOptions) => {
      const token = options?.requestToken ?? ''
      if (token && inFlight.has(token)) {
        const existing = participantsRepo.findByRequestToken(core.db, token)
        if (existing) return { kind: 'already-registered', participant: existing }
        return { kind: 'invalid', errors: { firstName: 'Cadastro em andamento' } }
      }
      if (token) inFlight.add(token)
      try {
        return core.registerParticipant(input, options)
      } finally {
        if (token) inFlight.delete(token)
      }
    }
  )

  // Corrigir e remover são operações da Consulta, que fica atrás do PIN: o
  // gate no processo principal é o que torna o pedido da interface real.
  handleSettings(CH.update, (_event, id: number, input: ParticipantInput, badgeName: unknown) =>
    core.updateParticipantData(id, input, typeof badgeName === 'string' ? badgeName : undefined)
  )

  handleSettings(CH.removeParticipant, (_event, id: number) => core.removeParticipant(id))

  ipcMain.handle(CH.search, (_event, query: string) =>
    participantsRepo.search(core.db, query ?? '')
  )

  ipcMain.handle(CH.recent, (_event, limit: number, origin?: string | null) =>
    participantsRepo.recent(core.db, Math.min(Math.max(limit ?? 20, 1), 500), origin)
  )

  ipcMain.handle(CH.get, (_event, id: number) => participantsRepo.findById(core.db, id))

  ipcMain.handle(CH.history, (_event, id: number) => printJobs.byParticipant(core.db, id))

  ipcMain.handle(CH.reprint, (_event, participantId: number) => core.reprint(participantId))
  handleSettings(CH.printTest, () => core.printTest())

  handleSettings(CH.listPrinters, async () => {
    const window = getWindow()
    if (!window) return []
    return listPrinters(window)
  })

  handleSettings(CH.printerHealth, (_event, name: string) =>
    getPrinterHealth(name ?? core.settings().printerName)
  )

  handleSettings(CH.settingsGet, () => core.settings())

  handleSettings(CH.settingsSave, (_event, patch: Partial<AppSettings>) => {
    const safe = { ...patch }
    // A pasta da planilha e a imagem de fundo têm fluxos próprios.
    delete safe.backgroundImage
    if (safe.excelDir) ensureDir(safe.excelDir)
    return core.applySettings(safe)
  })

  handleSettings(CH.chooseExcelDir, async (event) => {
    const window = getWindow()
    const result = await dialog.showOpenDialog(window ?? undefined!, {
      title: 'Escolher a pasta da planilha',
      defaultPath: core.settings().excelDir,
      buttonLabel: 'Usar esta pasta',
      properties: ['openDirectory', 'createDirectory']
    })
    requireSettingsAccess(event)
    const escolhida = result.filePaths[0]
    if (result.canceled || !escolhida) return core.settings()
    ensureDir(escolhida)
    return core.applySettings({ excelDir: escolhida })
  })

  handleSettings(CH.chooseBackground, async (event) => {
    const window = getWindow()
    const result = await dialog.showOpenDialog(window ?? undefined!, {
      title: 'Escolher imagem de fundo da tela de cadastro',
      properties: ['openFile'],
      filters: [{ name: 'Imagens', extensions: ['jpg', 'jpeg', 'png', 'webp'] }]
    })
    requireSettingsAccess(event)
    if (result.canceled || result.filePaths.length === 0) return core.settings()

    const source = result.filePaths[0] as string
    const extension = extname(source).toLowerCase()
    if (!BACKGROUND_EXTENSIONS.includes(extension)) return core.settings()

    // A imagem é copiada para a pasta de dados: sobrevive à atualização do
    // aplicativo e não quebra se o arquivo original for movido.
    const target = join(core.paths.assetsDir, `background${extension}`)
    removeExistingBackgrounds(core.paths.assetsDir, basename(target))
    copyFileSync(source, target)
    core.logger.info('Imagem de fundo definida', { from: source, to: target })
    return core.applySettings({ backgroundImage: basename(target) })
  })

  handleSettings(CH.removeBackground, () => {
    removeExistingBackgrounds(core.paths.assetsDir, null)
    return core.applySettings({ backgroundImage: null })
  })

  ipcMain.handle(CH.backgroundUrl, () => {
    const name = core.settings().backgroundImage
    if (!name) return null
    const file = join(core.paths.assetsDir, name)
    if (!existsSync(file)) return null
    // A versão força o recarregamento quando a imagem é trocada.
    const version = Math.round(statSync(file).mtimeMs)
    return `cred-asset://assets/${encodeURIComponent(name)}?v=${version}`
  })

  ipcMain.handle(CH.excelSyncNow, () => core.syncExcelNow())
  handleSettings(CH.excelVerify, () => core.verifyExcel())
  handleSettings(CH.excelRegenerate, () => core.regenerateExcel())
  handleSettings(CH.exportCsv, () => core.exportCsv())

  handleSettings(CH.openExcel, async () => {
    const file = core.excelPath()
    if (!existsSync(file)) return null
    await shell.openPath(file)
    return file
  })

  handleSettings(CH.openExcelFolder, async () => {
    await shell.openPath(ensureDir(core.settings().excelDir))
  })

  handleSettings(CH.openDataFolder, async () => {
    await shell.openPath(core.paths.userData)
  })

  handleSettings(CH.openLog, async () => {
    if (core.logger.file && existsSync(core.logger.file)) {
      await shell.openPath(core.logger.file)
      return
    }
    await shell.openPath(core.paths.logsDir)
  })

  handleSettings(CH.netDiscover, () => discoverServers(core.logger))

  handleSettings(CH.netTest, (_event, address: string) =>
    core.syncWorker.testConnection(address)
  )

  ipcMain.handle(CH.netServerState, () => core.centralServer.status)

  handleSettings(CH.netSyncNow, () => core.syncWorker.drain())

  handleSettings(CH.netNewPairingCode, () =>
    core.applySettings({ pairingCode: generatePairingCode() })
  )

  ipcMain.handle(CH.netCounters, () => countersRepo.list(core.db))

  ipcMain.handle(CH.netDisconnect, () => core.disconnectFromCentral())

  ipcMain.handle(CH.netForgetCounter, (_event, name: string) => core.forgetCounter(name))

  ipcMain.handle(CH.inviteesStatus, () => core.inviteeStatus())

  ipcMain.handle(CH.inviteesPreview, (_event, file: string) => core.previewInviteeFile(file))

  ipcMain.handle(CH.inviteesChoose, async () => {
    const window = getWindow()
    const result = await dialog.showOpenDialog(window ?? undefined!, {
      title: 'Escolher a lista de inscritos',
      buttonLabel: 'Ler lista',
      properties: ['openFile'],
      filters: [
        { name: 'Listas de inscritos', extensions: ['xlsx', 'xlsm', 'csv', 'pdf'] },
        { name: 'Planilhas', extensions: ['xlsx', 'xlsm', 'csv'] },
        { name: 'PDF', extensions: ['pdf'] }
      ]
    })
    const escolhido = result.filePaths[0]
    if (result.canceled || !escolhido) return null
    return core.previewInviteeFile(escolhido)
  })

  ipcMain.handle(CH.inviteesImport, (_event, file: string, modo: unknown, empresa: unknown) =>
    core.importInviteeFile(
      file,
      modo === 'adicionar' ? 'adicionar' : 'substituir',
      typeof empresa === 'string' ? empresa : ''
    )
  )

  ipcMain.handle(CH.inviteesClear, () => {
    core.clearInvitees()
    return core.inviteeStatus()
  })

  ipcMain.handle(CH.inviteesSearch, (_event, term: string) => core.searchInvitees(term))

  ipcMain.handle(CH.inviteesByTicket, (_event, codigo: string) => core.inviteeByTicket(codigo))

  // Endereços desta máquina, para ditar ao operador do balcão quando a
  // descoberta automática não funcionar na rede do local.
  ipcMain.handle(CH.netLocalAddresses, () =>
    enderecosParaBalcao(networkInterfaces(), core.settings().serverPort)
  )

  ipcMain.handle(CH.status, () => core.status())

  handleSettings(CH.appInfo, (): AppInfo => ({
    version: app.getVersion(),
    dataDir: core.paths.userData,
    logFile: core.logger.file,
    machineName: core.machine,
    defaultExcelDir: core.paths.defaultExcelDir
  }))
}

function removeExistingBackgrounds(assetsDir: string, keep: string | null): void {
  for (const extension of BACKGROUND_EXTENSIONS) {
    const name = `background${extension}`
    if (keep && name === keep) continue
    const file = join(assetsDir, name)
    try {
      if (existsSync(file)) rmSync(file, { force: true })
    } catch {
      // Arquivo em uso: a próxima troca resolve.
    }
  }
}

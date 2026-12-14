/**
 * Ponte única entre renderer e processo principal.
 *
 * O renderer não tem Node nem acesso ao sistema de arquivos: só pode chamar os
 * canais listados aqui.
 */

import { contextBridge, ipcRenderer, webUtils } from 'electron'

import { CH, type RendererApi } from '@shared/ipc'
import type { AppStatus, StepEvent } from '@shared/types'

const api: RendererApi = {
  register: (input, options) => ipcRenderer.invoke(CH.register, input, options),
  update: (id, input, badgeName) => ipcRenderer.invoke(CH.update, id, input, badgeName),
  removeParticipant: (id) => ipcRenderer.invoke(CH.removeParticipant, id),
  search: (query) => ipcRenderer.invoke(CH.search, query),
  recent: (limit, origin) => ipcRenderer.invoke(CH.recent, limit, origin),
  get: (id) => ipcRenderer.invoke(CH.get, id),
  history: (id) => ipcRenderer.invoke(CH.history, id),

  reprint: (participantId) => ipcRenderer.invoke(CH.reprint, participantId),
  printTest: () => ipcRenderer.invoke(CH.printTest),
  listPrinters: () => ipcRenderer.invoke(CH.listPrinters),
  printerHealth: (name) => ipcRenderer.invoke(CH.printerHealth, name),

  getViewSettings: () => ipcRenderer.invoke(CH.viewSettings),
  getSettings: () => ipcRenderer.invoke(CH.settingsGet),
  unlockSettings: (pin) => ipcRenderer.invoke(CH.settingsUnlock, pin),
  lockSettings: () => ipcRenderer.invoke(CH.settingsLock),
  saveSettings: (patch) => ipcRenderer.invoke(CH.settingsSave, patch),
  chooseExcelDir: () => ipcRenderer.invoke(CH.chooseExcelDir),
  chooseBackground: () => ipcRenderer.invoke(CH.chooseBackground),
  removeBackground: () => ipcRenderer.invoke(CH.removeBackground),
  backgroundUrl: () => ipcRenderer.invoke(CH.backgroundUrl),

  excelSyncNow: () => ipcRenderer.invoke(CH.excelSyncNow),
  excelVerify: () => ipcRenderer.invoke(CH.excelVerify),
  excelRegenerate: () => ipcRenderer.invoke(CH.excelRegenerate),
  exportCsv: () => ipcRenderer.invoke(CH.exportCsv),

  openExcel: () => ipcRenderer.invoke(CH.openExcel),
  openExcelFolder: () => ipcRenderer.invoke(CH.openExcelFolder),
  openDataFolder: () => ipcRenderer.invoke(CH.openDataFolder),
  openLog: () => ipcRenderer.invoke(CH.openLog),

  discoverServers: () => ipcRenderer.invoke(CH.netDiscover),
  testServer: (address) => ipcRenderer.invoke(CH.netTest, address),
  serverState: () => ipcRenderer.invoke(CH.netServerState),
  syncNow: () => ipcRenderer.invoke(CH.netSyncNow),
  newPairingCode: () => ipcRenderer.invoke(CH.netNewPairingCode),
  counters: () => ipcRenderer.invoke(CH.netCounters),
  disconnectFromCentral: () => ipcRenderer.invoke(CH.netDisconnect),
  forgetCounter: (name) => ipcRenderer.invoke(CH.netForgetCounter, name),

  // O renderer não enxerga o sistema de arquivos; só o preload sabe traduzir
  // um arquivo arrastado em caminho de disco.
  pathForDroppedFile: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },

  inviteeStatus: () => ipcRenderer.invoke(CH.inviteesStatus),
  previewInvitees: (file) => ipcRenderer.invoke(CH.inviteesPreview, file),
  chooseInviteeFile: () => ipcRenderer.invoke(CH.inviteesChoose),
  importInvitees: (file, modo, empresa) =>
    ipcRenderer.invoke(CH.inviteesImport, file, modo, empresa),
  clearInvitees: () => ipcRenderer.invoke(CH.inviteesClear),
  searchInvitees: (term) => ipcRenderer.invoke(CH.inviteesSearch, term),
  inviteeByTicket: (codigo) => ipcRenderer.invoke(CH.inviteesByTicket, codigo),
  localAddresses: () => ipcRenderer.invoke(CH.netLocalAddresses),

  getStatus: () => ipcRenderer.invoke(CH.status),
  getAppInfo: () => ipcRenderer.invoke(CH.appInfo),

  onStatus: (listener) => {
    const handler = (_event: unknown, status: AppStatus): void => listener(status)
    ipcRenderer.on(CH.evStatus, handler)
    return () => ipcRenderer.removeListener(CH.evStatus, handler)
  },

  onStep: (listener) => {
    const handler = (_event: unknown, step: StepEvent): void => listener(step)
    ipcRenderer.on(CH.evStep, handler)
    return () => ipcRenderer.removeListener(CH.evStep, handler)
  }
}

contextBridge.exposeInMainWorld('api', api)

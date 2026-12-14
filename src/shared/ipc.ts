/** Contrato de IPC: nomes de canais e a superficie exposta em `window.api`. */

import type {
  AppSettings,
  AppStatus,
  CounterStatus,
  CsvExportReport,
  ExcelSyncReport,
  Participant,
  ParticipantInput,
  PrintAttempt,
  PrintJobSummary,
  PrinterHealth,
  PrinterInfo,
  RegenerateReport,
  RegisterOptions,
  RegisterResult,
  StepEvent,
  SyncStatus
} from './types'
import type { DiscoveredServer } from './sync'
import type {
  ImportMode,
  ImportPreview,
  ImportResult,
  BuscaPorIngresso,
  Invitee,
  InviteeStatus
} from './invitees'

/** Estado do servidor da Central, para a tela de configurações. */
export interface ServerState {
  running: boolean
  port: number
  error: string | null
}

/**
 * O que a interface precisa saber sem o PIN: papel, nome desta máquina (para
 * identificar o que foi cadastrado aqui) e a aparência da tela de cadastro.
 */
export type ViewSettings = Pick<
  AppSettings,
  'role' | 'counterName' | 'eventName' | 'scrimOpacity'
>

export type SettingsUnlockResult =
  | { ok: true; settings: AppSettings }
  | { ok: false; message: string }

export const CH = {
  register: 'registration:register',
  update: 'registration:update',
  removeParticipant: 'registration:remove',
  search: 'registration:search',
  recent: 'registration:recent',
  get: 'registration:get',
  history: 'registration:history',

  reprint: 'print:reprint',
  printTest: 'print:test',
  listPrinters: 'print:list-printers',
  printerHealth: 'print:printer-health',

  viewSettings: 'settings:view',
  settingsGet: 'settings:get',
  settingsUnlock: 'settings:unlock',
  settingsLock: 'settings:lock',
  settingsSave: 'settings:save',
  chooseExcelDir: 'settings:choose-excel-dir',
  chooseBackground: 'settings:choose-background',
  removeBackground: 'settings:remove-background',
  backgroundUrl: 'settings:background-url',

  excelSyncNow: 'excel:sync-now',
  excelVerify: 'excel:verify',
  excelRegenerate: 'excel:regenerate',
  exportCsv: 'excel:export-csv',

  openExcel: 'shell:open-excel',
  openExcelFolder: 'shell:open-excel-folder',
  openDataFolder: 'shell:open-data-folder',
  openLog: 'shell:open-log',

  netDiscover: 'net:discover',
  netTest: 'net:test',
  netServerState: 'net:server-state',
  netSyncNow: 'net:sync-now',
  netNewPairingCode: 'net:new-pairing-code',
  netCounters: 'net:counters',
  netDisconnect: 'net:disconnect',
  netForgetCounter: 'net:forget-counter',

  inviteesStatus: 'invitees:status',
  inviteesPreview: 'invitees:preview',
  inviteesImport: 'invitees:import',
  inviteesChoose: 'invitees:choose',
  inviteesClear: 'invitees:clear',
  inviteesSearch: 'invitees:search',
  inviteesByTicket: 'invitees:byTicket',
  netLocalAddresses: 'net:local-addresses',

  status: 'app:status',
  appInfo: 'app:info',

  evStatus: 'app:status-changed',
  evStep: 'registration:step'
} as const

export interface AppInfo {
  version: string
  dataDir: string
  logFile: string
  machineName: string
  /** Pasta local sugerida para a planilha, fora de qualquer nuvem. */
  defaultExcelDir: string
}

export interface RendererApi {
  register(input: ParticipantInput, options: RegisterOptions): Promise<RegisterResult>
  update(id: number, input: ParticipantInput, badgeName?: string): Promise<RegisterResult>
  removeParticipant(id: number): Promise<boolean>
  search(query: string): Promise<Participant[]>
  recent(limit: number, origin?: string | null): Promise<Participant[]>
  get(id: number): Promise<Participant | null>
  history(id: number): Promise<PrintJobSummary[]>

  reprint(participantId: number): Promise<PrintAttempt>
  printTest(): Promise<PrintAttempt>
  listPrinters(): Promise<PrinterInfo[]>
  printerHealth(name: string): Promise<PrinterHealth>

  getViewSettings(): Promise<ViewSettings>
  getSettings(): Promise<AppSettings>
  unlockSettings(pin: string): Promise<SettingsUnlockResult>
  lockSettings(): Promise<void>
  saveSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  chooseExcelDir(): Promise<AppSettings>
  chooseBackground(): Promise<AppSettings>
  removeBackground(): Promise<AppSettings>
  backgroundUrl(): Promise<string | null>

  excelSyncNow(): Promise<ExcelSyncReport>
  excelVerify(): Promise<ExcelSyncReport>
  excelRegenerate(): Promise<RegenerateReport>
  exportCsv(): Promise<CsvExportReport>

  openExcel(): Promise<string | null>
  openExcelFolder(): Promise<void>
  openDataFolder(): Promise<void>
  openLog(): Promise<void>

  discoverServers(): Promise<DiscoveredServer[]>
  testServer(address: string): Promise<{ ok: boolean; message: string }>
  serverState(): Promise<ServerState>
  syncNow(): Promise<SyncStatus>
  newPairingCode(): Promise<AppSettings>
  counters(): Promise<CounterStatus[]>
  disconnectFromCentral(): Promise<{ ok: boolean; message: string }>
  forgetCounter(name: string): Promise<boolean>

  /** Caminho em disco de um arquivo arrastado para a janela. */
  pathForDroppedFile(file: File): string
  inviteeStatus(): Promise<InviteeStatus>
  /** Lê o arquivo e descreve o que encontrou, sem gravar. */
  previewInvitees(file: string): Promise<ImportPreview>
  /** Abre o seletor de arquivo e devolve a prévia, ou `null` se cancelado. */
  chooseInviteeFile(): Promise<ImportPreview | null>
  /**
   * `adicionar` soma à lista carregada; o padrão troca a lista inteira.
   * `empresa` entra como empresa de quem vier sem ela no arquivo.
   */
  importInvitees(file: string, modo?: ImportMode, empresa?: string): Promise<ImportResult>
  clearInvitees(): Promise<InviteeStatus>
  searchInvitees(term: string): Promise<Invitee[]>
  /** Inscrito pelo número do ingresso, com o motivo quando não acha. */
  inviteeByTicket(codigo: string): Promise<BuscaPorIngresso>
  localAddresses(): Promise<string[]>

  getStatus(): Promise<AppStatus>
  getAppInfo(): Promise<AppInfo>

  onStatus(listener: (status: AppStatus) => void): () => void
  onStep(listener: (event: StepEvent) => void): () => void
}

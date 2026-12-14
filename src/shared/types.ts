/** Tipos compartilhados entre processo principal, preload e renderer. */

export interface ParticipantInput {
  firstName: string
  lastName: string
  email: string
  phone: string
  company: string
  jobTitle: string
}

export type ParticipantField = keyof ParticipantInput

/**
 * Dados que vêm da lista de inscritos, não do teclado do operador.
 *
 * Ficam fora de `ParticipantInput` de propósito: não são campos do formulário,
 * não são validados como tal, e nem todo cadastro tem — quem chega sem estar
 * na lista é credenciado com os dois vazios, como sempre foi.
 */
export interface ParticipantExtras {
  /** Nº do ingresso como veio no arquivo, para conferência e exportação. */
  ticketCode: string
  /** Nome escolhido pela pessoa para o crachá. Vence na etiqueta. */
  badgeName: string
}

export const SEM_EXTRAS: ParticipantExtras = { ticketCode: '', badgeName: '' }

export interface Participant extends ParticipantInput, ParticipantExtras {
  id: number
  uuid: string
  createdAt: string
  updatedAt: string | null
  /** Linha ocupada na planilha, quando ja sincronizado. */
  excelRow: number | null
  excelPending: boolean
  lastPrint: PrintJobSummary | null
  /** Balcão de origem. `null` significa que o cadastro foi feito aqui. */
  origin: string | null
  /** Ainda não replicado para a Central (só faz sentido no papel Balcão). */
  syncPending: boolean
}

/** Papel da máquina na rede do evento. */
export type AppRole = 'balcao' | 'central'

export interface PrintJobSummary {
  id: number
  kind: PrintKind
  status: PrintStatus
  failureReason: string | null
  createdAt: string
}

export type PrintKind = 'first' | 'reprint' | 'test'

/**
 * `sent` significa "aceito pela fila de impressao do Windows", nunca
 * "etiqueta impressa fisicamente". `unconfirmed` e um trabalho que ficou
 * pendente quando o aplicativo foi encerrado antes da confirmacao.
 */
export type PrintStatus = 'queued' | 'sent' | 'failed' | 'unconfirmed'

export type FieldErrors = Partial<Record<ParticipantField, string>>

export class ValidationFailure extends Error {
  constructor(public readonly errors: FieldErrors) {
    super('Dados invalidos')
    this.name = 'ValidationFailure'
  }
}

export interface RegisterOptions {
  /** Token gerado pelo renderer por tentativa; garante idempotencia do clique. */
  requestToken: string
  /** `true` quando o operador escolheu "Cadastrar mesmo assim". */
  force?: boolean
  /** Ingresso e nome de crachá, quando a pessoa veio da lista de inscritos. */
  extras?: ParticipantExtras
}

/**
 * Por que o cadastro foi apontado como repetido. O ingresso é verificado
 * primeiro: é identidade de verdade, enquanto o e-mail pode estar vazio.
 */
export type DuplicateReason = 'ingresso' | 'email'

export type RegisterResult =
  | { kind: 'created'; participant: Participant }
  /** Mesmo requestToken reenviado: devolve o registro ja criado, sem duplicar. */
  | { kind: 'already-registered'; participant: Participant }
  | { kind: 'duplicate'; existing: Participant; reason: DuplicateReason }
  | { kind: 'invalid'; errors: FieldErrors }

/** Progresso das etapas assincronas de um cadastro, enviado do main ao renderer. */
export interface StepEvent {
  uuid: string
  step: 'excel' | 'print'
  status: 'running' | 'ok' | 'pending' | 'failed'
  message?: string
}

export interface AppStatus {
  excelPending: number
  unconfirmedPrints: number
  totalRegistered: number
  registeredToday: number
  /**
   * Cadastros feitos nesta máquina (origem própria, não recebidos pela rede).
   * Na Central é o que separa o atendimento dela do que vem dos balcões.
   */
  registeredHere: number
  excelPath: string
  lastExcelError: string | null
  /** Estado da replicação com a Central (papel Balcão). */
  sync: SyncStatus
}

export type SyncState =
  /** Nenhuma Central configurada: a máquina opera sozinha, como antes. */
  | 'desligado'
  | 'conectado'
  | 'pendente'
  | 'erro'

export interface SyncStatus {
  state: SyncState
  /** Cadastros aguardando envio à Central. */
  pending: number
  lastError: string | null
  lastSuccessAt: string | null
  serverAddress: string
}

/**
 * Estado de um balcão visto pela Central.
 *
 * `sem-contato` cobre queda de rede, notebook suspenso e aplicativo fechado
 * sem avisar; `desconectado` é quando o balcão avisou que estava saindo.
 */
export type CounterState = 'ativo' | 'sem-contato' | 'desconectado'

/** Uma linha do painel ao vivo da Central. */
export interface CounterStatus {
  name: string
  lastSeenAt: string
  disconnectedAt: string | null
  received: number
  state: CounterState
}

export interface PrinterInfo {
  /** Nome como o Windows entende — é o que vai em `deviceName` na impressão. */
  name: string
  displayName: string
  description: string
  isDefault: boolean
}

export type PrinterHealthLevel = 'ok' | 'warning' | 'error' | 'unknown'

export interface PrinterHealth {
  level: PrinterHealthLevel
  message: string
}

export interface PrintAttempt {
  jobId: number | null
  status: PrintStatus
  /** Mensagem pronta para exibicao, em portugues. */
  message: string
}

export interface AppSettings {
  /** 'balcao' atende e replica; 'central' só recebe e consolida. */
  role: AppRole
  /** Nome deste balcão, como aparece no painel da Central. */
  counterName: string
  /** Endereço da Central, no formato `host:porta`. Vazio = autônomo. */
  serverAddress: string
  /** Código de pareamento exigido pela Central para aceitar envios. */
  pairingCode: string
  /** Porta em que a Central escuta. */
  serverPort: number

  printerName: string
  labelWidthMm: number
  labelHeightMm: number
  labelPaddingMm: number
  labelNameScale: number
  silentPrint: boolean
  excelDir: string
  eventName: string
  /** Nome do arquivo dentro da pasta de assets do app, ou null. */
  backgroundImage: string | null
  scrimOpacity: number
}

export interface LabelPayload {
  fullName: string
  company: string
  jobTitle: string
  phone?: string
  widthMm: number
  heightMm: number
  paddingMm: number
  nameScale: number
  printerOffsetXmm?: number
  /** Desenha reguas de 10 mm nas bordas (etiqueta de teste). */
  rulers?: boolean
}

export interface LabelFitResult {
  nameFontPx: number
  nameLines: number
  truncated: boolean
}

export interface ExcelSyncReport {
  appended: number
  updated: number
  pending: number
  error: string | null
  locked: boolean
}

export interface RegenerateReport {
  rows: number
  backupPath: string | null
}

export interface CsvExportReport {
  file: string
  rows: number
}

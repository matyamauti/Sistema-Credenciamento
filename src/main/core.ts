/**
 * Núcleo do processo principal: reúne banco, planilha e impressão e orquestra
 * a sequência de um cadastro.
 *
 * A ordem importa. O COMMIT do cadastro acontece primeiro e sozinho; planilha e
 * impressão são disparadas depois, em paralelo e de forma independente. Se
 * qualquer uma delas falhar, o cadastro permanece salvo — e é por isso que a
 * interface pode liberar o formulário imediatamente.
 */

import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'

import type {
  BuscaPorIngresso,
  ImportMode,
  ImportPreview,
  ImportResult,
  Invitee,
  InviteeStatus
} from '@shared/invitees'
import { normalizarIngresso } from '@shared/ingresso'
import { localDay, toLocalIso } from '@shared/time'
import type {
  AppSettings,
  AppStatus,
  CsvExportReport,
  ExcelSyncReport,
  Participant,
  ParticipantInput,
  PrintAttempt,
  RegenerateReport,
  RegisterOptions,
  RegisterResult,
  StepEvent
} from '@shared/types'

import { csvFilePath, excelBackupDir, excelFilePath, loadSettings, saveSettings } from './config'
import { writeCsv } from './excel/csv'
import { openDatabase } from './db/index'
import * as countersRepo from './db/repositories/counters'
import * as excelRows from './db/repositories/excelRows'
import * as inviteesRepo from './db/repositories/invitees'
import * as outbox from './db/repositories/outbox'
import * as participantsRepo from './db/repositories/participants'
import * as printJobs from './db/repositories/printJobs'
import * as syncOutbox from './db/repositories/syncOutbox'
import type { Db } from './db/types'
import { ExcelSyncWorker, toSheetRecord } from './excel/worker'
import { DiscoveryAnnouncer } from './network/discovery'
import { CentralServer } from './network/server'
import { SyncWorker } from './network/syncWorker'
import { LabelPrinter } from './print/labelPrinter'
import { PrintService } from './services/printing'
import { aplicarEmpresaPadrao, previewInvitees, readInvitees } from './invitees/importer'
import { register, updateParticipant } from './services/registration'
import { createLogger, type Logger } from './util/logger'
import { displayMachineName, machineName, resolvePaths, type AppPaths } from './util/paths'

export interface CoreOptions {
  labelUrl: () => string
  emitStatus: (status: AppStatus) => void
  emitStep: (event: StepEvent) => void
}

export class AppCore {
  readonly paths: AppPaths
  readonly logger: Logger
  readonly db: Db
  readonly worker: ExcelSyncWorker
  readonly labelPrinter: LabelPrinter
  readonly printService: PrintService
  readonly machine: string
  readonly syncWorker: SyncWorker
  readonly centralServer: CentralServer
  readonly announcer: DiscoveryAnnouncer

  private settingsCache: AppSettings

  constructor(private readonly options: CoreOptions) {
    this.paths = resolvePaths()
    this.logger = createLogger(this.paths.logsDir)
    this.machine = machineName()

    const opened = openDatabase(this.paths.dbFile, {
      backupDir: this.paths.dbBackupDir,
      onLog: (message) => this.logger.info(message)
    })
    this.db = opened.db
    this.settingsCache = loadSettings(this.db, this.paths.defaultExcelDir, displayMachineName())

    this.worker = new ExcelSyncWorker({
      db: this.db,
      excelPath: () => this.excelPath(),
      backupDir: () => excelBackupDir(this.settingsCache),
      logger: this.logger,
      onReport: () => this.pushStatus()
    })

    this.labelPrinter = new LabelPrinter({
      logger: this.logger,
      labelUrl: options.labelUrl
    })

    this.printService = new PrintService({
      db: this.db,
      logger: this.logger,
      settings: () => this.settingsCache,
      printer: this.labelPrinter
    })

    this.syncWorker = new SyncWorker({
      db: this.db,
      logger: this.logger,
      serverAddress: () => this.replicationTarget,
      defaultPort: () => this.settingsCache.serverPort,
      pairingCode: () => this.settingsCache.pairingCode,
      counterName: () => this.counterName
    })

    this.centralServer = new CentralServer({
      db: this.db,
      logger: this.logger,
      serverName: () => this.counterName,
      eventName: () => this.settingsCache.eventName,
      pairingCode: () => this.settingsCache.pairingCode,
      port: () => this.settingsCache.serverPort,
      onPresence: () => this.pushStatus(),
      onIngest: () => {
        // Cada lote recebido alimenta a planilha consolidada e o painel.
        this.worker.schedule(0)
        this.pushStatus()
      }
    })

    this.announcer = new DiscoveryAnnouncer({
      logger: this.logger,
      serverName: () => this.counterName,
      eventName: () => this.settingsCache.eventName,
      port: () => this.settingsCache.serverPort
    })

    this.logger.info('Aplicativo iniciado', {
      version: opened.migration.to,
      dataDir: this.paths.userData,
      machine: this.machine
    })
  }

  /**
   * Recuperação no start. Duas regras assimétricas e deliberadas:
   * pendência de planilha é re-tentada sozinha (é idempotente); impressão
   * jamais é re-tentada sozinha (gastaria etiqueta sem o operador saber).
   */
  recoverOnStartup(): void {
    const orphans = printJobs.markOrphansUnconfirmed(this.db, toLocalIso(new Date()))
    if (orphans > 0) {
      this.logger.warn(
        `${orphans} impressão(ões) sem confirmação da execução anterior — marcadas para reimpressão manual`
      )
    }

    const pending = outbox.countPending(this.db)
    if (pending > 0) {
      this.logger.info(`${pending} pendência(s) de planilha encontradas; sincronizando`)
    }
    this.worker.schedule(0)

    const porEnviar = syncOutbox.countPending(this.db)
    if (porEnviar > 0) {
      this.logger.info(`${porEnviar} cadastro(s) aguardando envio à Central`)
    }
    void this.applyRole()
  }

  settings(): AppSettings {
    return this.settingsCache
  }

  /** Nome desta máquina na rede do evento. */
  get counterName(): string {
    return this.settingsCache.counterName.trim() || displayMachineName()
  }

  /** A Central nunca replica para ninguém; só o Balcão tem alvo. */
  private get replicationTarget(): string {
    return this.settingsCache.role === 'central' ? '' : this.settingsCache.serverAddress
  }

  /** Há uma Central configurada para onde replicar? */
  private get replicating(): boolean {
    return this.replicationTarget.trim().length > 0
  }

  /** Liga ou desliga o servidor conforme o papel escolhido. */
  async applyRole(): Promise<void> {
    if (this.settingsCache.role === 'central') {
      this.syncWorker.stopHeartbeat()
      const state = await this.centralServer.start()
      if (state.error) {
        this.logger.error('Central não pôde iniciar', state.error)
      } else {
        await this.announcer.start()
      }
    } else {
      await this.announcer.stop()
      await this.centralServer.stop()
      this.syncWorker.schedule(0)
      this.syncWorker.startHeartbeat()
    }
    this.pushStatus()
  }

  applySettings(patch: Partial<AppSettings>): AppSettings {
    const antes = this.excelPath()
    const papelAntes = this.settingsCache.role
    const centralAntes = this.replicationTarget

    this.settingsCache = saveSettings(
      this.db,
      this.paths.defaultExcelDir,
      patch,
      displayMachineName()
    )
    this.logger.info('Configurações atualizadas', Object.keys(patch).join(', '))

    const depois = this.excelPath()
    if (antes !== depois) this.rebindExcelTarget(antes, depois)

    // Trocar a Central de endereço significa que a nova não conhece nada: tudo
    // precisa ser reenviado. Mesma lógica do destino da planilha.
    if (centralAntes !== this.replicationTarget && this.replicating) {
      const reenfileirados = syncOutbox.enqueueAllActive(this.db, toLocalIso(new Date()))
      this.logger.info(`Central mudou; ${reenfileirados} cadastro(s) serão reenviados`)
    }

    if (papelAntes !== this.settingsCache.role) {
      void this.applyRole()
    } else if (this.replicating) {
      this.syncWorker.schedule(0)
      // Reinicia o batimento para a Central saber do balcão imediatamente,
      // sem esperar o próximo ciclo.
      this.syncWorker.startHeartbeat()
    } else {
      this.syncWorker.stopHeartbeat()
    }

    this.pushStatus()
    return this.settingsCache
  }

  /**
   * A planilha passou a ser outro arquivo — porque mudou a pasta ou o nome do
   * evento. O mapa "uuid -> linha" apontava para o arquivo antigo, então o
   * novo precisa ser reconstruído por inteiro; sem isso ele nasceria contendo
   * apenas os cadastros feitos daqui em diante.
   *
   * O arquivo antigo não é tocado nem apagado.
   */
  private rebindExcelTarget(antes: string, depois: string): void {
    const now = toLocalIso(new Date())
    const participantes = participantsRepo.listAll(this.db)

    const rebuild = this.db.transaction(() => {
      excelRows.clear(this.db)
      for (const participante of participantes) {
        outbox.enqueue(this.db, participante.uuid, 'append', now)
      }
    })
    rebuild()

    this.logger.info(
      `Destino da planilha mudou; ${participantes.length} cadastro(s) serão regravados`,
      { antes, depois }
    )
    this.worker.schedule(0)
  }

  excelPath(): string {
    return excelFilePath(this.settingsCache, this.machine)
  }

  status(): AppStatus {
    return {
      excelPending: outbox.countPending(this.db),
      unconfirmedPrints: printJobs.countUnconfirmed(this.db),
      totalRegistered: participantsRepo.countActive(this.db),
      registeredToday: participantsRepo.countOnDay(this.db, localDay(new Date())),
      registeredHere: participantsRepo.countFromHere(this.db),
      excelPath: this.excelPath(),
      lastExcelError: this.worker.error,
      sync: this.syncWorker.status()
    }
  }

  pushStatus(): void {
    try {
      this.options.emitStatus(this.status())
    } catch (error) {
      this.logger.error('Falha ao emitir status', error)
    }
  }

  /** Cadastra e dispara planilha + impressão sem bloquear o retorno. */
  registerParticipant(input: ParticipantInput, options: RegisterOptions): RegisterResult {
    const result = register(this.db, input, options, new Date(), this.replicating)
    if (result.kind === 'created') {
      this.logger.info('Cadastro salvo', {
        uuid: result.participant.uuid,
        email: result.participant.email
      })
      this.dispatch(result.participant, 'first').catch((error: unknown) => {
        this.logger.error('Falha ao despachar planilha/impressão', error)
      })
    }
    this.pushStatus()
    return result
  }

  /** Correção de cadastro: atualiza a MESMA linha da planilha, sem reimprimir. */
  updateParticipantData(id: number, input: ParticipantInput, badgeName?: string): RegisterResult {
    const result = updateParticipant(this.db, id, input, new Date(), this.replicating, badgeName)
    if (result.kind === 'created') {
      this.logger.info('Cadastro corrigido', { uuid: result.participant.uuid })
      this.syncExcelFor(result.participant).catch((error: unknown) => {
        this.logger.error('Falha ao atualizar a planilha após correção', error)
      })
    }
    this.pushStatus()
    return result
  }

  removeParticipant(id: number): boolean {
    if (this.settingsCache.role !== 'central') {
      throw new Error('A remoção de cadastros está disponível na Central.')
    }
    if (!Number.isSafeInteger(id) || id < 1) return false

    const now = toLocalIso(new Date())
    const removed = this.db.transaction(() => {
      const participant = participantsRepo.findById(this.db, id)
      if (!participant) return false
      participantsRepo.softDelete(this.db, id, now)
      outbox.enqueue(this.db, participant.uuid, 'update', now)
      this.logger.info('Cadastro removido da Central', { uuid: participant.uuid })
      return true
    })()
    if (removed) {
      this.pushStatus()
      this.worker.schedule(0)
    }
    return removed
  }

  async reprint(participantId: number): Promise<PrintAttempt> {
    const participant = participantsRepo.findById(this.db, participantId)
    if (!participant) {
      return { jobId: null, status: 'failed', message: 'Cadastro não encontrado' }
    }
    const attempt = await this.printService.printForParticipant(participant, 'reprint')
    this.emitStep(participant.uuid, 'print', attempt.status === 'sent' ? 'ok' : 'failed', attempt.message)
    this.pushStatus()
    return attempt
  }

  async printTest(): Promise<PrintAttempt> {
    const attempt = await this.printService.printTest()
    this.pushStatus()
    return attempt
  }

  async syncExcelNow(): Promise<ExcelSyncReport> {
    const report = await this.worker.drain()
    this.pushStatus()
    return report
  }

  async verifyExcel(): Promise<ExcelSyncReport> {
    const report = await this.worker.verify()
    this.pushStatus()
    return report
  }

  async regenerateExcel(): Promise<RegenerateReport> {
    const report = await this.worker.regenerateAll()
    this.pushStatus()
    return report
  }

  /**
   * CSV com todos os cadastros, ao lado da planilha. Sempre gerado do banco,
   * nunca a partir do .xlsx — vale para ler sem Excel e para importar no
   * Google Sheets.
   */
  exportCsv(): CsvExportReport {
    const file = csvFilePath(this.settingsCache, this.machine)
    const rows = writeCsv(file, participantsRepo.listAll(this.db).map(toSheetRecord))
    this.logger.info(`CSV exportado com ${rows} linha(s)`, { file })
    return { file, rows }
  }

  private async dispatch(participant: Participant, kind: 'first'): Promise<void> {
    this.emitStep(participant.uuid, 'print', 'running')
    this.emitStep(participant.uuid, 'excel', 'running')

    // A replicação corre junto com planilha e impressão, e como as outras é
    // independente: se falhar, o cadastro já está salvo e a fila retenta.
    if (this.replicating) this.syncWorker.schedule(0)

    const printing = this.printService
      .printForParticipant(participant, kind)
      .then((attempt) => {
        this.emitStep(
          participant.uuid,
          'print',
          attempt.status === 'sent' ? 'ok' : 'failed',
          attempt.message
        )
      })
      .catch((error: unknown) => {
        this.logger.error('Erro inesperado na impressão', error)
        this.emitStep(participant.uuid, 'print', 'failed', 'Erro inesperado ao imprimir')
      })

    await Promise.allSettled([printing, this.syncExcelFor(participant)])
    this.pushStatus()
  }

  private async syncExcelFor(participant: Participant): Promise<void> {
    this.emitStep(participant.uuid, 'excel', 'running')
    try {
      await this.worker.drain()
      const refreshed = participantsRepo.findByUuid(this.db, participant.uuid)
      if (refreshed && !refreshed.excelPending) {
        this.emitStep(participant.uuid, 'excel', 'ok', 'Planilha atualizada')
      } else {
        this.emitStep(
          participant.uuid,
          'excel',
          'pending',
          this.worker.error ?? 'Atualização da planilha pendente'
        )
      }
    } catch (error) {
      this.logger.error('Erro inesperado ao atualizar a planilha', error)
      this.emitStep(participant.uuid, 'excel', 'failed', 'Erro inesperado ao atualizar a planilha')
    }
  }

  private emitStep(
    uuid: string,
    step: StepEvent['step'],
    status: StepEvent['status'],
    message?: string
  ): void {
    try {
      this.options.emitStep({ uuid, step, status, message })
    } catch (error) {
      this.logger.error('Falha ao emitir progresso', error)
    }
  }

  /** Sai da rede: avisa a Central e limpa o endereço deste balcão. */
  async disconnectFromCentral(): Promise<{ ok: boolean; message: string }> {
    if (!this.replicating) {
      return { ok: false, message: 'Este notebook não está conectado a nenhuma Central.' }
    }
    const resultado = await this.syncWorker.disconnect()
    this.applySettings({ serverAddress: '' })
    this.logger.info('Balcão desconectado da Central', resultado.message)
    return { ok: true, message: resultado.message }
  }

  /**
   * Tira um balcão da lista do painel.
   *
   * Não toca nos cadastros: eles são pessoas reais que foram credenciadas e
   * continuam na consulta e na planilha, com a origem preservada. Remover é
   * só limpar a lista de quem participou da rede — se o balcão voltar a dar
   * sinal, ele aparece de novo.
   */
  // ----------------------------------------------------------- inscritos

  inviteeStatus(): InviteeStatus {
    return {
      list: inviteesRepo.current(this.db),
      // Só a Central importa; os balcões recebem pela rede, sozinhos.
      canImport: this.settingsCache.role === 'central'
    }
  }

  /** Lê o arquivo e descreve o que encontrou, sem gravar nada. */
  previewInviteeFile(file: string): Promise<ImportPreview> {
    if (this.settingsCache.role !== 'central') {
      throw new Error('A lista de inscritos é carregada na Central.')
    }
    return previewInvitees(file)
  }

  /**
   * Grava a lista lida do arquivo que o operador confirmou na prévia.
   *
   * `substituir` troca a lista inteira; `adicionar` soma à que já está lá,
   * que é como uma planilha e um PDF viram uma lista só.
   */
  async importInviteeFile(
    file: string,
    modo: ImportMode = 'substituir',
    empresaPadrao = ''
  ): Promise<ImportResult> {
    if (this.settingsCache.role !== 'central') {
      throw new Error('A lista de inscritos é carregada na Central.')
    }

    const pessoas = aplicarEmpresaPadrao(await readInvitees(file), empresaPadrao)
    const anterior = inviteesRepo.current(this.db)
    const somando = modo === 'adicionar' && anterior !== null
    const meta = {
      // Versão nova a cada importação: é o que faz cada balcão perceber a
      // mudança no batimento seguinte e baixar sozinho.
      version: randomUUID(),
      source: somando ? juntarFontes(anterior.source, basename(file)) : basename(file),
      importedAt: toLocalIso(new Date())
    }

    const { list, added, duplicates } = somando
      ? inviteesRepo.appendAll(this.db, pessoas, meta)
      : {
          list: inviteesRepo.replaceAll(this.db, pessoas, meta),
          added: pessoas.length,
          duplicates: 0
        }

    this.logger.info(
      `Lista de inscritos ${somando ? 'ampliada' : 'importada'}: ${added} pessoa(s)` +
        `${duplicates > 0 ? `, ${duplicates} já estavam` : ''}; total ${list.count}`,
      { arquivo: basename(file), origem: list.source }
    )
    this.pushStatus()
    return { imported: added, duplicates, list }
  }

  clearInvitees(): void {
    if (this.settingsCache.role !== 'central') {
      throw new Error('A lista de inscritos é carregada na Central.')
    }
    inviteesRepo.clear(this.db)
    this.logger.info('Lista de inscritos removida')
    this.pushStatus()
  }

  searchInvitees(term: string): Invitee[] {
    return inviteesRepo.search(this.db, String(term ?? ''))
  }

  /**
   * Inscrito pelo número do ingresso — o que o balcão usa para credenciar sem
   * digitar nada.
   *
   * Devolve o motivo junto, porque "não encontrei" tem causas que pedem ações
   * opostas: conferir o código é inútil quando a lista carregada sequer tem a
   * coluna de ingresso.
   */
  inviteeByTicket(codigo: string): BuscaPorIngresso {
    const lista = inviteesRepo.current(this.db)
    if (!lista) return { situacao: 'sem-lista' }

    if (inviteesRepo.countComIngresso(this.db) === 0) {
      return { situacao: 'lista-sem-ingresso', source: lista.source }
    }

    const invitee = inviteesRepo.findByTicket(this.db, normalizarIngresso(String(codigo ?? '')))
    return invitee ? { situacao: 'achado', invitee } : { situacao: 'nao-encontrado' }
  }

  forgetCounter(name: string): boolean {
    if (this.settingsCache.role !== 'central') {
      throw new Error('A lista de balcões existe apenas na Central.')
    }
    const alvo = String(name ?? '').trim()
    if (!alvo) return false

    const removido = countersRepo.forget(this.db, alvo)
    if (removido) {
      this.logger.info('Balcão removido da lista do painel', { balcao: alvo })
      this.pushStatus()
    }
    return removido
  }

  shutdown(): void {
    this.worker.stop()
    this.syncWorker.stop()
    void this.announcer.stop()
    void this.centralServer.stop()
    this.labelPrinter.destroy()
    try {
      this.db.close()
    } catch (error) {
      this.logger.error('Falha ao fechar o banco', error)
    }
    this.logger.info('Aplicativo encerrado')
  }
}

/**
 * Nome da origem quando a lista vem de mais de um arquivo.
 *
 * O operador precisa reconhecer de onde veio a lista que está valendo. Nomes
 * demais não cabem na tela, e a partir daí a contagem diz mais do que a
 * enumeração cortada no meio.
 */
function juntarFontes(anterior: string, novo: string): string {
  const jaContado = /^(\d+) arquivos$/.exec(anterior.trim())
  if (jaContado) return `${Number(jaContado[1]) + 1} arquivos`

  const partes = anterior
    .split(' + ')
    .map((parte) => parte.trim())
    .filter((parte) => parte !== '')
  if (!partes.includes(novo)) partes.push(novo)

  const juntas = partes.join(' + ')
  return juntas.length <= 80 ? juntas : `${partes.length} arquivos`
}

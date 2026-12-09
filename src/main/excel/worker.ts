/**
 * Worker único e serializado da planilha.
 *
 * A planilha é um artefato derivado do SQLite. Se a escrita falha — tipicamente
 * porque o arquivo está aberto no Excel — a pendência permanece na outbox, o
 * cadastro segue salvo, a impressão segue seu caminho e a tentativa é repetida
 * com recuo progressivo. Como a sincronização é idempotente (casada por
 * "ID do registro"), repetir nunca duplica linha.
 */

import type { ExcelSyncReport, Participant, RegenerateReport } from '@shared/types'
import { toLocalIso } from '@shared/time'

import * as excelRows from '../db/repositories/excelRows'
import * as outbox from '../db/repositories/outbox'
import * as participantsRepo from '../db/repositories/participants'
import type { Db } from '../db/types'
import type { Logger } from '../util/logger'
import {
  IncompatibleSheetError,
  isLockError,
  readIdIndex,
  regenerate,
  syncRecords,
  type SheetRecord
} from './writer'

/** Recuo progressivo: 5 s, 15 s e depois a cada 60 s. */
const BACKOFF_MS = [5_000, 15_000, 60_000]

const LOCKED_MESSAGE =
  'A planilha está aberta no Excel. A atualização será repetida automaticamente.'

export interface WorkerDeps {
  db: Db
  excelPath: () => string
  backupDir: () => string
  logger: Logger
  onReport?: (report: ExcelSyncReport) => void
}

/** Converte um participante na linha que vai para a planilha ou para o CSV. */
export function toSheetRecord(participant: Participant): SheetRecord {
  return {
    uuid: participant.uuid,
    firstName: participant.firstName,
    lastName: participant.lastName,
    email: participant.email,
    phone: participant.phone
  }
}

export class ExcelSyncWorker {
  private inflight: Promise<ExcelSyncReport> | null = null
  private regenerating: Promise<RegenerateReport> | null = null
  private rerun = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  private lastError: string | null = null

  constructor(private readonly deps: WorkerDeps) {}

  /** Enfileira uma passada. Chamadas concorrentes são coalescidas. */
  schedule(delayMs = 0): void {
    if (this.stopped) return
    if (delayMs <= 0) {
      void this.drain()
      return
    }
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.drain()
    }, delayMs)
  }

  /** Executa agora; se já houver uma passada em curso, agenda outra em seguida. */
  async drain(): Promise<ExcelSyncReport> {
    if (this.regenerating) {
      await this.regenerating.catch(() => undefined)
      return this.drain()
    }
    if (this.inflight) {
      this.rerun = true
      return this.inflight
    }
    this.inflight = this.run().finally(() => {
      this.inflight = null
      if (this.rerun) {
        this.rerun = false
        this.schedule(0)
      }
    })
    return this.inflight
  }

  private async run(): Promise<ExcelSyncReport> {
    const { db, logger } = this.deps
    const pending = outbox.pending(db)
    if (pending.length === 0) return this.report({ appended: 0, updated: 0 })

    const uuids = [...new Set(pending.map((row) => row.uuid))]
    const participants = participantsRepo.byUuids(db, uuids)
    const found = new Map(participants.map((p) => [p.uuid, p]))
    const removed = uuids.filter((uuid) => !found.has(uuid))
    const records = uuids
      .map((uuid) => found.get(uuid))
      .filter((p): p is Participant => p != null)
      .map(toSheetRecord)

    const ids = pending.map((row) => row.id)
    const now = toLocalIso(new Date())
    const file = this.deps.excelPath()

    try {
      const outcome = await syncRecords(file, records, this.deps.backupDir(), removed)
      const finish = db.transaction(() => {
        if (removed.length > 0) excelRows.clear(db)
        excelRows.setMany(db, [...outcome.rowIndex.entries()], now)
        outbox.markDone(db, ids, now)
        this.requeueChanges(participants, participantsRepo.byUuids(db, uuids), now)
      })
      finish()
      if (outbox.countPending(db) > 0) this.rerun = true
      this.lastError = null
      logger.info(
        `Planilha sincronizada: ${outcome.appended} nova(s), ${outcome.updated} atualizada(s)`,
        { file }
      )
      return this.report({ appended: outcome.appended, updated: outcome.updated })
    } catch (error) {
      const locked = isLockError(error)
      const incompatible = error instanceof IncompatibleSheetError
      const message = locked
        ? LOCKED_MESSAGE
        : incompatible
          ? (error as IncompatibleSheetError).message
          : `Falha ao atualizar a planilha: ${(error as Error).message}`

      outbox.markError(db, ids, message)
      this.lastError = message

      if (locked) {
        logger.warn('Planilha bloqueada; nova tentativa agendada', { file })
      } else {
        logger.error('Erro ao atualizar a planilha', error)
      }

      // Planilha incompatível exige ação do operador (regerar); repetir não
      // resolve, então não reagendamos.
      if (!incompatible) {
        const attempts = outbox.maxAttempts(db)
        this.schedule(BACKOFF_MS[Math.min(attempts, BACKOFF_MS.length - 1)])
      }

      return this.report({ appended: 0, updated: 0, error: message, locked })
    }
  }

  /**
   * Reconcilia planilha e banco: acrescenta o que falta no arquivo e reaprende
   * em que linha cada registro já está.
   */
  async verify(): Promise<ExcelSyncReport> {
    const { db, logger } = this.deps
    const file = this.deps.excelPath()
    const now = toLocalIso(new Date())
    try {
      const index = await readIdIndex(file)
      if (index.size > 0) excelRows.setMany(db, [...index.entries()], now)
      const missing = participantsRepo.listAll(db).filter((p) => !index.has(p.uuid))
      for (const participant of missing) {
        outbox.enqueue(db, participant.uuid, 'append', now)
      }
      logger.info(`Verificação da planilha: ${missing.length} registro(s) a acrescentar`, { file })
      return await this.drain()
    } catch (error) {
      const locked = isLockError(error)
      const message =
        error instanceof IncompatibleSheetError
          ? error.message
          : locked
            ? LOCKED_MESSAGE
            : `Não foi possível ler a planilha: ${(error as Error).message}`
      this.lastError = message
      logger.error('Falha na verificação da planilha', error)
      return this.report({ appended: 0, updated: 0, error: message, locked })
    }
  }

  /** Reconstrói a planilha inteira a partir do banco, com backup da anterior. */
  regenerateAll(): Promise<RegenerateReport> {
    if (this.regenerating) return this.regenerating
    this.regenerating = Promise.resolve(this.inflight)
      .then(() => this.runRegeneration())
      .finally(() => { this.regenerating = null })
    return this.regenerating
  }

  private async runRegeneration(): Promise<RegenerateReport> {
    const { db, logger } = this.deps
    const file = this.deps.excelPath()
    const all = participantsRepo.listAll(db)
    const pending = outbox.pending(db, -1)
    const outcome = await regenerate(file, all.map(toSheetRecord), this.deps.backupDir())
    const now = toLocalIso(new Date())

    db.transaction(() => {
      excelRows.clear(db)
      excelRows.setMany(db, [...outcome.rowIndex.entries()], now)
      outbox.markDone(db, pending.map((row) => row.id), now)
      this.requeueChanges(all, participantsRepo.listAll(db), now)
    })()
    if (outbox.countPending(db) > 0) this.schedule(0)
    this.lastError = null

    logger.info(`Planilha regerada com ${outcome.rows} linha(s)`, {
      file,
      backup: outcome.backupPath
    })
    this.deps.onReport?.(this.report({ appended: outcome.rows, updated: 0 }))
    return { rows: outcome.rows, backupPath: outcome.backupPath }
  }

  /** Preserva correções e remoções que chegaram enquanto o arquivo era escrito. */
  private requeueChanges(written: Participant[], active: Participant[], at: string): void {
    const byUuid = new Map(active.map((participant) => [participant.uuid, participant]))
    for (const previous of written) {
      const current = byUuid.get(previous.uuid)
      if (!current || current.firstName !== previous.firstName || current.lastName !== previous.lastName ||
          current.email !== previous.email || current.phone !== previous.phone) {
        outbox.enqueue(this.deps.db, previous.uuid, 'update', at)
      }
    }
  }

  stop(): void {
    this.stopped = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  get error(): string | null {
    return this.lastError
  }

  private report(partial: {
    appended: number
    updated: number
    error?: string
    locked?: boolean
  }): ExcelSyncReport {
    const report: ExcelSyncReport = {
      appended: partial.appended,
      updated: partial.updated,
      pending: outbox.countPending(this.deps.db),
      error: partial.error ?? null,
      locked: partial.locked ?? false
    }
    this.deps.onReport?.(report)
    return report
  }
}

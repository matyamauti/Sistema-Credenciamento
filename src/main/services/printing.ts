/**
 * Serviço de impressão de etiquetas.
 *
 * Cada tentativa deixa um registro em `print_jobs`, inclusive as que falham —
 * é o histórico que a tela de consulta mostra e o que permite ao operador
 * reimprimir sabendo o que já foi tentado.
 *
 * Reimprimir cria apenas um `print_jobs`: não altera o participante nem a
 * planilha.
 */

import { LABEL_QR, printerOffsetXmm } from '@shared/label'
import { fullName } from '@shared/normalize'
import { toLocalIso } from '@shared/time'
import type {
  AppSettings,
  LabelPayload,
  Participant,
  PrintAttempt,
  PrintKind
} from '@shared/types'

import * as printJobs from '../db/repositories/printJobs'
import type { Db } from '../db/types'
import type { LabelPrinter } from '../print/labelPrinter'
import { getPrinterHealth } from '../print/printers'
import type { Logger } from '../util/logger'

const SENT_MESSAGE = 'Etiqueta enviada à impressora'

export interface PrintServiceDeps {
  db: Db
  logger: Logger
  settings: () => AppSettings
  printer: LabelPrinter
}

export class PrintService {
  constructor(private readonly deps: PrintServiceDeps) {}

  async printForParticipant(participant: Participant, kind: PrintKind): Promise<PrintAttempt> {
    const settings = this.deps.settings()
    return this.run(
      {
        fullName: fullName(participant),
        company: participant.company,
        jobTitle: participant.jobTitle,
        phone: participant.phone,
        widthMm: settings.labelWidthMm,
        heightMm: settings.labelHeightMm,
        paddingMm: settings.labelPaddingMm,
        nameScale: settings.labelNameScale
      },
      kind,
      participant.id,
      settings
    )
  }

  /** Etiqueta de teste: inclui réguas de 10 mm para conferir escala e margens. */
  async printTest(): Promise<PrintAttempt> {
    const settings = this.deps.settings()
    return this.run(
      {
        fullName: 'Maria Aparecida Souza',
        company: 'Empresa de Teste Ltda',
        jobTitle: 'Gerente de Operações',
        phone: LABEL_QR.samplePhone,
        widthMm: settings.labelWidthMm,
        heightMm: settings.labelHeightMm,
        paddingMm: settings.labelPaddingMm,
        nameScale: settings.labelNameScale,
        rulers: true
      },
      'test',
      null,
      settings
    )
  }

  private async run(
    payload: LabelPayload,
    kind: PrintKind,
    participantId: number | null,
    settings: AppSettings
  ): Promise<PrintAttempt> {
    const { db, logger } = this.deps
    const createdAt = toLocalIso(new Date())
    const printerName = settings.printerName.trim()

    const jobId = printJobs.create(db, {
      participantId,
      kind,
      printerName,
      labelWidthMm: settings.labelWidthMm,
      labelHeightMm: settings.labelHeightMm,
      createdAt
    })

    if (!printerName) {
      const message =
        'Nenhuma impressora configurada — abra Configurações e escolha a impressora'
      printJobs.settle(db, jobId, 'failed', message, toLocalIso(new Date()))
      logger.warn('Impressão solicitada sem impressora configurada')
      return { jobId, status: 'failed', message }
    }

    const outcome = await this.deps.printer.print(
      { ...payload, printerOffsetXmm: printerOffsetXmm(printerName) },
      { deviceName: printerName, silent: settings.silentPrint }
    )

    const settledAt = toLocalIso(new Date())

    if (outcome.ok) {
      printJobs.settle(db, jobId, 'sent', null, settledAt)
      logger.info(`Etiqueta enviada ao spooler (${kind})`, {
        printerName,
        participantId,
        nameFontPx: outcome.fit?.nameFontPx,
        nameLines: outcome.fit?.nameLines
      })
      return { jobId, status: 'sent', message: SENT_MESSAGE }
    }

    // Só consultamos o estado da impressora quando algo deu errado: no caminho
    // normal isso custaria tempo a cada cadastro, sem benefício.
    const health = await getPrinterHealth(printerName)
    const detail =
      health.level === 'error' || health.level === 'warning' ? ` (${health.message})` : ''
    const message = `Falha ao enviar — ${outcome.reason ?? 'motivo não informado'}${detail}`

    printJobs.settle(db, jobId, 'failed', message, settledAt)
    logger.error('Falha ao enviar etiqueta', { printerName, participantId, message })
    return { jobId, status: 'failed', message }
  }
}

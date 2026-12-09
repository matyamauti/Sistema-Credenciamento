/**
 * Configurações: impressora, etiqueta, rede, planilha e diagnóstico.
 *
 * Tudo que o operador pode precisar fazer no dia do evento está aqui, em
 * botões — nenhuma etapa exige linha de comando ou editar arquivo.
 */

import { useCallback, useEffect, useState } from 'react'

import type { AppInfo } from '@shared/ipc'
import { EVENT_LABEL, LABEL_QR, LABEL_TEXT } from '@shared/label'
import { cloudServiceName } from '@shared/storage'
import type { AppSettings, AppStatus, PrinterHealth, PrinterInfo } from '@shared/types'

import { Button } from '../components/Button'
import { Modal } from '../components/Modal'
import { SecaoRede } from '../components/SecaoRede'
import { makeWhatsappQr } from '../label/whatsappQr'

const HEALTH_TONE: Record<PrinterHealth['level'], string> = {
  ok: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-800',
  error: 'border-red-200 bg-red-50 text-red-700',
  unknown: 'border-ink-200 bg-ink-50 text-ink-600'
}

interface ConfiguracoesProps {
  settings: AppSettings
  status: AppStatus | null
  onSettingsChanged: () => Promise<void>
}

export function Configuracoes({
  settings,
  status,
  onSettingsChanged
}: ConfiguracoesProps): React.JSX.Element {
  const [draft, setDraft] = useState<AppSettings>(settings)
  const [printers, setPrinters] = useState<PrinterInfo[]>([])
  const [health, setHealth] = useState<PrinterHealth | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmRegenerate, setConfirmRegenerate] = useState(false)

  useEffect(() => {
    setDraft(settings)
  }, [settings])

  useEffect(() => {
    void window.api.listPrinters().then(setPrinters)
    void window.api.getAppInfo().then(setInfo)
  }, [])

  const checkHealth = useCallback(async (name: string) => {
    if (!name) {
      setHealth(null)
      return
    }
    setHealth(await window.api.printerHealth(name))
  }, [])

  useEffect(() => {
    void checkHealth(settings.printerName)
  }, [checkHealth, settings.printerName])

  const run = async (label: string, action: () => Promise<string>): Promise<void> => {
    setBusy(true)
    setMessage(null)
    try {
      setMessage(await action())
    } catch (error) {
      setMessage(`${label}: ${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const save = (): Promise<void> =>
    run('Salvar', async () => {
      await window.api.saveSettings({
        role: draft.role,
        counterName: draft.counterName,
        serverAddress: draft.serverAddress.trim(),
        pairingCode: draft.pairingCode.trim().toUpperCase(),
        printerName: draft.printerName,
        silentPrint: draft.silentPrint,
        eventName: draft.eventName
      })
      await onSettingsChanged()
      return 'Configurações salvas.'
    })

  const servicoDeNuvem = cloudServiceName(settings.excelDir)
  const printerChanged = draft.printerName !== settings.printerName

  const dirty =
    draft.role !== settings.role ||
    draft.counterName !== settings.counterName ||
    draft.serverAddress.trim() !== settings.serverAddress ||
    draft.pairingCode.trim().toUpperCase() !== settings.pairingCode ||
    printerChanged ||
    draft.silentPrint !== settings.silentPrint ||
    draft.eventName !== settings.eventName

  return (
    <div className="h-full overflow-y-auto overscroll-contain p-4 sm:p-6">
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-5 min-[900px]:grid-cols-2">
        <h1 className="col-span-full text-2xl font-bold tracking-tight text-white">Configurações</h1>

        {message ? (
          <p
            role="status"
            className="col-span-full rounded-lg border border-ink-200 bg-white px-4 py-3 text-sm text-ink-800 [overflow-wrap:anywhere]"
          >
            {message}
          </p>
        ) : null}

        <Section title="Impressora">
          <div className="grid gap-3 @min-[24rem]:grid-cols-[minmax(0,1fr)_auto] @min-[24rem]:items-end">
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-sm font-semibold text-ink-700">
                Impressora da etiqueta
              </span>
              <select
                value={draft.printerName}
                onChange={(event) =>
                  setDraft((d) => ({ ...d, printerName: event.target.value }))
                }
                className="field-input"
              >
                <option value="">— selecione —</option>
                {printers.map((printer) => (
                  <option key={printer.name} value={printer.name}>
                    {printer.displayName}
                    {printer.isDefault ? ' (padrão do Windows)' : ''}
                  </option>
                ))}
              </select>
            </label>

            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void window.api.listPrinters().then(setPrinters)}
            >
              Atualizar lista
            </Button>
          </div>

          {health ? (
            <p className={`mt-3 rounded-lg border px-3 py-2 text-sm ${HEALTH_TONE[health.level]}`}>
              {health.message}
            </p>
          ) : null}

          <label className="mt-4 flex items-center gap-2 text-sm text-ink-700">
            <input
              type="checkbox"
              checked={draft.silentPrint}
              onChange={(event) =>
                setDraft((d) => ({ ...d, silentPrint: event.target.checked }))
              }
            />
            Imprimir direto, sem o diálogo do Windows
          </label>

          <div className="mt-4 flex flex-wrap gap-3">
            <Button
              variant="primary"
              disabled={busy || printerChanged}
              onClick={() =>
                void run('Etiqueta de teste', async () => {
                  const attempt = await window.api.printTest()
                  return attempt.message
                })
              }
            >
              Imprimir etiqueta de teste
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void checkHealth(draft.printerName)}
            >
              Verificar estado
            </Button>
          </div>

          <p className="mt-3 text-xs text-ink-500">
            A etiqueta de teste tem duas marcas na parte inferior que devem ficar à mesma
            distância das bordas laterais.
          </p>
        </Section>

        <Section title="Etiqueta">
          <LabelPreview />
        </Section>

        <SecaoRede
          settings={settings}
          draft={draft}
          sync={status?.sync ?? null}
          busy={busy}
          onDraft={(patch) => setDraft((d) => ({ ...d, ...patch }))}
          onSaveNow={async () => {
            await save()
          }}
          onSettingsChanged={onSettingsChanged}
          onMessage={setMessage}
        />

        <Section title="Planilha">
          <label className="flex flex-col gap-1">
            <span className="text-sm font-semibold text-ink-700">Nome do evento</span>
            <input
              value={draft.eventName}
              onChange={(event) => setDraft((d) => ({ ...d, eventName: event.target.value }))}
              placeholder="EmpreendaSim"
              className="field-input"
            />
            <span className="text-xs text-ink-500">
              Se preenchido, aparece no cabeçalho e no nome da planilha.
            </span>
          </label>

          <div className="mt-4">
            <span className="text-sm font-semibold text-ink-700">Pasta da planilha</span>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <span className="font-mono text-xs break-all text-ink-800">
                {settings.excelDir}
              </span>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run('Escolher pasta', async () => {
                    await window.api.chooseExcelDir()
                    await onSettingsChanged()
                    return 'Pasta da planilha atualizada. A planilha será regravada nela.'
                  })
                }
              >
                Escolher pasta…
              </Button>
            </div>
          </div>

          {servicoDeNuvem ? (
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-900">
              <p>
                <strong>Esta pasta é sincronizada pelo {servicoDeNuvem}.</strong> Durante a
                sincronização o arquivo fica travado por instantes, e os dados dos participantes
                sobem para a nuvem. O cadastro nunca se perde, mas uma pasta local é mais
                previsível num evento.
              </p>
              {info?.defaultExcelDir ? (
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() =>
                      void run('Pasta local', async () => {
                        await window.api.saveSettings({ excelDir: info.defaultExcelDir })
                        await onSettingsChanged()
                        return `Pasta alterada para ${info.defaultExcelDir}. A planilha está sendo regravada lá.`
                      })
                    }
                  >
                    Usar pasta local
                  </Button>
                  <span className="font-mono text-xs break-all">{info.defaultExcelDir}</span>
                </div>
              ) : null}
            </div>
          ) : null}

          <p className="mt-3 text-sm text-ink-600">
            Arquivo atual:
            <span className="ml-1 font-mono text-xs break-all text-ink-800">
              {status?.excelPath ?? '—'}
            </span>
          </p>

          {status && status.excelPending > 0 ? (
            <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {status.excelPending} cadastro(s) aguardando gravação na planilha.
              {status.lastExcelError ? ` ${status.lastExcelError}` : ''}
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap gap-3">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void run('Abrir planilha', async () => {
                  const path = await window.api.openExcel()
                  return path
                    ? 'Planilha aberta.'
                    : 'A planilha ainda não existe — faça um cadastro ou use "Regerar planilha".'
                })
              }
            >
              Abrir planilha
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void window.api.openExcelFolder()}
            >
              Abrir pasta
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void run('Sincronizar', async () => {
                  const report = await window.api.excelSyncNow()
                  if (report.error) return report.error
                  return `Planilha sincronizada: ${report.appended} nova(s), ${report.updated} atualizada(s).`
                })
              }
            >
              Sincronizar agora
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void run('Verificar', async () => {
                  const report = await window.api.excelVerify()
                  if (report.error) return report.error
                  return report.appended > 0
                    ? `${report.appended} registro(s) acrescentado(s) à planilha.`
                    : 'A planilha já está completa.'
                })
              }
            >
              Verificar planilha
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => setConfirmRegenerate(true)}>
              Regerar planilha do zero
            </Button>
          </div>

          <div className="mt-5 border-t border-ink-100 pt-4">
            <h3 className="text-sm font-semibold text-ink-800">Ler sem o Excel</h3>
            <p className="mt-1 text-sm text-ink-600">
              O CSV abre no Bloco de Notas, no LibreOffice e importa direto no Google Sheets.
              Ele é gerado a partir dos cadastros, ao lado da planilha.
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run('Exportar CSV', async () => {
                    const report = await window.api.exportCsv()
                    return `CSV com ${report.rows} linha(s) gerado em ${report.file}`
                  })
                }
              >
                Exportar CSV
              </Button>
            </div>
          </div>
        </Section>

        <Section title="Diagnóstico" wide>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-ink-500">Versão</dt>
            <dd>{info?.version ?? '—'}</dd>
            <dt className="text-ink-500">Notebook</dt>
            <dd>{info?.machineName ?? '—'}</dd>
            <dt className="text-ink-500">Pasta de dados</dt>
            <dd className="font-mono text-xs break-all">{info?.dataDir ?? '—'}</dd>
            <dt className="text-ink-500">Cadastros</dt>
            <dd>
              {status?.totalRegistered ?? 0} no total · {status?.registeredToday ?? 0} hoje
            </dd>
            <dt className="text-ink-500">Pendências de planilha</dt>
            <dd>{status?.excelPending ?? 0}</dd>
            <dt className="text-ink-500">Impressões a confirmar</dt>
            <dd>{status?.unconfirmedPrints ?? 0}</dd>
          </dl>

          <div className="mt-4 flex flex-wrap gap-3">
            <Button variant="secondary" onClick={() => void window.api.openDataFolder()}>
              Abrir pasta de dados
            </Button>
            <Button variant="secondary" onClick={() => void window.api.openLog()}>
              Abrir log
            </Button>
          </div>
        </Section>

        <div className="sticky bottom-0 col-span-full -mx-2 flex flex-wrap items-center justify-end gap-2 rounded-t-xl border-t border-white/10 bg-ink-900 px-3 py-3">
          {dirty ? (
            <span className="basis-full text-sm text-amber-300 sm:mr-auto sm:basis-auto">Há alterações não salvas.</span>
          ) : null}
          <Button variant="secondary" disabled={!dirty} onClick={() => setDraft(settings)}>
            Descartar
          </Button>
          <Button variant="primary" disabled={busy || !dirty} onClick={() => void save()}>
            Salvar alterações
          </Button>
        </div>
      </div>

      {confirmRegenerate ? (
        <Modal
          title="Regerar a planilha do zero?"
          tone="warning"
          onClose={() => setConfirmRegenerate(false)}
          footer={
            <>
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => {
                  setConfirmRegenerate(false)
                  void run('Regerar', async () => {
                    const report = await window.api.excelRegenerate()
                    return `Planilha regerada com ${report.rows} linha(s).${
                      report.backupPath ? ' A anterior foi copiada para a pasta backups.' : ''
                    }`
                  })
                }}
              >
                Regerar agora
              </Button>
              <Button variant="ghost" onClick={() => setConfirmRegenerate(false)}>
                Cancelar
              </Button>
            </>
          }
        >
          <p>
            A planilha atual será substituída por uma reconstruída a partir dos cadastros salvos
            neste notebook.
          </p>
          <p className="mt-2">
            Uma cópia da planilha atual é guardada na subpasta <strong>backups</strong> antes da
            substituição. Nenhum cadastro é perdido.
          </p>
          <p className="mt-2 text-sm text-ink-500">
            Se a planilha estiver aberta no Excel, feche-a antes — o arquivo fica bloqueado para
            gravação.
          </p>
        </Modal>
      ) : null}
    </div>
  )
}

function Section({
  title,
  children,
  wide = false
}: {
  title: string
  children: React.ReactNode
  wide?: boolean
}): React.JSX.Element {
  return (
    <section
      className={`@container min-w-0 rounded-xl border border-ink-200 bg-white p-4 [overflow-wrap:anywhere] sm:p-5 ${
        wide ? 'col-span-full' : ''
      }`}
    >
      <h2 className="mb-4 text-base font-semibold text-ink-900">{title}</h2>
      {children}
    </section>
  )
}

const PREVIEW_QR = makeWhatsappQr(LABEL_QR.samplePhone)

function LabelPreview(): React.JSX.Element {
  const { labelWidthMm, labelHeightMm, labelPaddingMm } = EVENT_LABEL
  const relativeSize = (mm: number): string => `${(mm / labelWidthMm) * 100}cqw`

  return (
    <div className="@container max-w-md">
      <p className="mb-3 text-sm text-ink-700">
        Padrão fixo do evento · {labelWidthMm} × {labelHeightMm} mm
      </p>
      <div
        className="flex items-center border border-dashed border-ink-300 bg-white text-center text-balance font-normal text-black"
        style={{
          aspectRatio: `${labelWidthMm} / ${labelHeightMm}`,
          padding: relativeSize(labelPaddingMm),
          gap: relativeSize(LABEL_QR.gapMm),
          fontFamily: "'Segoe UI', 'Segoe UI Variable', Tahoma, Arial, sans-serif",
          fontSize: relativeSize(LABEL_TEXT.baseSizeMm),
          lineHeight: 1.18
        }}
      >
        <div
          className="flex min-w-0 flex-1 flex-col"
          style={{ gap: relativeSize(LABEL_TEXT.gapMm) }}
        >
          <div style={{ fontSize: `${LABEL_TEXT.nameRatio}em`, fontWeight: LABEL_TEXT.nameWeight }}>
            Maria Aparecida Souza
          </div>
          <div>Empresa de Teste Ltda</div>
          <div style={{ marginTop: relativeSize(LABEL_TEXT.roleGapMm - LABEL_TEXT.gapMm) }}>
            Gerente de Operações
          </div>
        </div>
        {PREVIEW_QR ? (
          <svg
            role="img"
            aria-label="Exemplo de QR Code do WhatsApp"
            className="shrink-0 bg-white"
            shapeRendering="crispEdges"
            viewBox={`0 0 ${PREVIEW_QR.size} ${PREVIEW_QR.size}`}
            style={{ width: relativeSize(LABEL_QR.sizeMm), height: relativeSize(LABEL_QR.sizeMm) }}
          >
            <path d={PREVIEW_QR.path} />
          </svg>
        ) : null}
      </div>
    </div>
  )
}

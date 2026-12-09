/**
 * Faixa de confirmação da tela de cadastro.
 *
 * Em operação normal ela mostra o ✓ e desaparece em poucos segundos — o balcão
 * não precisa ler nada. Ela só insiste na tela quando algo exige atenção:
 * planilha pendente ou falha no envio da etiqueta.
 */

import { Button } from './Button'

export type StepState = 'running' | 'ok' | 'pending' | 'failed'

export interface Feedback {
  uuid: string
  participantId: number
  name: string
  excel: StepState
  print: StepState
  excelMessage?: string
  printMessage?: string
}

interface ConfirmationBarProps {
  feedback: Feedback
  busy?: boolean
  onSyncExcel: () => void
  onReprint: () => void
  onDismiss: () => void
}

const EXCEL_LABEL: Record<StepState, string> = {
  running: 'planilha…',
  ok: 'planilha atualizada',
  pending: 'planilha pendente',
  failed: 'falha na planilha'
}

const PRINT_LABEL: Record<StepState, string> = {
  running: 'enviando etiqueta…',
  ok: 'etiqueta enviada à impressora',
  pending: 'etiqueta pendente',
  failed: 'falha ao enviar a etiqueta'
}

export function ConfirmationBar({
  feedback,
  busy = false,
  onSyncExcel,
  onReprint,
  onDismiss
}: ConfirmationBarProps): React.JSX.Element {
  const problem = feedback.excel !== 'ok' || feedback.print !== 'ok'
  const running = feedback.excel === 'running' || feedback.print === 'running'
  // O detalhe só explica o que deu errado; repetir o que deu certo é ruído.
  const detail = [
    feedback.excel === 'ok' ? null : feedback.excelMessage,
    feedback.print === 'ok' ? null : feedback.printMessage
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div
      role="status"
      aria-live="polite"
      className="min-w-0 rounded-xl bg-brand-600 px-4 py-3 text-sm text-ink-900 shadow-lg [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span aria-hidden="true" className="text-base">
          {running ? '⏳' : problem ? '⚠' : '✓'}
        </span>

        <strong className="font-semibold">{feedback.name}</strong>

        <span>
          cadastro salvo · {EXCEL_LABEL[feedback.excel]} · {PRINT_LABEL[feedback.print]}
        </span>

        <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
          {feedback.excel === 'pending' || feedback.excel === 'failed' ? (
            <Button variant="secondary" onClick={onSyncExcel} disabled={busy}>
              Sincronizar agora
            </Button>
          ) : null}

          {feedback.print === 'failed' ? (
            <Button variant="secondary" onClick={onReprint} disabled={busy}>
              Reimprimir
            </Button>
          ) : null}

          <Button variant="secondary" onClick={onDismiss} aria-label="Fechar aviso">
            ✕
          </Button>
        </span>
      </div>

      {problem && !running && detail ? (
        <p className="mt-1 text-xs">{detail}</p>
      ) : null}

      {feedback.print === 'ok' ? (
        <p className="mt-1 text-xs">
          O Windows aceitou o trabalho de impressão. Confirme visualmente se a etiqueta saiu.
        </p>
      ) : null}
    </div>
  )
}

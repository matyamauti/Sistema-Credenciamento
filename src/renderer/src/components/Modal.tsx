import { useEffect, useRef, type ReactNode, type RefObject } from 'react'

interface ModalProps {
  title: string
  onClose: () => void
  children: ReactNode
  footer: ReactNode
  tone?: 'neutral' | 'warning' | 'brand'
  initialFocusRef?: RefObject<HTMLElement | null>
}

const HEADER_TONE = {
  neutral: 'bg-ink-50',
  warning: 'bg-amber-50',
  brand: 'bg-brand-600 text-ink-900'
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  tone = 'neutral',
  initialFocusRef
}: ModalProps): React.JSX.Element {
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const dialog = panel.current
    if (!dialog) return

    // Em janelas baixas, preserve o início do diálogo acima dos botões.
    const target = initialFocusRef?.current ?? (
      dialog.scrollHeight > dialog.clientHeight
        ? dialog
        : dialog.querySelector<HTMLButtonElement>('button') ?? dialog
    )
    target.focus()
  }, [initialFocusRef])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/60 p-3 sm:p-6">
      <div
        ref={panel}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-label={title}
        className="max-h-full w-full max-w-xl overflow-y-auto overscroll-contain rounded-2xl bg-white shadow-2xl [overflow-wrap:anywhere]"
      >
        <header
          className={`flex items-center gap-3 rounded-t-2xl px-4 py-4 sm:px-6 ${HEADER_TONE[tone]}`}
        >
          {tone !== 'neutral' ? (
            <span aria-hidden="true" className="text-xl">
              ⚠
            </span>
          ) : null}
          <h2 className="text-lg font-semibold text-ink-900">{title}</h2>
        </header>

        <div className="px-4 py-5 text-ink-700 sm:px-6">{children}</div>

        <footer className="grid gap-2 border-t border-ink-100 px-4 py-4 sm:flex sm:flex-wrap sm:justify-end sm:px-6">
          {footer}
        </footer>
      </div>
    </div>
  )
}

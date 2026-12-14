/**
 * Portão do PIN das áreas restritas: Painel, Consulta e Configurações.
 *
 * O desbloqueio vale até a interface voltar à tela de cadastro — é o que
 * permite ao notebook da Central atender como balcão sem deixar os números do
 * evento e a correção de cadastros a um clique de distância.
 */

import { useRef, useState, type FormEvent } from 'react'

import type { AppSettings } from '@shared/types'

import { Button } from './Button'
import { Modal } from './Modal'

interface PinDialogProps {
  /** Nome da área pedida, como aparece na aba. */
  area: string
  onClose: () => void
  onUnlocked: (settings: AppSettings) => void
}

export function PinDialog({ area, onClose, onUnlocked }: PinDialogProps): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (busy || pin.length !== 4) return

    setBusy(true)
    setError('')
    try {
      const result = await window.api.unlockSettings(pin)
      if (result.ok) {
        onUnlocked(result.settings)
        return
      }
      setError(result.message)
    } catch {
      setError('Não foi possível verificar o PIN. Tente novamente.')
    } finally {
      setBusy(false)
      setPin('')
      inputRef.current?.focus()
    }
  }

  function close(): void {
    if (!busy) onClose()
  }

  return (
    <Modal
      title={`Desbloquear ${area}`}
      onClose={close}
      initialFocusRef={inputRef}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={busy}>Cancelar</Button>
          <Button
            variant="primary"
            type="submit"
            form="settings-pin-form"
            disabled={busy || pin.length !== 4}
          >
            Desbloquear
          </Button>
        </>
      }
    >
      <form id="settings-pin-form" onSubmit={(event) => void submit(event)}>
        <label htmlFor="settings-pin" className="text-sm font-semibold text-ink-900">
          PIN de 4 dígitos
        </label>
        <input
          ref={inputRef}
          id="settings-pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={4}
          readOnly={busy}
          value={pin}
          onChange={(event) => {
            setPin(event.target.value.replace(/\D/g, ''))
            setError('')
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'settings-pin-error' : undefined}
          className="field-input mt-2 tracking-widest"
        />
        {error ? (
          <p id="settings-pin-error" role="alert" className="mt-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  )
}

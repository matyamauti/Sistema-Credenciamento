import type { ChangeEvent, KeyboardEvent, Ref } from 'react'

interface FieldProps {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  error?: string
  required?: boolean
  type?: 'text' | 'email' | 'tel'
  autoComplete?: string
  maxLength?: number
  inputRef?: Ref<HTMLInputElement>
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void
  hint?: string
  /**
   * Valor padrão da casa, aplicado ao CLICAR NA LABEL do campo.
   *
   * Preenche só quando o campo está vazio: clicar na label nunca apaga o que o
   * operador digitou, e o dado da pessoa, quando existe, vale mais que o
   * padrão. Para trocar, digita-se por cima, como em qualquer campo.
   */
  padrao?: string
}

export function Field({
  id,
  label,
  value,
  onChange,
  error,
  required = false,
  type = 'text',
  autoComplete = 'off',
  maxLength,
  inputRef,
  onKeyDown,
  hint,
  padrao
}: FieldProps): React.JSX.Element {
  const errorId = `${id}-erro`
  const hintId = `${id}-dica`

  const podeAplicarPadrao = padrao != null && padrao !== '' && value.trim() === ''

  const aplicarPadrao = (): void => {
    if (!podeAplicarPadrao) return
    onChange(padrao as string)
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        {/* Clicar na label preenche e, pelo `htmlFor`, leva o foco para o campo. */}
        <label htmlFor={id} className="text-sm font-semibold text-ink-700" onClick={aplicarPadrao}>
          {label}
          {required ? (
            <span className="ml-1 text-red-600" aria-hidden="true">
              *
            </span>
          ) : null}
          {required ? <span className="sr-only"> (obrigatório)</span> : null}
        </label>

        {/*
          Fica FORA da label de propósito: dentro dela, este texto entraria no
          nome acessível do campo. `tabIndex={-1}` mantém o Tab do formulário
          pulando de campo em campo, que é como o balcão atende.
        */}
        {podeAplicarPadrao ? (
          <button
            type="button"
            tabIndex={-1}
            onClick={aplicarPadrao}
            title={`Preencher com ${padrao}`}
            className="shrink-0 text-xs font-medium text-brand-500 underline decoration-dotted hover:text-brand-700"
          >
            usar padrão
          </button>
        ) : null}
      </div>

      <input
        id={id}
        ref={inputRef}
        type={type}
        value={value}
        onChange={(event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        autoComplete={autoComplete}
        maxLength={maxLength}
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : hint ? hintId : undefined}
        className={`field-input ${error ? 'field-input-error' : ''}`}
      />

      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-red-600">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-xs text-ink-500">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

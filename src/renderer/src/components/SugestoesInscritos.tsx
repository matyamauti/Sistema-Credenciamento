/**
 * Sugestões de inscritos abaixo do campo de nome.
 *
 * Fica logo sob o campo, sobre o formulário, porque o operador está olhando
 * para o que digitou — não para o rodapé da tela.
 *
 * `onMouseDown` em vez de `onClick`: o clique no item acontece antes de o
 * campo perder o foco, então a escolha nunca se perde no caminho.
 */

import { useEffect, useRef } from 'react'

import { formatPhoneBr } from '@shared/normalize'
import type { Invitee } from '@shared/invitees'

interface SugestoesInscritosProps {
  /** Id do campo que abriu a lista, para casar com `aria-controls`. */
  id: string
  sugestoes: Invitee[]
  indice: number
  onEscolher: (inscrito: Invitee) => void
  onApontar: (indice: number) => void
}

export function SugestoesInscritos({
  id,
  sugestoes,
  indice,
  onEscolher,
  onApontar
}: SugestoesInscritosProps): React.JSX.Element | null {
  const listaRef = useRef<HTMLUListElement>(null)

  // Navegar pelo teclado tem de rolar a lista, senão a seleção sai de vista.
  useEffect(() => {
    const item = listaRef.current?.children[indice] as HTMLElement | undefined
    item?.scrollIntoView({ block: 'nearest' })
  }, [indice])

  if (sugestoes.length === 0) return null

  return (
    <div className="absolute top-full right-0 left-0 z-20 mt-1 overflow-hidden rounded-lg border border-ink-200 bg-white shadow-xl">
      <ul
        ref={listaRef}
        id={id}
        role="listbox"
        aria-label="Inscritos encontrados"
        className="max-h-64 overflow-auto overscroll-contain py-1"
      >
        {sugestoes.map((inscrito, i) => (
          <li
            key={inscrito.id}
            id={`${id}-opcao-${i}`}
            role="option"
            aria-selected={i === indice}
            onMouseDown={(event) => {
              event.preventDefault()
              onEscolher(inscrito)
            }}
            onMouseMove={() => onApontar(i)}
            className={`cursor-pointer px-3 py-2 text-sm ${
              i === indice ? 'bg-brand-600/15 text-ink-900' : 'text-ink-700'
            }`}
          >
            <span className="font-semibold">
              {inscrito.firstName} {inscrito.lastName}
            </span>
            {inscrito.company ? <span className="text-ink-600"> — {inscrito.company}</span> : null}
            <span className="block truncate text-xs text-ink-500">
              {[inscrito.email, formatPhoneBr(inscrito.phone), inscrito.jobTitle]
                .filter(Boolean)
                .join(' · ') || 'Sem e-mail nem telefone na lista'}
            </span>
          </li>
        ))}
      </ul>
      <p className="border-t border-ink-100 bg-ink-50 px-3 py-1.5 text-xs text-ink-500">
        ↓ ↑ escolhe · Enter preenche · Esc fecha
      </p>
    </div>
  )
}

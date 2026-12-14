/**
 * Painel ao vivo da Central.
 *
 * Mostra os cadastros chegando dos balcões, o total do evento e o estado de
 * cada balcão. A própria Central também atende pela aba Cadastro, então o que
 * foi credenciado aqui tem cartão próprio — "Esta máquina" — ao lado deles.
 *
 * Clicar num cartão filtra a lista; "Todos" volta à visão geral.
 */

import { useCallback, useEffect, useState } from 'react'

import { fullName } from '@shared/normalize'
import { formatTimeBr } from '@shared/time'
import type { AppStatus, CounterState, CounterStatus, Participant } from '@shared/types'
import type { ServerState } from '@shared/ipc'

import { Button } from '../components/Button'
import { Modal } from '../components/Modal'

const ATUALIZACAO_MS = 3_000
const LIMITE_LISTA = 200

/**
 * `null` é um filtro de verdade (cadastros feitos na própria Central), então
 * a ausência de filtro precisa de um valor próprio.
 */
const TODOS = Symbol('todos')
type Filtro = typeof TODOS | string | null

const ESTADO: Record<CounterState, { rotulo: string; classe: string; selecionado: string }> = {
  ativo: {
    rotulo: 'ativo',
    classe: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    selecionado: 'ring-2 ring-emerald-500'
  },
  'sem-contato': {
    rotulo: 'sem contato',
    classe: 'border-amber-200 bg-amber-50 text-amber-900',
    selecionado: 'ring-2 ring-amber-500'
  },
  desconectado: {
    rotulo: 'desconectado',
    classe: 'border-red-200 bg-red-50 text-red-800',
    selecionado: 'ring-2 ring-red-500'
  }
}

interface PainelProps {
  status: AppStatus | null
  /** Nome desta máquina, como os balcões a enxergam na rede. */
  localName: string
}

export function Painel({ status, localName }: PainelProps): React.JSX.Element {
  const [recentes, setRecentes] = useState<Participant[]>([])
  const [balcoes, setBalcoes] = useState<CounterStatus[]>([])
  const [servidor, setServidor] = useState<ServerState | null>(null)
  const [enderecos, setEnderecos] = useState<string[]>([])
  const [filtro, setFiltro] = useState<Filtro>(TODOS)
  const [removendo, setRemovendo] = useState<CounterStatus | null>(null)

  const atualizar = useCallback(async (alvo: Filtro) => {
    const [lista, counters, estado] = await Promise.all([
      window.api.recent(LIMITE_LISTA, alvo === TODOS ? undefined : alvo),
      window.api.counters(),
      window.api.serverState()
    ])
    setRecentes(lista)
    setBalcoes(counters)
    setServidor(estado)
  }, [])

  useEffect(() => {
    void window.api.localAddresses().then(setEnderecos)
  }, [])

  // O filtro entra na dependência: trocar de balcão recarrega na hora, e o
  // mesmo intervalo mantém o que está na tela sempre atual.
  useEffect(() => {
    void atualizar(filtro)
    const timer = setInterval(() => void atualizar(filtro), ATUALIZACAO_MS)
    return () => clearInterval(timer)
  }, [atualizar, filtro, status?.totalRegistered])

  const ativos = balcoes.filter((b) => b.state === 'ativo').length
  const totalFiltrado =
    filtro === TODOS
      ? (status?.totalRegistered ?? 0)
      : filtro === null
        ? (status?.registeredHere ?? 0)
        : recentes.length

  // Cadastros com o mesmo e-mail em mais de um registro da lista exibida.
  const repetidos = new Set(
    Object.entries(
      recentes.reduce<Record<string, number>>((acc, p) => {
        const chave = p.email.toLowerCase()
        if (!chave) return acc
        acc[chave] = (acc[chave] ?? 0) + 1
        return acc
      }, {})
    )
      .filter(([, n]) => n > 1)
      .map(([email]) => email)
  )

  const nomeDaMaquina = localName.trim() || 'esta máquina'
  const nomeDoFiltro =
    filtro === TODOS ? 'todos os balcões' : filtro === null ? nomeDaMaquina : filtro

  return (
    <div className="flex h-full flex-col gap-4 p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-white">Painel do evento</h1>
          <p className="mt-1 text-sm text-ink-300">
            Os cadastros dos balcões aparecem aqui conforme chegam, junto com os
            desta máquina.
          </p>
        </div>
        <Button variant="secondary" onClick={() => void atualizar(filtro)}>
          Atualizar agora
        </Button>
      </header>

      {servidor && !servidor.running ? (
        <p className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
          <strong>A Central não está recebendo.</strong>{' '}
          {servidor.error ?? 'O servidor não foi iniciado.'} Os balcões continuam cadastrando e
          imprimindo normalmente — eles enviam tudo assim que isto voltar.
        </p>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-3">
        <Cartao titulo="Total do evento" valor={status?.totalRegistered ?? 0} />
        <Cartao titulo="Hoje" valor={status?.registeredToday ?? 0} />
        <Cartao
          titulo="Balcões ativos"
          valor={ativos}
          detalhe={
            balcoes.length > ativos ? `de ${balcoes.length} conhecidos` : undefined
          }
        />
      </section>

      <section className="rounded-xl border border-ink-700 bg-white p-4">
        <h2 className="text-sm font-semibold text-ink-800">Balcões</h2>

        <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <li>
            <CartaoBalcao
              titulo="Todos"
              detalhe={`${balcoes.length} balcão(ões) · visão geral`}
              valor={status?.totalRegistered ?? 0}
              classe="border-ink-200 bg-ink-50 text-ink-800"
              selecionado={filtro === TODOS}
              anelSelecionado="ring-2 ring-brand-500"
              onClick={() => setFiltro(TODOS)}
            />
          </li>

          {/*
            Cadastros feitos na própria Central. Fica sempre visível, com ou
            sem balcões na rede, porque é por aqui que a organização encontra
            o que ela mesma credenciou.
          */}
          <li>
            <CartaoBalcao
              titulo={nomeDaMaquina}
              detalhe="esta máquina · cadastrado aqui"
              valor={status?.registeredHere ?? 0}
              classe="border-sky-200 bg-sky-50 text-sky-900"
              selecionado={filtro === null}
              anelSelecionado="ring-2 ring-sky-600"
              onClick={() => setFiltro(null)}
            />
          </li>

          {balcoes.map((balcao) => {
              const visual = ESTADO[balcao.state]
              return (
                // O botão de remover fica ao lado do cartão, não dentro dele:
                // um botão aninhado em outro não é HTML válido nem acessível.
                <li key={balcao.name} className="relative">
                  <CartaoBalcao
                    titulo={balcao.name}
                    detalhe={`${visual.rotulo} · ${
                      balcao.state === 'desconectado' ? 'saiu às ' : 'visto às '
                    }${formatTimeBr(balcao.disconnectedAt ?? balcao.lastSeenAt)}`}
                    valor={balcao.received}
                    classe={visual.classe}
                    selecionado={filtro === balcao.name}
                    anelSelecionado={visual.selecionado}
                    onClick={() => setFiltro(balcao.name)}
                  />
                  <button
                    type="button"
                    onClick={() => setRemovendo(balcao)}
                    title={`Remover ${balcao.name} da lista`}
                    aria-label={`Remover ${balcao.name} da lista`}
                    className="absolute top-1 right-1 rounded-md px-1.5 py-0.5 text-xs leading-none text-ink-500 opacity-70 hover:bg-white hover:text-red-700 hover:opacity-100"
                  >
                    ✕
                  </button>
                </li>
              )
            })}
        </ul>

        {balcoes.length === 0 ? (
          <p className="mt-3 text-sm text-ink-500">
            Nenhum balcão conectado ainda.
            {enderecos.length > 0 ? (
              <>
                {' '}
                Nos balcões, informe o endereço desta máquina:{' '}
                <strong className="font-mono">{enderecos.join(' ou ')}</strong>.
              </>
            ) : null}
          </p>
        ) : null}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-300">
          Mostrando <strong className="text-white">{nomeDoFiltro}</strong> — {totalFiltrado}{' '}
          cadastro(s)
          {recentes.length === LIMITE_LISTA ? ` (últimos ${LIMITE_LISTA})` : ''}
        </p>
        {filtro !== TODOS ? (
          <Button variant="ghost" onClick={() => setFiltro(TODOS)}>
            Ver todos
          </Button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-ink-700 bg-white">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 bg-ink-50 text-left text-xs tracking-wide text-ink-500 uppercase">
            <tr>
              <th className="px-4 py-3">Hora</th>
              <th className="px-4 py-3">Nome</th>
              <th className="px-4 py-3">Empresa / Cargo</th>
              <th className="px-4 py-3">E-mail</th>
              <th className="px-4 py-3">Balcão</th>
            </tr>
          </thead>
          <tbody>
            {recentes.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-ink-400">
                  {filtro === TODOS
                    ? 'Nenhum cadastro ainda.'
                    : `Nenhum cadastro de ${nomeDoFiltro} ainda.`}
                </td>
              </tr>
            ) : null}

            {recentes.map((p) => (
              <tr key={p.id} className="border-t border-ink-100">
                <td className="px-4 py-2 whitespace-nowrap text-ink-600">
                  {formatTimeBr(p.createdAt)}
                </td>
                <td className="px-4 py-2 font-medium text-ink-900">
                  {fullName(p)}
                  {repetidos.has(p.email.toLowerCase()) ? (
                    <span
                      className="ml-2 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800"
                      title="Este e-mail aparece em mais de um cadastro. A etiqueta já foi impressa; confira se é a mesma pessoa."
                    >
                      possível duplicado
                    </span>
                  ) : null}
                </td>
                <td className="px-4 py-2 text-ink-600">
                  {p.company || <span className="text-ink-300">—</span>}
                  {p.jobTitle ? (
                    <span className="block text-xs text-ink-400">{p.jobTitle}</span>
                  ) : null}
                </td>
                <td className="px-4 py-2 text-ink-600">{p.email}</td>
                <td className="px-4 py-2 text-ink-600">
                  {p.origin ?? <span className="text-ink-300">esta máquina</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {removendo ? (
        <Modal
          title={`Remover ${removendo.name} da lista?`}
          tone="warning"
          onClose={() => setRemovendo(null)}
          footer={
            <>
              <Button
                variant="danger"
                onClick={() => {
                  const alvo = removendo.name
                  setRemovendo(null)
                  void window.api.forgetCounter(alvo).then(() => {
                    // Se o filtro apontava para ele, volta à visão geral.
                    setFiltro((atual) => (atual === alvo ? TODOS : atual))
                    void atualizar(filtro === alvo ? TODOS : filtro)
                  })
                }}
              >
                Remover da lista
              </Button>
              <Button variant="ghost" onClick={() => setRemovendo(null)}>
                Cancelar
              </Button>
            </>
          }
        >
          <p>
            Os <strong>{removendo.received} cadastro(s)</strong> que vieram deste balcão{' '}
            <strong>continuam</strong> na consulta e na planilha, com a origem preservada. Isto
            apaga apenas o cartão do painel.
          </p>
          <p className="mt-2 text-sm text-ink-500">
            {removendo.state === 'ativo'
              ? 'Atenção: este balcão ainda está ativo. Ele vai reaparecer no próximo sinal — remova depois de desconectá-lo.'
              : 'Se ele voltar a dar sinal, aparece de novo automaticamente.'}
          </p>
        </Modal>
      ) : null}

      <p className="text-xs text-ink-400">
        Planilha consolidada: <span className="font-mono">{status?.excelPath ?? '—'}</span>
        {status?.excelPending ? ` · ${status.excelPending} linha(s) aguardando gravação` : null}
      </p>
    </div>
  )
}

function Cartao({
  titulo,
  valor,
  detalhe
}: {
  titulo: string
  valor: number
  detalhe?: string
}): React.JSX.Element {
  return (
    <div className="rounded-xl border border-ink-700 bg-white px-4 py-3">
      <p className="text-xs font-semibold tracking-wide text-ink-500 uppercase">{titulo}</p>
      <p className="mt-1 text-3xl font-bold text-ink-900">{valor}</p>
      {detalhe ? <p className="text-xs text-ink-400">{detalhe}</p> : null}
    </div>
  )
}

function CartaoBalcao({
  titulo,
  detalhe,
  valor,
  classe,
  selecionado,
  anelSelecionado,
  onClick
}: {
  titulo: string
  detalhe: string
  valor: number
  classe: string
  selecionado: boolean
  anelSelecionado: string
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selecionado}
      className={`w-full rounded-lg border py-2 pr-9 pl-3 text-left text-sm transition-shadow ${classe} ${
        selecionado ? anelSelecionado : 'hover:shadow-sm'
      }`}
    >
      <span className="flex items-center justify-between gap-2">
        <strong>{titulo}</strong>
        <span>{valor}</span>
      </span>
      <span className="block text-xs opacity-80">{detalhe}</span>
    </button>
  )
}

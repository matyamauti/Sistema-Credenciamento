/**
 * Configuração de rede: papel da máquina, Central e pareamento.
 *
 * O balcão funciona sem nada disto preenchido — é exatamente como o aplicativo
 * se comportava antes da rede existir. A Central é aditiva.
 */

import { useCallback, useEffect, useState } from 'react'

import type { ServerState } from '@shared/ipc'
import type { DiscoveredServer } from '@shared/sync'
import { formatAddress } from '@shared/sync'
import type { AppRole, AppSettings, SyncStatus } from '@shared/types'

import { Button } from './Button'

const ESTADO_SYNC: Record<SyncStatus['state'], { texto: string; classe: string }> = {
  desligado: {
    texto: 'Sem Central — este notebook trabalha sozinho',
    classe: 'border-ink-200 bg-ink-50 text-ink-600'
  },
  conectado: {
    texto: 'Conectado à Central, tudo enviado',
    classe: 'border-emerald-200 bg-emerald-50 text-emerald-800'
  },
  pendente: {
    texto: 'Cadastros aguardando envio',
    classe: 'border-amber-200 bg-amber-50 text-amber-900'
  },
  erro: {
    texto: 'Falha ao falar com a Central',
    classe: 'border-red-200 bg-red-50 text-red-700'
  }
}

interface SecaoRedeProps {
  settings: AppSettings
  draft: AppSettings
  sync: SyncStatus | null
  busy: boolean
  onDraft: (patch: Partial<AppSettings>) => void
  onSaveNow: (patch: Partial<AppSettings>) => Promise<void>
  /** Recarrega as configurações depois de uma ação que as altera sozinha. */
  onSettingsChanged: () => Promise<void>
  onMessage: (texto: string) => void
}

export function SecaoRede({
  settings,
  draft,
  sync,
  busy,
  onDraft,
  onSaveNow,
  onSettingsChanged,
  onMessage
}: SecaoRedeProps): React.JSX.Element {
  const [encontrados, setEncontrados] = useState<DiscoveredServer[]>([])
  const [procurando, setProcurando] = useState(false)
  const [servidor, setServidor] = useState<ServerState | null>(null)
  const [enderecos, setEnderecos] = useState<string[]>([])

  const atualizarCentral = useCallback(async () => {
    const [estado, locais] = await Promise.all([
      window.api.serverState(),
      window.api.localAddresses()
    ])
    setServidor(estado)
    setEnderecos(locais)
  }, [])

  useEffect(() => {
    if (settings.role !== 'central') return
    void atualizarCentral()
    const timer = setInterval(() => void atualizarCentral(), 5_000)
    return () => clearInterval(timer)
  }, [atualizarCentral, settings.role])

  const procurar = async (): Promise<void> => {
    setProcurando(true)
    setEncontrados([])
    try {
      const lista = await window.api.discoverServers()
      setEncontrados(lista)
      if (lista.length === 0) {
        onMessage(
          'Nenhuma Central encontrada na rede. Digite o endereço manualmente — algumas redes bloqueiam a busca automática.'
        )
      }
    } finally {
      setProcurando(false)
    }
  }

  const testar = async (): Promise<void> => {
    const resultado = await window.api.testServer(draft.serverAddress)
    onMessage(resultado.message)
  }

  const desconectar = async (): Promise<void> => {
    const resultado = await window.api.disconnectFromCentral()
    // O endereço é limpo no processo principal; recarregar deixa a tela
    // coerente sem o operador precisar salvar nada.
    await onSettingsChanged()
    onMessage(resultado.message)
  }

  const estado = sync ? ESTADO_SYNC[sync.state] : ESTADO_SYNC.desligado

  return (
    <section className="@container min-w-0 rounded-xl border border-ink-200 bg-white p-4 [overflow-wrap:anywhere] sm:p-5">
      <h2 className="mb-1 text-base font-semibold text-ink-900">Rede do evento</h2>
      <p className="mb-4 text-sm text-ink-500">
        Deixe em branco para este notebook trabalhar sozinho, como antes.
      </p>

      <fieldset className="mb-5">
        <legend className="mb-2 text-sm font-semibold text-ink-700">Papel desta máquina</legend>
        <div className="grid gap-2 @min-[24rem]:grid-cols-2">
          <OpcaoPapel
            valor="balcao"
            atual={draft.role}
            titulo="Balcão"
            descricao="Credencia e imprime. Envia os cadastros para a Central."
            onChange={(role) => onDraft({ role })}
          />
          <OpcaoPapel
            valor="central"
            atual={draft.role}
            titulo="Central"
            descricao="Recebe os cadastros dos balcões e consolida a planilha."
            onChange={(role) => onDraft({ role })}
          />
        </div>
      </fieldset>

      <label className="mb-5 flex max-w-md flex-col gap-1">
        <span className="text-sm font-semibold text-ink-700">
          {draft.role === 'central' ? 'Nome desta Central' : 'Nome deste balcão'}
        </span>
        <input
          value={draft.counterName}
          onChange={(event) => onDraft({ counterName: event.target.value })}
          placeholder="Balcão 1"
          className="field-input"
        />
        <span className="text-xs text-ink-400">
          {draft.role === 'central'
            ? 'Aparece nos balcões quando eles encontram esta Central.'
            : 'Identifica a origem de cada cadastro no painel.'}
        </span>
      </label>

      {draft.role === 'central' ? (
        <div className="space-y-4">
          <div
            className={`rounded-lg border px-3 py-2 text-sm ${
              servidor?.running
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {servidor?.running
              ? `Recebendo cadastros na porta ${servidor.port}.`
              : (servidor?.error ?? 'A Central ainda não está recebendo.')}
          </div>

          {enderecos.length > 0 ? (
            <div>
              <p className="text-sm font-semibold text-ink-700">Endereço para os balcões</p>
              <p className="mt-1 text-sm text-ink-600">
                Em rede de hotel a busca automática quase sempre falha. Digite nos balcões:
              </p>
              <ul className="mt-1 font-mono text-sm text-ink-900">
                {enderecos.map((endereco) => (
                  <li key={endereco}>{endereco}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div>
            <p className="text-sm font-semibold text-ink-700">Código de pareamento</p>
            <p className="mt-1 text-sm text-ink-600">
              Os balcões precisam deste código para enviar cadastros.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <span className="rounded-lg border border-ink-200 bg-ink-50 px-4 py-2 font-mono text-xl tracking-widest text-ink-900">
                {settings.pairingCode || '— nenhum —'}
              </span>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void onSaveNow({}).then(async () => {
                    await window.api.newPairingCode()
                    onMessage(
                      'Novo código gerado. Os balcões param de enviar até que o novo código ' +
                        'seja digitado em cada um.'
                    )
                  })
                }
              >
                Gerar novo código
              </Button>
            </div>
            {settings.pairingCode ? (
              <p className="mt-2 text-xs text-amber-700">
                Gerar um novo código <strong>desconecta</strong> os balcões que estão usando o
                atual: cada um precisa do código novo para voltar a enviar.
              </p>
            ) : (
              <p className="mt-2 text-xs text-amber-700">
                Sem código, qualquer aplicativo na mesma rede pode enviar cadastros.
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className={`rounded-lg border px-3 py-2 text-sm ${estado.classe}`}>
            {estado.texto}
            {sync && sync.pending > 0 ? ` · ${sync.pending} na fila` : ''}
            {sync?.lastError ? ` · ${sync.lastError}` : ''}
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
              <span className="text-sm font-semibold text-ink-700">Endereço da Central</span>
              <input
                value={draft.serverAddress}
                onChange={(event) => onDraft({ serverAddress: event.target.value })}
                placeholder="192.168.0.12:45777"
                className="field-input font-mono"
              />
            </label>
            <Button variant="secondary" disabled={procurando} onClick={() => void procurar()}>
              {procurando ? 'Procurando…' : 'Procurar na rede'}
            </Button>
            <Button
              variant="secondary"
              disabled={busy || !draft.serverAddress.trim()}
              onClick={() => void testar()}
            >
              Testar conexão
            </Button>
            {settings.serverAddress.trim() ? (
              <Button variant="danger" disabled={busy} onClick={() => void desconectar()}>
                Desconectar
              </Button>
            ) : null}
          </div>

          {settings.serverAddress.trim() ? (
            <p className="text-xs text-ink-500">
              Desconectar avisa a Central na hora — ela passa a mostrar este balcão como
              desconectado — e este notebook volta a trabalhar sozinho. Os cadastros já feitos
              continuam aqui e na Central.
            </p>
          ) : null}

          {encontrados.length > 0 ? (
            <ul className="grid gap-2">
              {encontrados.map((servidorEncontrado) => {
                const endereco = formatAddress(
                  servidorEncontrado.address,
                  servidorEncontrado.port
                )
                return (
                  <li
                    key={endereco}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-ink-200 px-3 py-2 text-sm"
                  >
                    <span>
                      <strong>{servidorEncontrado.serverName}</strong>
                      {servidorEncontrado.eventName ? ` — ${servidorEncontrado.eventName}` : ''}
                      <span className="block font-mono text-xs text-ink-500">{endereco}</span>
                    </span>
                    <Button
                      variant="primary"
                      onClick={() => {
                        onDraft({ serverAddress: endereco })
                        setEncontrados([])
                      }}
                    >
                      Usar esta
                    </Button>
                  </li>
                )
              })}
            </ul>
          ) : null}

          <label className="flex max-w-xs flex-col gap-1">
            <span className="text-sm font-semibold text-ink-700">Código de pareamento</span>
            <input
              value={draft.pairingCode}
              onChange={(event) => onDraft({ pairingCode: event.target.value.toUpperCase() })}
              placeholder="ABC234"
              maxLength={12}
              className="field-input font-mono tracking-widest uppercase"
            />
            <span className="text-xs text-ink-400">Mostrado na Central, em Configurações.</span>
          </label>

          {sync && sync.pending > 0 ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void window.api.syncNow().then((resultado) => {
                  onMessage(
                    resultado.pending === 0
                      ? 'Tudo enviado à Central.'
                      : `Ainda faltam ${resultado.pending}. ${resultado.lastError ?? ''}`
                  )
                })
              }
            >
              Enviar agora
            </Button>
          ) : null}
        </div>
      )}

      <p className="mt-5 border-t border-ink-100 pt-3 text-xs text-ink-500">
        Os dados trafegam sem criptografia na rede local. Use um roteador ou celular próprio com
        senha WPA2, não o Wi-Fi aberto do local.
      </p>
    </section>
  )
}

function OpcaoPapel({
  valor,
  atual,
  titulo,
  descricao,
  onChange
}: {
  valor: AppRole
  atual: AppRole
  titulo: string
  descricao: string
  onChange: (role: AppRole) => void
}): React.JSX.Element {
  const selecionado = atual === valor
  return (
    <label
      className={`cursor-pointer rounded-lg border px-3 py-3 text-sm ${
        selecionado ? 'border-brand-500 bg-brand-500/5' : 'border-ink-200 hover:bg-ink-50'
      }`}
    >
      <span className="flex items-center gap-2 font-semibold text-ink-900">
        <input
          type="radio"
          name="papel"
          value={valor}
          checked={selecionado}
          onChange={() => onChange(valor)}
        />
        {titulo}
      </span>
      <span className="mt-1 block text-xs text-ink-500">{descricao}</span>
    </label>
  )
}

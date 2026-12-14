import { useCallback, useEffect, useRef, useState } from 'react'

import type { ViewSettings } from '@shared/ipc'
import type { AppSettings, AppStatus } from '@shared/types'

import eventIcon from './assets/favicon.png'
import { PinDialog } from './components/PinDialog'
import { Configuracoes } from './screens/Configuracoes'
import { Consulta } from './screens/Consulta'
import { Credenciamento } from './screens/Credenciamento'
import { Painel } from './screens/Painel'

type Screen = 'cadastro' | 'painel' | 'consulta' | 'config'

interface Tab {
  id: Screen
  label: string
  hint: string
  /**
   * Área da organização: exige o PIN. Cadastro é a única tela livre, porque é
   * a que fica aberta diante da fila — inclusive na Central, que também atende.
   */
  restricted?: boolean
}

const CADASTRO_TAB: Tab = { id: 'cadastro', label: 'Cadastro', hint: 'Ctrl+1' }

const BALCAO_TABS: Tab[] = [
  CADASTRO_TAB,
  { id: 'config', label: 'Configurações', hint: 'Ctrl+3', restricted: true }
]

const CENTRAL_TABS: Tab[] = [
  CADASTRO_TAB,
  { id: 'painel', label: 'Painel', hint: 'Ctrl+2', restricted: true },
  { id: 'consulta', label: 'Consulta', hint: 'Ctrl+3', restricted: true },
  { id: 'config', label: 'Configurações', hint: 'Ctrl+4', restricted: true }
]

export function App(): React.JSX.Element {
  const [selectedScreen, setScreen] = useState<Screen>('cadastro')
  const [status, setStatus] = useState<AppStatus | null>(null)
  const [viewSettings, setViewSettings] = useState<ViewSettings | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null)
  /** Tela pedida enquanto o PIN está na tela; `null` = nenhum pedido aberto. */
  const [pinTarget, setPinTarget] = useState<Screen | null>(null)
  const [unlocked, setUnlocked] = useState(false)
  const tabButtons = useRef<Partial<Record<Screen, HTMLButtonElement | null>>>({})

  const refreshView = useCallback(async () => {
    const [next, url] = await Promise.all([window.api.getViewSettings(), window.api.backgroundUrl()])
    setViewSettings(next)
    setBackgroundUrl(url)
  }, [])

  const refreshSettings = useCallback(async () => {
    const [next] = await Promise.all([window.api.getSettings(), refreshView()])
    setSettings(next)
  }, [refreshView])

  useEffect(() => {
    void refreshView()
    void window.api.getStatus().then(setStatus)
    return window.api.onStatus(setStatus)
  }, [refreshView])

  const isCentral = viewSettings?.role === 'central'
  const tabs = isCentral ? CENTRAL_TABS : BALCAO_TABS
  const screen = tabs.some((tab) => tab.id === selectedScreen) ? selectedScreen : 'cadastro'
  const pinOpen = pinTarget !== null

  /**
   * Volta a trancar as áreas restritas. Acontece ao retornar ao cadastro: o
   * notebook fica pronto para o próximo participante sem deixar o painel, a
   * consulta e as configurações abertos para quem senta na frente dele.
   */
  const lock = useCallback(() => {
    setUnlocked(false)
    setSettings(null)
    void window.api.lockSettings()
  }, [])

  const navigate = useCallback(
    (next: Screen) => {
      if (next === screen || pinOpen) return
      const tab = tabs.find(({ id }) => id === next)
      if (!tab) return
      if (tab.restricted && !unlocked) {
        setPinTarget(next)
        return
      }
      if (!tab.restricted) lock()
      setScreen(next)
    },
    [lock, pinOpen, screen, tabs, unlocked]
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (pinOpen || !event.ctrlKey || event.altKey || event.shiftKey) return
      const tab = tabs.find(({ hint }) => hint === `Ctrl+${event.key}`)
      if (!tab) return
      event.preventDefault()
      navigate(tab.id)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate, pinOpen, tabs])

  const sync = status?.sync
  const syncAttention = sync && (sync.state === 'pendente' || sync.state === 'erro') ? 1 : 0
  const attention =
    (status?.excelPending ?? 0) + (status?.unconfirmedPrints ?? 0) + syncAttention
  const eventName = viewSettings?.eventName.trim() || 'EmpreendaSim'
  const pinArea = tabs.find(({ id }) => id === pinTarget)?.label ?? 'Configurações'

  return (
    <div className="app-shell">
      <header className="app-header" inert={pinOpen}>
        <div className="app-header-inner">
          <div className="app-brand">
            <img className="app-brand-mark" src={eventIcon} alt="" />
            <span>{eventName}</span>
          </div>
          <nav aria-label="Seções do credenciamento" className="app-nav">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                ref={(element) => {
                  tabButtons.current[tab.id] = element
                }}
                type="button"
                onClick={() => navigate(tab.id)}
                title={`${tab.label} (${tab.hint})`}
                aria-current={screen === tab.id ? 'page' : undefined}
                className="app-nav-button"
              >
                {tab.label}
                {tab.id === 'config' && attention > 0 ? (
                  <span
                    className="app-nav-count"
                    aria-label={`${attention} pendências`}
                    title={`${status?.excelPending ?? 0} pendência(s) de planilha, ${status?.unconfirmedPrints ?? 0} impressão(ões) a confirmar${
                      syncAttention ? ', envio à Central pendente' : ''
                    }`}
                  >
                    {attention > 99 ? '99+' : attention}
                  </span>
                ) : null}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="min-h-0 flex-1" inert={pinOpen}>
        {screen === 'cadastro' ? (
          <Credenciamento
            backgroundUrl={backgroundUrl}
            scrimOpacity={viewSettings?.scrimOpacity ?? 0.55}
          />
        ) : null}

        {screen === 'painel' ? (
          <Painel status={status} localName={viewSettings?.counterName ?? ''} />
        ) : null}

        {screen === 'consulta' ? <Consulta /> : null}

        {screen === 'config' && settings ? (
          <Configuracoes
            settings={settings}
            status={status}
            onSettingsChanged={refreshSettings}
          />
        ) : null}
      </main>
      {pinTarget ? (
        <PinDialog
          area={pinArea}
          onClose={() => {
            const alvo = pinTarget
            setPinTarget(null)
            requestAnimationFrame(() => tabButtons.current[alvo]?.focus())
          }}
          onUnlocked={(unlockedSettings) => {
            setSettings(unlockedSettings)
            setUnlocked(true)
            setScreen(pinTarget)
            setPinTarget(null)
          }}
        />
      ) : null}
    </div>
  )
}

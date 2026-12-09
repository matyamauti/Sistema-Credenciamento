import { useCallback, useEffect, useRef, useState } from 'react'

import type { ViewSettings } from '@shared/ipc'
import type { AppSettings, AppStatus } from '@shared/types'

import eventIcon from './assets/favicon.png'
import { SettingsPinDialog } from './components/SettingsPinDialog'
import { Configuracoes } from './screens/Configuracoes'
import { Consulta } from './screens/Consulta'
import { Credenciamento } from './screens/Credenciamento'
import { Painel } from './screens/Painel'

type Screen = 'cadastro' | 'painel' | 'consulta' | 'config'

interface Tab {
  id: Screen
  label: string
  hint: string
}

const CONFIG_TAB: Tab = { id: 'config', label: 'Configurações', hint: 'Ctrl+3' }

const BALCAO_TABS: Tab[] = [
  { id: 'cadastro', label: 'Cadastro', hint: 'Ctrl+1' },
  CONFIG_TAB
]

const CENTRAL_TABS: Tab[] = [
  { id: 'painel', label: 'Painel', hint: 'Ctrl+1' },
  { id: 'consulta', label: 'Consulta', hint: 'Ctrl+2' },
  CONFIG_TAB
]

export function App(): React.JSX.Element {
  const [selectedScreen, setScreen] = useState<Screen>('cadastro')
  const [status, setStatus] = useState<AppStatus | null>(null)
  const [viewSettings, setViewSettings] = useState<ViewSettings | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null)
  const [pinOpen, setPinOpen] = useState(false)
  const configButton = useRef<HTMLButtonElement>(null)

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
  const screen = tabs.some((tab) => tab.id === selectedScreen)
    ? selectedScreen
    : isCentral ? 'painel' : 'cadastro'

  const navigate = useCallback((next: Screen) => {
    if (next === screen || pinOpen) return
    if (next === 'config') {
      setPinOpen(true)
      return
    }
    if (screen === 'config') {
      setSettings(null)
      void window.api.lockSettings()
    }
    setScreen(next)
  }, [pinOpen, screen])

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
                ref={tab.id === 'config' ? configButton : undefined}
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

        {screen === 'painel' ? <Painel status={status} /> : null}

        {screen === 'consulta' ? <Consulta /> : null}

        {screen === 'config' && settings ? (
          <Configuracoes
            settings={settings}
            status={status}
            onSettingsChanged={refreshSettings}
          />
        ) : null}
      </main>
      {pinOpen ? (
        <SettingsPinDialog
          onClose={() => {
            setPinOpen(false)
            requestAnimationFrame(() => configButton.current?.focus())
          }}
          onUnlocked={(unlockedSettings) => {
            setSettings(unlockedSettings)
            setScreen('config')
            setPinOpen(false)
          }}
        />
      ) : null}
    </div>
  )
}

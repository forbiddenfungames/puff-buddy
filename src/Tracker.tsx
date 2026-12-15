import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import type { PrivacyOptions } from './components/PrivacySettings'
import { SettingsScreen } from './screens/SettingsScreen'
import { HistoryScreen } from './screens/HistoryScreen'
import { LiveScreen } from './screens/LiveScreen'
import { SessionDetail } from './screens/SessionDetail'
import { SetupScreen } from './screens/SetupScreen'
import type { JournalActions } from './sessionRules'
import type { useCloudStore } from './cloud/useCloudStore'
import { AccountMenu } from './components/AccountMenu'
import { AppLogo } from './components/AppLogo'
import { SignedOutNotice } from './components/SignedOutNotice'
import { emptyHistorySearch } from './historySearch'
import type { Session, Store } from './types'
import type { useNavigation } from './useNavigation'
import { trackScreen, trackUsage, type UsageScreen } from './analytics'
import { AggregateCountsNotice } from './components/UsageAnalytics'

export interface TrackerProps {
  store: Store
  actions: JournalActions
  recovery?: ReactNode
  privacy: PrivacyOptions
  saveState?: 'failed' | 'pending'
  sync: ReactNode
  account: Pick<ComponentProps<typeof AccountMenu>, 'auth' | 'cloud' | 'unsaved'>
  busy: boolean
  userId?: string
  historyLoaded?: boolean
  historyRequested?: boolean
  requestJournal?: () => void
  historyPage?: ReturnType<typeof useCloudStore>['historyPage']
  watchSession?: ReturnType<typeof useCloudStore>['watchSession']
  dataState?: 'loading' | 'cached'
  loadStrainHistory?: () => Promise<Pick<Session, 'strain'>[]>
}

export function Tracker({
  store,
  actions,
  account,
  sync,
  busy,
  userId,
  recovery,
  privacy,
  saveState,
  historyLoaded = true,
  historyRequested,
  requestJournal,
  historyPage,
  watchSession,
  dataState,
  loadStrainHistory,
  navigation,
}: TrackerProps & { navigation: ReturnType<typeof useNavigation> }) {
  const { view, navigate: setView, back } = navigation
  const [historySearch, setHistorySearch] = useState(emptyHistorySearch)
  const live = store.active
  useEffect(() => {
    if (busy || dataState === 'cached') return
    if (view.name === 'detail' && !store.sessions.some(s => s.id === view.id)) {
      setView({ name: live?.id === view.id ? 'session' : 'history' }, true)
    } else if (view.name === 'session' && view.dialog) {
      const dialog = view.dialog
      if (
        dialog.id !== live?.id ||
        (dialog.name === 'discard' && (!live || live.puffs.length < 2 || !live.puffs.some(p => p.n === dialog.puff)))
      ) {
        setView({ name: 'session' }, true)
      }
    }
  }, [view, store.sessions, live, busy, dataState, setView])
  const resume = (id: string) => {
    const resumed = actions.resumeSession(id)
    if (resumed) {
      trackUsage('journal_resumed')
      setView({ name: 'session' })
    }
    return resumed
  }
  const history = () => (
    <HistoryScreen
      store={store}
      page={historyLoaded ? undefined : historyPage}
      watchSession={watchSession}
      journalLoaded={historyLoaded}
      cached={dataState === 'cached'}
      tab={view.name === 'history' ? view.tab : undefined}
      onTabChange={tab => {
        if (view.name !== 'history' || (view.tab ?? 'sessions') !== tab) setView({ name: 'history', tab })
      }}
      strain={view.name === 'history' ? view.strain : undefined}
      onStrainChange={strain => setView({ name: 'history', strain })}
      search={historySearch}
      onSearchChange={next => {
        if (!historySearch.query.trim() && next.query.trim()) trackUsage('history_searched')
        if (next.query.trim() || next.filters.length || next.emotions.length) requestJournal?.()
        setHistorySearch(next)
      }}
      onOpenActive={() => setView({ name: 'session' })}
      onEdit={id => {
        setView({ name: 'detail', id })
        setView({ name: 'detail', id, editing: true })
      }}
    />
  )

  let content: JSX.Element
  let screen: UsageScreen | null
  if (view.name === 'detail') {
    const session = store.sessions.find(s => s.id === view.id)
    screen = session ? 'detail' : null
    content = session ? (
      <SessionDetail
        key={session.id}
        session={session}
        justFinished={view.justFinished}
        saveState={saveState}
        editing={view.editing ?? false}
        onEdit={() => setView({ ...view, editing: true })}
        onCloseEdit={() => back({ name: 'detail', id: session.id, justFinished: view.justFinished })}
        canResume={!live}
        onSave={numbers => actions.removePuffs(session.id, numbers)}
        onBack={() => back({ name: 'history' })}
        onDelete={() => {
          actions.deleteSession(session.id)
          back({ name: 'history' })
        }}
        onResume={() => resume(session.id)}
        onNew={() => setView({ name: 'session' })}
      />
    ) : (
      <p className="sync-copy" role="status">
        {dataState === 'cached' ? 'Reconnect to load this session.' : 'Loading session…'}
      </p>
    )
  } else if (view.name === 'settings') {
    screen = 'settings'
    content = (
      <SettingsScreen
        store={store}
        onImport={actions.importData}
        synced={!!userId}
        recovery={recovery}
        busy={busy}
        privacy={privacy}
        saveFailed={saveState === 'failed'}
        dataState={dataState}
        onRequestJournal={historyRequested || historyLoaded ? undefined : requestJournal}
      />
    )
  } else if (view.name === 'history') {
    screen = view.tab === 'statistics' ? 'statistics' : 'history'
    content = history()
  } else if (live) {
    screen = 'live'
    content = (
      <LiveScreen
        key={live.id}
        session={live}
        dialog={view.dialog}
        onOpenDialog={dialog => setView({ name: 'session', dialog })}
        onCloseDialog={() => back({ name: 'session' })}
        onMood={actions.addMood}
        onNote={actions.addNote}
        onRemove={actions.removeEvent}
        onAnother={actions.anotherPuff}
        onDone={endedAt => {
          const id = actions.finishSession(endedAt)
          if (id) {
            trackUsage('journal_finished')
            setView({ name: 'detail', id, justFinished: true }, true)
          }
          return !!id
        }}
        onDiscardPuff={actions.discardPuff}
      />
    )
  } else {
    screen = 'setup'
    content = (
      <>
        <SignedOutNotice auth={account.auth} />
        <SetupScreen
          onStart={input => {
            if (actions.startSession(input)) trackUsage('journal_started')
          }}
          sessions={store.sessions}
          userId={userId}
          loadStrainHistory={loadStrainHistory}
        />
      </>
    )
  }

  useEffect(() => {
    if (!busy && screen) trackScreen(screen)
  }, [busy, screen])

  const showActionbar = view.name === 'session' && !!live

  return (
    <div className="app">
      <header className="topbar">
        <button
          type="button"
          className="brand"
          onClick={() => setView({ name: 'session' })}
          aria-label={`Puff Buddy — ${live ? 'Live session' : 'New session'}`}
        >
          <AppLogo className="brand-mark" size={47} />
          <span className="brand-name">
            Puff <span className="brand-sub">Buddy</span>
          </span>
          {live && <span className="brand-live" title="Session in progress" />}
        </button>
        <div className="header-actions">
          <nav className="tabs" aria-label="Sections">
            <button
              type="button"
              className={'tab' + (view.name === 'session' ? ' is-on' : '')}
              aria-current={view.name === 'session' ? 'page' : undefined}
              onClick={() => setView({ name: 'session' })}
            >
              <span className="tab-icon" aria-hidden="true">
                {live ? '●' : '+'}
              </span>{' '}
              {live ? 'Live' : 'New session'}
            </button>
            <button
              type="button"
              className={'tab' + (view.name === 'history' || view.name === 'detail' ? ' is-on' : '')}
              aria-current={view.name === 'history' || view.name === 'detail' ? 'page' : undefined}
              onClick={() => setView({ name: 'history' })}
            >
              History
              {historyLoaded && !dataState && store.sessions.length > 0 && (
                <span className="tab-count">{store.sessions.length}</span>
              )}
            </button>
          </nav>
          <AccountMenu
            {...account}
            settingsActive={view.name === 'settings'}
            onSettings={() => setView({ name: 'settings' })}
          />
        </div>
      </header>
      {sync}
      {view.name !== 'settings' && <AggregateCountsNotice />}
      <main className={'main' + (showActionbar ? ' has-actionbar' : '')}>
        <fieldset
          className="tracker-fields"
          disabled={busy && view.name !== 'settings' && view.name !== 'history'}
          aria-busy={busy}
        >
          {content}
        </fieldset>
      </main>
      <div className="app-footer">
        v{__APP_VERSION__} · Built{' '}
        <time dateTime={__BUILD_TIME__}>{__BUILD_TIME__.replace('T', ' ').slice(0, 19)} UTC</time>
      </div>
    </div>
  )
}

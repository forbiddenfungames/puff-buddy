import { useState } from 'react'
import { HistoryScreen } from './screens/HistoryScreen'
import { LiveScreen } from './screens/LiveScreen'
import { SessionDetail } from './screens/SessionDetail'
import { SetupScreen } from './screens/SetupScreen'
import { useStore } from './useStore'

type View = { name: 'session' } | { name: 'history' } | { name: 'detail'; id: string; justFinished?: boolean }

export default function App() {
  const { store, actions } = useStore()
  const [view, setView] = useState<View>({ name: 'session' })
  const live = store.active

  let content: JSX.Element
  if (view.name === 'detail') {
    const session = store.sessions.find(s => s.id === view.id)
    content = session ? (
      <SessionDetail
        session={session}
        justFinished={view.justFinished}
        onBack={() => setView({ name: 'history' })}
        onDelete={() => {
          actions.deleteSession(session.id)
          setView({ name: 'history' })
        }}
        onResume={() => {
          actions.resumeSession(session.id)
          setView({ name: 'session' })
        }}
        onNew={() => setView({ name: 'session' })}
      />
    ) : (
      <HistoryScreen
        sessions={store.sessions}
        onOpen={id => setView({ name: 'detail', id })}
        onExport={actions.exportJSON}
        onImport={actions.importSessions}
      />
    )
  } else if (view.name === 'history') {
    content = (
      <HistoryScreen
        sessions={store.sessions}
        onOpen={id => setView({ name: 'detail', id })}
        onExport={actions.exportJSON}
        onImport={actions.importSessions}
      />
    )
  } else if (live) {
    content = (
      <LiveScreen
        session={live}
        onMood={actions.addMood}
        onNote={actions.addNote}
        onRemove={actions.removeEvent}
        onAnother={actions.anotherPuff}
        onDone={() => {
          const id = actions.finishSession()
          if (id) setView({ name: 'detail', id, justFinished: true })
        }}
        onDiscard={actions.discardSession}
      />
    )
  } else {
    content = <SetupScreen onStart={actions.startSession} lastStrain={store.sessions[0]?.strain} />
  }

  const showActionbar = view.name === 'session' && !!live

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          Puff Tracker
          {live && <span className="brand-live" title="Session in progress" />}
        </div>
        <nav className="tabs" aria-label="Sections">
          <button
            type="button"
            className={'tab' + (view.name === 'session' ? ' is-on' : '')}
            onClick={() => setView({ name: 'session' })}
          >
            {live ? 'Live' : 'New session'}
          </button>
          <button
            type="button"
            className={'tab' + (view.name === 'history' || view.name === 'detail' ? ' is-on' : '')}
            onClick={() => setView({ name: 'history' })}
          >
            History
            {store.sessions.length > 0 && <span className="tab-count">{store.sessions.length}</span>}
          </button>
        </nav>
      </header>
      <main className={'main' + (showActionbar ? ' has-actionbar' : '')}>{content}</main>
    </div>
  )
}

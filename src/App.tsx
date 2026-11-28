import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './lib/supabase'
import InstallPrompt from './InstallPrompt'
import Movies from './Movies'
import Projects from './Projects'
import Settings from './Settings'
import ShoppingList from './ShoppingList'
import { BackToClose } from './lib/back'
import { transition } from './lib/motion'
import { getSnapshot, startStore, stopStore, subscribe } from './lib/store'

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
    })
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  if (loading) return null
  if (!session) {
    return (
      <main className="app">
        <header className="brand">
          <Brand />
        </header>
        <Login />
      </main>
    )
  }
  return <Home session={session} />
}

function Brand() {
  return (
    <div className="brand-name">
      <img src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" />
      <h1>
        Maja<span>Dor</span>
      </h1>
    </div>
  )
}

type Page = 'shopping' | 'movies' | 'projects'
/** Left to right, as in the bottom menu: decides which way a page slides in. */
const PAGES: Page[] = ['shopping', 'movies', 'projects']

function Home({ session }: { session: Session }) {
  const [page, setPage] = useState<Page>('shopping')
  const [shopView, setShopView] = useState<'list' | 'bought'>('list')
  const [projectView, setProjectView] = useState<'todo' | 'done'>('todo')
  const [settings, setSettings] = useState(false)
  const [searching, setSearching] = useState(false)
  const { items, projects, error } = useSyncExternalStore(subscribe, getSnapshot)
  const userId = session.user.id

  useEffect(() => {
    startStore(userId)
  }, [userId])

  const toBuy = items.filter((i) => !i.bought_at).length
  const toDo = projects.filter((p) => !p.done_at).length

  function go(to: Page) {
    if (to === page && !settings) return window.scrollTo(0, 0)
    const move = settings ? 'fade' : PAGES.indexOf(to) > PAGES.indexOf(page) ? 'forward' : 'back'
    transition(move, () => {
      setPage(to)
      setSettings(false)
      setSearching(false)
      window.scrollTo(0, 0)
    })
  }

  // The two tabs at the top of a page: the list slides the way the tab lies.
  function showShop(view: 'list' | 'bought') {
    if (view !== shopView) transition(view === 'bought' ? 'sub-forward' : 'sub-back', () => setShopView(view))
  }

  function showProjects(view: 'todo' | 'done') {
    if (view !== projectView) {
      transition(view === 'done' ? 'sub-forward' : 'sub-back', () => setProjectView(view))
    }
  }

  const toggleSettings = () => transition('fade', () => setSettings((open) => !open))

  return (
    <main className="app">
      <InstallPrompt />
      <header className="brand">
        <Brand />
        <div className="header-actions">
          {page === 'movies' && !settings && (
            <button
              className="icon-button"
              aria-label="Søg i film og serier"
              onClick={() => setSearching(true)}
            >
              <SearchIcon />
            </button>
          )}
          <button
            className="icon-button"
            aria-label={settings ? 'Luk indstillinger' : 'Indstillinger'}
            onClick={toggleSettings}
          >
            {settings ? <CloseIcon /> : <GearIcon />}
          </button>
        </div>
      </header>

      {settings ? (
        <>
          <BackToClose onClose={() => transition('fade', () => setSettings(false))} />
          <Settings
            session={session}
            onLogout={async () => {
              stopStore()
              await supabase.auth.signOut()
            }}
          />
        </>
      ) : (
        // .page slides when the bottom menu changes page, .view when one of
        // the two tabs at the top is picked (see "Movement" in index.css).
        <div className="page">
          {page === 'shopping' && (
            <nav className="tabs" aria-label="Indkøbsliste">
              <button aria-pressed={shopView === 'list'} onClick={() => showShop('list')}>
                Skal købes{toBuy > 0 ? ` (${toBuy})` : ''}
              </button>
              <button aria-pressed={shopView === 'bought'} onClick={() => showShop('bought')}>
                Købt
              </button>
            </nav>
          )}
          {page === 'projects' && (
            <nav className="tabs" aria-label="Projekter">
              <button aria-pressed={projectView === 'todo'} onClick={() => showProjects('todo')}>
                Skal laves{toDo > 0 ? ` (${toDo})` : ''}
              </button>
              <button aria-pressed={projectView === 'done'} onClick={() => showProjects('done')}>
                Færdige
              </button>
            </nav>
          )}
          {error && <p className="banner error-banner">Kunne ikke synkronisere: {error}</p>}
          <div className="view">
            {page === 'shopping' && <ShoppingList view={shopView} />}
            {page === 'movies' && (
              <Movies
                userId={userId}
                searching={searching}
                onCloseSearch={() => setSearching(false)}
              />
            )}
            {page === 'projects' && <Projects view={projectView} />}
          </div>
        </div>
      )}

      <nav className="bottom-nav" aria-label="Sider">
        <button
          aria-current={!settings && page === 'shopping' ? 'page' : undefined}
          onClick={() => go('shopping')}
        >
          <CartIcon />
          Indkøb
        </button>
        <button
          aria-current={!settings && page === 'movies' ? 'page' : undefined}
          onClick={() => go('movies')}
        >
          <FilmIcon />
          Film
        </button>
        <button
          aria-current={!settings && page === 'projects' ? 'page' : undefined}
          onClick={() => go('projects')}
        >
          <HammerIcon />
          Projekter
        </button>
      </nav>
    </main>
  )
}

function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
      // Supabase answers in English; the one message people actually hit gets
      // a Danish version.
      setError(
        error.code === 'invalid_credentials'
          ? 'Forkert email eller adgangskode.'
          : `Kunne ikke logge ind: ${error.message}`,
      )
    }
    setBusy(false)
  }

  return (
    <form className="card" onSubmit={submit}>
      <label>
        Email
        <input
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </label>
      <label>
        Adgangskode
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </label>
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={busy}>
        {busy ? 'Logger ind…' : 'Log ind'}
      </button>
    </form>
  )
}

const iconProps = {
  width: 22,
  height: 22,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const

function GearIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.8H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 2.8-1.2V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.8H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1.1z" />
    </svg>
  )
}

function SearchIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" />
    </svg>
  )
}

function CartIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="9" cy="20" r="1.5" />
      <circle cx="18" cy="20" r="1.5" />
      <path d="M2 3h3l2.7 12.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20.5 7H6" />
    </svg>
  )
}

function FilmIcon() {
  return (
    <svg {...iconProps}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M7 3v18M17 3v18M3 12h18M3 7.5h4M3 16.5h4M17 7.5h4M17 16.5h4" />
    </svg>
  )
}

function HammerIcon() {
  return (
    <svg {...iconProps}>
      <path d="m15 12-8.4 8.4a2.1 2.1 0 0 1-3-3L12 9" />
      <path d="M17.6 15 22 10.6" />
      <path d="m21.5 11.5-1.9-1.9a2 2 0 0 1-.6-1.4V6.5l-2.3-2.3a6 6 0 0 0-4.2-1.7H9l.9.8A6 6 0 0 1 12 7.8V10l2 2h2.5a2 2 0 0 1 1.4.6l1.9 1.9" />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg {...iconProps}>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

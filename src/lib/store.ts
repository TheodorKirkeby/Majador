// The store for the shopping list, the film list and the project list.
//
// Offline-first: the lists are kept in localStorage and shown immediately, and
// every change is applied locally at once and put in a queue. The queue is
// sent in order whenever there is a connection, so adding or ticking off items
// in a shop without signal works and syncs later. Realtime pushes the other
// person's changes in while the app is open.
//
// Photos are the exception: a file cannot wait in localStorage, so a photo is
// uploaded at once (which needs a connection) and only its row goes through
// the queue.

import type { RealtimeChannel } from '@supabase/supabase-js'
import { shrinkImage } from './image'
import { notifyItemsAdded, notifyMoviesAdded, notifyProjectsAdded } from './push'
import { supabase } from './supabase'

export type Item = {
  id: string
  text: string
  added_by: string | null
  added_at: string
  bought_at: string | null
  bought_by: string | null
}

export type MovieKind = 'movie' | 'series'

/** A row in majador.movies. */
export type MovieRow = {
  id: string
  title: string
  description: string | null
  kind: MovieKind
  watched_on: string | null
  // From TMDB, all optional: what it is about, its poster, year and TMDB id.
  // `description` above is the household's own opinion.
  summary: string | null
  poster_path: string | null
  year: number | null
  tmdb_id: number | null
  added_by: string | null
  added_at: string
}

/** A film as the app shows it: the row plus everyone's rating (user id -> 1-10). */
export type Movie = MovieRow & { ratings: Record<string, number> }

export type MovieDetails = Omit<MovieRow, 'id' | 'added_by' | 'added_at'>

/** Where something was watched. The ids are what the database stores. */
export const PLACES = [
  { id: 'netflix', label: 'Netflix' },
  { id: 'sky', label: 'Sky' },
  { id: 'hbo', label: 'HBO' },
  { id: 'disney', label: 'Disney+' },
  { id: 'dr', label: 'DR' },
  { id: 'viaplay', label: 'Viaplay' },
  { id: 'tv2', label: 'TV 2' },
  { id: 'cinema', label: 'Biografen' },
  { id: 'other', label: 'Andet' },
] as const

/** A row in majador.projects. */
export type ProjectRow = {
  id: string
  title: string
  notes: string | null
  /** Set when the project is finished; null = still to do. */
  done_at: string | null
  done_by: string | null
  added_by: string | null
  added_at: string
}

/** A row in majador.project_images; the file is in Storage at `path`. */
export type ProjectImage = {
  id: string
  project_id: string
  path: string
  added_by: string | null
  added_at: string
}

/** A project as the app shows it: the row plus its photos, oldest first. */
export type Project = ProjectRow & { images: ProjectImage[] }

export type ProjectDetails = { title: string; notes: string | null; done: boolean }

type Op =
  // notify: a newly added item (the other person gets a notification once it
  // is saved), as opposed to a deleted item being put back by Undo.
  | { kind: 'insert'; row: Item; notify?: boolean }
  | { kind: 'update'; id: string; patch: Partial<Item> }
  | { kind: 'delete'; id: string }
  | { kind: 'movie-insert'; row: MovieRow; notify?: boolean }
  | { kind: 'movie-update'; id: string; patch: Partial<MovieDetails> }
  | { kind: 'movie-delete'; id: string }
  | { kind: 'rate'; movie_id: string; user_id: string; rating: number }
  // Taking a rating back: the film is "not rated" by that person again.
  | { kind: 'unrate'; movie_id: string; user_id: string }
  | { kind: 'project-insert'; row: ProjectRow; notify?: boolean }
  | { kind: 'project-update'; id: string; patch: Partial<ProjectRow> }
  // paths: the project's photo files, removed together with it.
  | { kind: 'project-delete'; id: string; paths: string[] }
  | { kind: 'image-insert'; row: ProjectImage }
  | { kind: 'image-delete'; id: string; project_id: string; path: string }

export type SyncStatus = 'synced' | 'syncing' | 'offline'

export type Snapshot = {
  items: Item[]
  movies: Movie[]
  projects: Project[]
  /** Photo path -> a link that shows it. Missing until the link is fetched. */
  imageUrls: Record<string, string>
  members: Record<string, string> // user id -> display name
  status: SyncStatus
  pending: number
  error: string | null
}

type Data = { items: Item[]; movies: Movie[]; projects: Project[] }

const ITEMS_KEY = 'majador-items'
const MOVIES_KEY = 'majador-movies'
const PROJECTS_KEY = 'majador-projects'
const QUEUE_KEY = 'majador-queue'
const MEMBERS_KEY = 'majador-members'
const IMAGE_URLS_KEY = 'majador-image-urls'

/** The private Storage bucket with the project photos. */
const IMAGE_BUCKET = 'majador-projects'
const DAY = 24 * 60 * 60 * 1000
// The bucket is private, so a photo is shown through a signed link. The links
// are kept for a week: the browser then has the photo cached under the same
// address each time the app opens, instead of downloading it again.
const LINK_LIFETIME = 7 * DAY

let data: Data = { items: [], movies: [], projects: [] }
let queue: Op[] = []
let members: Record<string, string> = {}
let status: SyncStatus = 'syncing'
let error: string | null = null
let userId: string | null = null
let channel: RealtimeChannel | null = null
let syncing = false
let syncAgain = false
/** Signed links to the photos, by path. */
let links: Record<string, { url: string; expires: number }> = {}
/** Photos uploaded since the app was opened are shown straight from memory. */
let localUrls: Record<string, string> = {}

let snapshot: Snapshot = { ...data, imageUrls: {}, members, status, pending: 0, error }
const listeners = new Set<() => void>()

function emit() {
  const imageUrls: Record<string, string> = {}
  for (const [path, link] of Object.entries(links)) imageUrls[path] = link.url
  Object.assign(imageUrls, localUrls)
  snapshot = { ...data, imageUrls, members, status, pending: queue.length, error }
  listeners.forEach((l) => l())
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getSnapshot(): Snapshot {
  return snapshot
}

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage full or blocked: the app still works, just without the cache.
  }
}

function persist() {
  save(ITEMS_KEY, data.items)
  save(MOVIES_KEY, data.movies)
  save(PROJECTS_KEY, data.projects)
  save(QUEUE_KEY, queue)
}

function mapMovie(d: Data, id: string, change: (m: Movie) => Movie): Data {
  return { ...d, movies: d.movies.map((m) => (m.id === id ? change(m) : m)) }
}

function mapProject(d: Data, id: string, change: (p: Project) => Project): Data {
  return { ...d, projects: d.projects.map((p) => (p.id === id ? change(p) : p)) }
}

function applyOp(d: Data, op: Op): Data {
  switch (op.kind) {
    case 'insert':
      return d.items.some((i) => i.id === op.row.id) ? d : { ...d, items: [...d.items, op.row] }
    case 'update':
      return { ...d, items: d.items.map((i) => (i.id === op.id ? { ...i, ...op.patch } : i)) }
    case 'delete':
      return { ...d, items: d.items.filter((i) => i.id !== op.id) }
    case 'movie-insert':
      return d.movies.some((m) => m.id === op.row.id)
        ? d
        : { ...d, movies: [...d.movies, { ...op.row, ratings: {} }] }
    case 'movie-update':
      return mapMovie(d, op.id, (m) => ({ ...m, ...op.patch }))
    case 'movie-delete':
      return { ...d, movies: d.movies.filter((m) => m.id !== op.id) }
    case 'rate':
      return mapMovie(d, op.movie_id, (m) => ({
        ...m,
        ratings: { ...m.ratings, [op.user_id]: op.rating },
      }))
    case 'unrate':
      return mapMovie(d, op.movie_id, (m) => {
        const ratings = { ...m.ratings }
        delete ratings[op.user_id]
        return { ...m, ratings }
      })
    case 'project-insert':
      return d.projects.some((p) => p.id === op.row.id)
        ? d
        : { ...d, projects: [...d.projects, { ...op.row, images: [] }] }
    case 'project-update':
      return mapProject(d, op.id, (p) => ({ ...p, ...op.patch }))
    case 'project-delete':
      return { ...d, projects: d.projects.filter((p) => p.id !== op.id) }
    case 'image-insert':
      return mapProject(d, op.row.project_id, (p) =>
        p.images.some((i) => i.id === op.row.id) ? p : { ...p, images: [...p.images, op.row] },
      )
    case 'image-delete':
      return mapProject(d, op.project_id, (p) => ({
        ...p,
        images: p.images.filter((i) => i.id !== op.id),
      }))
  }
}

/** The shopping item, film or project an op is about. */
function targetId(op: Op): string {
  switch (op.kind) {
    case 'insert':
    case 'movie-insert':
    case 'project-insert':
      return op.row.id
    case 'rate':
    case 'unrate':
      return op.movie_id
    case 'image-insert':
      return op.row.project_id
    case 'image-delete':
      return op.project_id
    default:
      return op.id
  }
}

/**
 * True while a local change to this item, film or project is still waiting to be sent.
 * Ours will win when it goes out, so incoming changes must not flicker it
 * back to the old state.
 */
function hasPending(id: string): boolean {
  return queue.some((op) => targetId(op) === id)
}

function enqueue(...ops: Op[]) {
  data = ops.reduce(applyOp, data)
  queue = [...queue, ...ops]
  persist()
  emit()
  void sync()
}

// ── Sending the queue ───────────────────────────────────────────────────────

type OpResult = 'ok' | 'retry' | 'rejected'

type Reply = { error: { message: string; code?: string } | null }

/**
 * Removes photo files, then runs the database delete they belong to. The
 * files go first so a lost connection leaves nothing behind: the whole op is
 * tried again later, and removing a file twice is harmless.
 */
async function removeFiles(paths: string[], then: () => PromiseLike<Reply>): Promise<Reply> {
  if (paths.length > 0) {
    const { error: e } = await supabase.storage.from(IMAGE_BUCKET).remove(paths)
    // No status = the request never arrived (no signal): try again later. A
    // refusal from Storage must not block the delete, so it is let through.
    if (e && e.status === undefined) return { error: { message: e.message } }
  }
  return then()
}

function request(op: Op): PromiseLike<Reply> {
  switch (op.kind) {
    case 'insert':
      return supabase.from('shopping_items').insert(op.row)
    case 'update':
      return supabase.from('shopping_items').update(op.patch).eq('id', op.id)
    case 'delete':
      return supabase.from('shopping_items').delete().eq('id', op.id)
    case 'movie-insert':
      return supabase.from('movies').insert(op.row)
    case 'movie-update':
      return supabase.from('movies').update(op.patch).eq('id', op.id)
    case 'movie-delete':
      return supabase.from('movies').delete().eq('id', op.id)
    case 'rate':
      return supabase.from('movie_ratings').upsert(
        {
          movie_id: op.movie_id,
          user_id: op.user_id,
          rating: op.rating,
          rated_at: new Date().toISOString(),
        },
        { onConflict: 'movie_id,user_id' },
      )
    case 'unrate':
      return supabase
        .from('movie_ratings')
        .delete()
        .eq('movie_id', op.movie_id)
        .eq('user_id', op.user_id)
    case 'project-insert':
      return supabase.from('projects').insert(op.row)
    case 'project-update':
      return supabase.from('projects').update(op.patch).eq('id', op.id)
    case 'project-delete':
      // The photo rows go with the project (on delete cascade).
      return removeFiles(op.paths, () => supabase.from('projects').delete().eq('id', op.id))
    case 'image-insert':
      return supabase.from('project_images').insert(op.row)
    case 'image-delete':
      return removeFiles([op.path], () => supabase.from('project_images').delete().eq('id', op.id))
  }
}

async function send(op: Op): Promise<OpResult> {
  const { error: e } = await request(op)
  if (!e) return 'ok'
  // No error code = the request never reached the database (no signal).
  // PGRST3xx = the login token needs refreshing. Both: keep the op, try later.
  if (!e.code || e.code.startsWith('PGRST3')) return 'retry'
  // Duplicate key on insert: an earlier attempt got through but its reply was
  // lost. The row is there, which is what we wanted.
  const insert =
    op.kind === 'insert' ||
    op.kind === 'movie-insert' ||
    op.kind === 'project-insert' ||
    op.kind === 'image-insert'
  if (insert && e.code === '23505') return 'ok'
  // Rating a film the other person deleted in the meantime: nothing to do.
  if (op.kind === 'rate' && e.code === '23503') return 'ok'
  // A photo for a project the other person deleted in the meantime: the file
  // has nowhere to belong, so it goes too.
  if (op.kind === 'image-insert' && e.code === '23503') {
    void supabase.storage.from(IMAGE_BUCKET).remove([op.row.path])
    return 'ok'
  }
  error = e.message
  return 'rejected'
}

async function flush(): Promise<boolean> {
  // New items, films and projects saved in this round. They are announced
  // together afterwards, so a whole list typed without signal becomes one
  // notification, not ten.
  const addedItems: string[] = []
  const addedMovies: string[] = []
  const addedProjects: string[] = []
  let done = true
  while (queue.length > 0) {
    const op = queue[0]
    const result = await send(op)
    if (result === 'retry') {
      done = false
      break
    }
    if (result === 'ok' && op.kind === 'insert' && op.notify) addedItems.push(op.row.id)
    if (result === 'ok' && op.kind === 'movie-insert' && op.notify) addedMovies.push(op.row.id)
    if (result === 'ok' && op.kind === 'project-insert' && op.notify) addedProjects.push(op.row.id)
    // 'rejected' ops are dropped: retrying a change the database refuses
    // would block every change queued behind it.
    queue = queue.slice(1)
    save(QUEUE_KEY, queue)
  }
  // A film's rating is queued right behind the film itself. If the connection
  // drops exactly between the two, the notification goes out without the
  // rating (the server then shows the title alone).
  if (addedItems.length > 0) void notifyItemsAdded(addedItems)
  if (addedMovies.length > 0) void notifyMoviesAdded(addedMovies)
  if (addedProjects.length > 0) void notifyProjectsAdded(addedProjects)
  return done
}

type ServerMovie = MovieRow & { movie_ratings: { user_id: string; rating: number }[] }
type ServerProject = ProjectRow & { project_images: ProjectImage[] }

const byAddedAt = (a: ProjectImage, b: ProjectImage) => a.added_at.localeCompare(b.added_at)

async function fetchAll(): Promise<boolean> {
  const [shopping, films, projects] = await Promise.all([
    supabase
      .from('shopping_items')
      .select('id, text, added_by, added_at, bought_at, bought_by')
      .order('added_at', { ascending: false })
      .limit(1000),
    supabase
      .from('movies')
      .select(
        'id, title, description, kind, watched_on, summary, poster_path, year, tmdb_id, added_by, added_at, movie_ratings(user_id, rating)',
      )
      .order('added_at', { ascending: false })
      .limit(1000),
    supabase
      .from('projects')
      .select(
        'id, title, notes, done_at, done_by, added_by, added_at, project_images(id, project_id, path, added_by, added_at)',
      )
      .order('added_at', { ascending: false })
      .limit(1000),
  ])
  for (const e of [shopping.error, films.error, projects.error]) {
    if (e?.code && !e.code.startsWith('PGRST3')) error = e.message
  }
  const server: Data = {
    items: shopping.error ? data.items : (shopping.data as Item[]),
    movies: films.error
      ? data.movies
      : (films.data as unknown as ServerMovie[]).map(({ movie_ratings, ...row }) => ({
          ...row,
          ratings: Object.fromEntries(movie_ratings.map((r) => [r.user_id, Number(r.rating)])),
        })),
    projects: projects.error
      ? data.projects
      : (projects.data as unknown as ServerProject[]).map(({ project_images, ...row }) => ({
          ...row,
          images: [...project_images].sort(byAddedAt),
        })),
  }
  // Changes made while the request was in flight are still in the queue;
  // put them back on top of the server's version.
  data = queue.reduce(applyOp, server)
  persist()
  return !shopping.error && !films.error && !projects.error
}

/** Fetches a link for every photo that has none, or whose link expires soon. */
async function fetchImageLinks() {
  const now = Date.now()
  const paths = data.projects.flatMap((p) => p.images.map((i) => i.path))
  const missing = paths.filter((path) => !((links[path]?.expires ?? 0) > now + DAY))
  if (missing.length === 0) return
  const { data: signed } = await supabase.storage
    .from(IMAGE_BUCKET)
    .createSignedUrls(missing, LINK_LIFETIME / 1000)
  if (!signed) return // no signal: the photos show once there is one
  // Forget the links of photos that no longer exist.
  const current = new Set(data.projects.flatMap((p) => p.images.map((i) => i.path)))
  links = Object.fromEntries(Object.entries(links).filter(([path]) => current.has(path)))
  for (const s of signed) {
    if (s.path && s.signedUrl) links[s.path] = { url: s.signedUrl, expires: now + LINK_LIFETIME }
  }
  save(IMAGE_URLS_KEY, links)
  emit()
}

async function fetchMembers() {
  const { data: rows } = await supabase.from('members').select('user_id, display_name')
  if (!rows) return
  members = Object.fromEntries(rows.map((m) => [m.user_id, m.display_name]))
  save(MEMBERS_KEY, members)
  emit()
}

export async function sync(): Promise<void> {
  if (!userId) return
  if (syncing) {
    syncAgain = true
    return
  }
  syncing = true
  status = 'syncing'
  error = null
  emit()
  do {
    syncAgain = false
    const ok = (await flush()) && (await fetchAll())
    status = ok ? 'synced' : 'offline'
  } while (syncAgain && status === 'synced')
  syncing = false
  emit()
  void fetchImageLinks()
}

// ── Lifecycle ───────────────────────────────────────────────────────────────

function onForeground() {
  if (document.visibilityState === 'visible') void sync()
}

export function startStore(currentUserId: string) {
  if (userId === currentUserId) return
  userId = currentUserId
  data = {
    items: load<Item[]>(ITEMS_KEY, []),
    movies: load<Movie[]>(MOVIES_KEY, []),
    projects: load<Project[]>(PROJECTS_KEY, []),
  }
  queue = load<Op[]>(QUEUE_KEY, [])
  members = load<Record<string, string>>(MEMBERS_KEY, {})
  links = load<typeof links>(IMAGE_URLS_KEY, {})
  emit()

  window.addEventListener('online', onForeground)
  document.addEventListener('visibilitychange', onForeground)

  channel = supabase
    .channel('majador-shopping')
    .on(
      'postgres_changes',
      { event: '*', schema: 'majador', table: 'shopping_items' },
      (payload) => {
        const id = ((payload.new as Item | undefined)?.id ?? (payload.old as Item).id) as string
        if (hasPending(id)) return
        if (payload.eventType === 'DELETE') {
          data = { ...data, items: data.items.filter((i) => i.id !== id) }
        } else {
          const row = payload.new as Item
          data = {
            ...data,
            items: data.items.some((i) => i.id === id)
              ? data.items.map((i) => (i.id === id ? row : i))
              : [...data.items, row],
          }
        }
        persist()
        emit()
      },
    )
    .on('postgres_changes', { event: '*', schema: 'majador', table: 'movies' }, (payload) => {
      const id = ((payload.new as MovieRow | undefined)?.id ??
        (payload.old as MovieRow).id) as string
      if (hasPending(id)) return
      if (payload.eventType === 'DELETE') {
        data = { ...data, movies: data.movies.filter((m) => m.id !== id) }
      } else {
        const row = payload.new as MovieRow
        data = data.movies.some((m) => m.id === id)
          ? mapMovie(data, id, (m) => ({ ...m, ...row }))
          : { ...data, movies: [...data.movies, { ...row, ratings: {} }] }
      }
      persist()
      emit()
    })
    .on(
      'postgres_changes',
      { event: '*', schema: 'majador', table: 'movie_ratings' },
      (payload) => {
        const gone = payload.eventType === 'DELETE'
        const r = (gone ? payload.old : payload.new) as {
          movie_id: string
          user_id: string
          rating: number
        }
        if (hasPending(r.movie_id)) return
        data = mapMovie(data, r.movie_id, (m) => {
          const ratings = { ...m.ratings }
          if (gone) delete ratings[r.user_id]
          else ratings[r.user_id] = Number(r.rating)
          return { ...m, ratings }
        })
        persist()
        emit()
      },
    )
    .on('postgres_changes', { event: '*', schema: 'majador', table: 'projects' }, (payload) => {
      const id = ((payload.new as ProjectRow | undefined)?.id ??
        (payload.old as ProjectRow).id) as string
      if (hasPending(id)) return
      if (payload.eventType === 'DELETE') {
        data = { ...data, projects: data.projects.filter((p) => p.id !== id) }
      } else {
        const row = payload.new as ProjectRow
        data = data.projects.some((p) => p.id === id)
          ? mapProject(data, id, (p) => ({ ...p, ...row }))
          : { ...data, projects: [...data.projects, { ...row, images: [] }] }
      }
      persist()
      emit()
    })
    .on(
      'postgres_changes',
      { event: '*', schema: 'majador', table: 'project_images' },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          // A delete only tells the photo's id, not which project it was in.
          const id = (payload.old as { id: string }).id
          const owner = data.projects.find((p) => p.images.some((i) => i.id === id))
          if (!owner || hasPending(owner.id)) return
          data = mapProject(data, owner.id, (p) => ({
            ...p,
            images: p.images.filter((i) => i.id !== id),
          }))
        } else {
          const row = payload.new as ProjectImage
          if (hasPending(row.project_id)) return
          data = mapProject(data, row.project_id, (p) => ({
            ...p,
            images: [...p.images.filter((i) => i.id !== row.id), row].sort(byAddedAt),
          }))
          void fetchImageLinks()
        }
        persist()
        emit()
      },
    )
    .subscribe((state) => {
      // (Re)connected: catch up on anything missed while disconnected.
      if (state === 'SUBSCRIBED') void sync()
    })

  void fetchMembers()
  void sync()
}

/** Called on logout: forget everything so the next login starts clean. */
export function stopStore() {
  if (!userId) return
  userId = null
  window.removeEventListener('online', onForeground)
  document.removeEventListener('visibilitychange', onForeground)
  if (channel) void supabase.removeChannel(channel)
  channel = null
  data = { items: [], movies: [], projects: [] }
  queue = []
  members = {}
  links = {}
  Object.values(localUrls).forEach((url) => URL.revokeObjectURL(url))
  localUrls = {}
  for (const key of [
    ITEMS_KEY,
    MOVIES_KEY,
    PROJECTS_KEY,
    QUEUE_KEY,
    MEMBERS_KEY,
    IMAGE_URLS_KEY,
  ]) {
    try {
      localStorage.removeItem(key)
    } catch {
      // nothing to clear
    }
  }
  emit()
}

// ── Shopping actions ────────────────────────────────────────────────────────

export function addItem(text: string) {
  const trimmed = text.trim().slice(0, 200)
  if (!trimmed || !userId) return
  enqueue({
    kind: 'insert',
    notify: true,
    row: {
      id: crypto.randomUUID(),
      text: trimmed,
      added_by: userId,
      added_at: new Date().toISOString(),
      bought_at: null,
      bought_by: null,
    },
  })
}

export function setBought(id: string, bought: boolean) {
  enqueue({
    kind: 'update',
    id,
    patch: bought
      ? { bought_at: new Date().toISOString(), bought_by: userId }
      : { bought_at: null, bought_by: null },
  })
}

export function removeItem(id: string) {
  enqueue({ kind: 'delete', id })
}

/** Puts a deleted item back exactly as it was (used by Undo). */
export function restoreItem(item: Item) {
  enqueue({ kind: 'insert', row: item })
}

// ── Film actions ────────────────────────────────────────────────────────────

function cleanDetails(d: MovieDetails): MovieDetails {
  return {
    title: d.title.trim().slice(0, 200),
    description: d.description?.trim().slice(0, 1000) || null,
    kind: d.kind,
    watched_on: d.watched_on,
    summary: d.summary?.trim().slice(0, 2000) || null,
    poster_path: d.poster_path ?? null,
    year: d.year ?? null,
    tmdb_id: d.tmdb_id ?? null,
  }
}

/** Adds a film or series together with the rating of the person adding it. */
export function addMovie(details: MovieDetails, rating: number) {
  const clean = cleanDetails(details)
  if (!clean.title || !userId) return
  const id = crypto.randomUUID()
  enqueue(
    {
      kind: 'movie-insert',
      notify: true,
      row: { id, ...clean, added_by: userId, added_at: new Date().toISOString() },
    },
    { kind: 'rate', movie_id: id, user_id: userId, rating },
  )
}

/** Saves edited details; only the fields that actually changed are sent. */
export function updateMovie(id: string, details: MovieDetails) {
  const current = data.movies.find((m) => m.id === id)
  const clean = cleanDetails(details)
  if (!current || !clean.title) return
  const patch: Partial<MovieDetails> = {}
  for (const key of Object.keys(clean) as (keyof MovieDetails)[]) {
    // `?? null`: films cached before a column existed have no such field.
    if (clean[key] !== (current[key] ?? null)) Object.assign(patch, { [key]: clean[key] })
  }
  if (Object.keys(patch).length > 0) enqueue({ kind: 'movie-update', id, patch })
}

/** Sets the logged-in person's own rating (1-10, one decimal). */
export function rateMovie(id: string, rating: number) {
  if (!userId) return
  enqueue({ kind: 'rate', movie_id: id, user_id: userId, rating })
}

/** Takes the logged-in person's rating back, as if they never rated the film. */
export function unrateMovie(id: string) {
  if (!userId) return
  enqueue({ kind: 'unrate', movie_id: id, user_id: userId })
}

export function removeMovie(id: string) {
  enqueue({ kind: 'movie-delete', id })
}

// ── Project actions ─────────────────────────────────────────────────────────

/**
 * Shrinks a photo and uploads it. Needs a connection, and throws (with a
 * Danish message) without one. The photo is not part of the project until the
 * returned row is passed to addProject or updateProject; if the form is
 * cancelled instead, pass it to discardUploads.
 */
export async function uploadProjectImage(projectId: string, file: Blob): Promise<ProjectImage> {
  if (!userId) throw new Error('Du er ikke logget ind.')
  let photo: Blob
  try {
    photo = await shrinkImage(file)
  } catch {
    throw new Error('Billedet kunne ikke læses. Prøv et andet billede.')
  }
  const id = crypto.randomUUID()
  const path = `${projectId}/${id}.jpg`
  const { error: e } = await supabase.storage.from(IMAGE_BUCKET).upload(path, photo, {
    contentType: 'image/jpeg',
    cacheControl: '31536000', // a photo never changes once uploaded
  })
  if (e) {
    throw new Error(
      e.status === undefined
        ? 'Ingen forbindelse. Billeder kan først tilføjes, når du er online.'
        : `Billedet kunne ikke uploades: ${e.message}`,
    )
  }
  localUrls[path] = URL.createObjectURL(photo)
  emit()
  return { id, project_id: projectId, path, added_by: userId, added_at: new Date().toISOString() }
}

/** Removes uploaded photos that never became part of a project. */
export function discardUploads(images: ProjectImage[]) {
  if (images.length === 0) return
  // Best effort: a file left behind is invisible, it only takes up space.
  void supabase.storage.from(IMAGE_BUCKET).remove(images.map((i) => i.path))
  for (const image of images) {
    if (!localUrls[image.path]) continue
    URL.revokeObjectURL(localUrls[image.path])
    delete localUrls[image.path]
  }
}

function cleanProject(d: ProjectDetails) {
  return { title: d.title.trim().slice(0, 200), notes: d.notes?.trim().slice(0, 4000) || null }
}

/** Adds a project (the form picks the id, since its photos are filed under it). */
export function addProject(id: string, details: ProjectDetails, images: ProjectImage[]) {
  const clean = cleanProject(details)
  if (!clean.title || !userId) return
  const now = new Date().toISOString()
  enqueue(
    {
      kind: 'project-insert',
      notify: true,
      row: {
        id,
        ...clean,
        done_at: details.done ? now : null,
        done_by: details.done ? userId : null,
        added_by: userId,
        added_at: now,
      },
    },
    ...images.map((row): Op => ({ kind: 'image-insert', row })),
  )
}

/** Saves an edited project: changed fields, new photos and removed photos. */
export function updateProject(
  id: string,
  details: ProjectDetails,
  added: ProjectImage[],
  removed: ProjectImage[],
) {
  const current = data.projects.find((p) => p.id === id)
  const clean = cleanProject(details)
  if (!current || !clean.title) return
  const patch: Partial<ProjectRow> = {}
  if (clean.title !== current.title) patch.title = clean.title
  if (clean.notes !== (current.notes ?? null)) patch.notes = clean.notes
  if (details.done !== Boolean(current.done_at)) {
    patch.done_at = details.done ? new Date().toISOString() : null
    patch.done_by = details.done ? userId : null
  }
  const ops: Op[] = []
  if (Object.keys(patch).length > 0) ops.push({ kind: 'project-update', id, patch })
  for (const row of added) ops.push({ kind: 'image-insert', row })
  for (const i of removed) ops.push({ kind: 'image-delete', id: i.id, project_id: id, path: i.path })
  if (ops.length > 0) enqueue(...ops)
}

/** Marks a project as finished, or puts it back on the to-do list. */
export function setProjectDone(id: string, done: boolean) {
  enqueue({
    kind: 'project-update',
    id,
    patch: done
      ? { done_at: new Date().toISOString(), done_by: userId }
      : { done_at: null, done_by: null },
  })
}

export function removeProject(id: string) {
  const current = data.projects.find((p) => p.id === id)
  enqueue({ kind: 'project-delete', id, paths: current?.images.map((i) => i.path) ?? [] })
}

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type FormEvent,
} from 'react'
import { BackToClose, useBackToClose } from './lib/back'
import { shortDate } from './lib/format'
import {
  addProject,
  discardUploads,
  getSnapshot,
  removeProject,
  subscribe,
  updateProject,
  uploadProjectImage,
  type Project,
  type ProjectImage,
} from './lib/store'

type Props = { view: 'todo' | 'done' }

/** Things to do or build at home, each with notes and photos. */
export default function Projects({ view }: Props) {
  const { projects, members, imageUrls, status, pending } = useSyncExternalStore(
    subscribe,
    getSnapshot,
  )
  // 'new' = the add form; an id = that project's form.
  const [open, setOpen] = useState<string | null>(null)

  const shown =
    view === 'todo'
      ? projects.filter((p) => !p.done_at).sort((a, b) => b.added_at.localeCompare(a.added_at))
      : projects.filter((p) => p.done_at).sort((a, b) => b.done_at!.localeCompare(a.done_at!))
  const opened = open && open !== 'new' ? projects.find((p) => p.id === open) : undefined

  return (
    <>
      {status === 'offline' && (
        <p className="banner">
          Ingen forbindelse.{' '}
          {pending > 0
            ? `${pending} ${pending === 1 ? 'ændring' : 'ændringer'} sendes, når du er online igen.`
            : 'Viser den senest gemte liste.'}
        </p>
      )}

      {shown.length === 0 ? (
        <p className="empty">
          {view === 'todo'
            ? 'Ingen projekter endnu. Tilføj det første herunder.'
            : 'Ingen projekter er færdige endnu.'}
        </p>
      ) : (
        <ul className="items">
          {shown.map((project) => (
            <ProjectItem
              key={project.id}
              project={project}
              cover={project.images[0] && imageUrls[project.images[0].path]}
              addedBy={project.added_by ? members[project.added_by] : undefined}
              onOpen={setOpen}
            />
          ))}
        </ul>
      )}

      {view === 'todo' && (
        <div className="dock">
          <button onClick={() => setOpen('new')}>Tilføj projekt</button>
        </div>
      )}

      {(open === 'new' || opened) && (
        <ProjectSheet
          key={open}
          project={opened}
          imageUrls={imageUrls}
          addedBy={opened?.added_by ? members[opened.added_by] : undefined}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}

type ItemProps = {
  project: Project
  /** Link to the first photo; undefined while it is being fetched. */
  cover?: string
  addedBy?: string
  onOpen: (id: string) => void
}

function ProjectItem({ project, cover, addedBy, onOpen }: ItemProps) {
  const photos = project.images.length
  const sub = [
    project.done_at ? `Færdig ${shortDate(project.done_at)}` : shortDate(project.added_at),
    addedBy,
    photos > 1 && `${photos} billeder`,
  ].filter(Boolean)
  return (
    <li>
      <button className="project" onClick={() => onOpen(project.id)}>
        {photos > 0 &&
          (cover ? (
            <img className="thumb" src={cover} alt="" loading="lazy" />
          ) : (
            <span className="thumb" />
          ))}
        <span className="project-main">
          <span className="project-title">{project.title}</span>
          {project.notes && <span className="project-notes">{project.notes}</span>}
          <span className="project-sub">{sub.join(' · ')}</span>
        </span>
      </button>
    </li>
  )
}

type SheetProps = {
  /** The project being edited; undefined = adding a new one. */
  project?: Project
  imageUrls: Record<string, string>
  addedBy?: string
  onClose: () => void
}

/**
 * Drawer with the form for adding or editing a project. Like the text
 * fields, photos count from "Gem": added ones are uploaded right away so they
 * can be seen, but belong to the project only once it is saved.
 */
function ProjectSheet({ project, imageUrls, addedBy, onClose }: SheetProps) {
  useBackToClose(onClose)
  // A new project gets its id here, since its photos are filed under it.
  const [id] = useState(() => project?.id ?? crypto.randomUUID())
  const [title, setTitle] = useState(project?.title ?? '')
  const [notes, setNotes] = useState(project?.notes ?? '')
  const [done, setDone] = useState(Boolean(project?.done_at))
  const [added, setAdded] = useState<ProjectImage[]>([])
  const [removed, setRemoved] = useState<ProjectImage[]>([])
  const [uploading, setUploading] = useState(0)
  const [viewing, setViewing] = useState<ProjectImage | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  // Uploaded but not saved: thrown away again if the drawer closes without
  // "Gem" (Annuller, a tap outside, the Back button).
  const unsaved = useRef<ProjectImage[]>([])
  const closed = useRef(false)
  useEffect(() => {
    closed.current = false
    return () => {
      closed.current = true
      discardUploads(unsaved.current)
      unsaved.current = []
    }
  }, [])

  const images = [
    ...(project?.images ?? []).filter((i) => !removed.some((r) => r.id === i.id)),
    ...added,
  ]

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])]
    e.target.value = '' // so the same photo can be picked again
    setError(null)
    setUploading((n) => n + files.length)
    for (const file of files) {
      try {
        const image = await uploadProjectImage(id, file)
        if (closed.current) {
          discardUploads([image])
        } else {
          unsaved.current.push(image)
          setAdded((list) => [...list, image])
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
      setUploading((n) => n - 1)
    }
  }

  function remove(image: ProjectImage) {
    if (added.some((i) => i.id === image.id)) {
      setAdded(added.filter((i) => i.id !== image.id))
      unsaved.current = unsaved.current.filter((i) => i.id !== image.id)
      discardUploads([image])
    } else {
      setRemoved([...removed, image])
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    const details = { title, notes, done }
    if (project) updateProject(id, details, added, removed)
    else addProject(id, details, added)
    unsaved.current = []
    onClose()
  }

  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-sheet-title"
        onSubmit={submit}
      >
        <h2 id="project-sheet-title">{project ? 'Projekt' : 'Tilføj projekt'}</h2>

        <label>
          Titel
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
            autoCapitalize="sentences"
            autoComplete="off"
            autoFocus={!project}
            required
          />
        </label>

        <label>
          Noter
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={4000}
            rows={4}
            autoCapitalize="sentences"
          />
        </label>

        <div className="field">
          <span>Billeder</span>
          <ul className="photos">
            {images.map((image, i) => (
              <li key={image.id}>
                <button
                  type="button"
                  aria-label={`Vis billede ${i + 1}`}
                  onClick={() => setViewing(image)}
                >
                  {imageUrls[image.path] && <img src={imageUrls[image.path]} alt="" />}
                </button>
              </li>
            ))}
            {Array.from({ length: uploading }, (_, i) => (
              <li key={`uploading-${i}`} className="uploading" role="status">
                Uploader…
              </li>
            ))}
            <li>
              <button
                type="button"
                className="add-photo"
                aria-label="Tilføj billede"
                onClick={() => fileInput.current?.click()}
              >
                +
              </button>
            </li>
          </ul>
          <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={pick} />
        </div>
        {error && <p className="error">{error}</p>}

        {project && (
          <div className="tabs" role="group" aria-label="Status">
            <button type="button" aria-pressed={!done} onClick={() => setDone(false)}>
              Skal laves
            </button>
            <button type="button" aria-pressed={done} onClick={() => setDone(true)}>
              Færdig
            </button>
          </div>
        )}

        {project && addedBy && (
          <p className="hint">
            Tilføjet af {addedBy}{' '}
            {new Date(project.added_at).toLocaleDateString('da-DK', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })}
            .
          </p>
        )}

        <button type="submit" disabled={!title.trim() || uploading > 0}>
          {uploading > 0 ? 'Uploader billede…' : project ? 'Gem' : 'Tilføj'}
        </button>
        <div className="drawer-actions">
          <button type="button" className="link" onClick={onClose}>
            Annuller
          </button>
          {project && (
            <button
              type="button"
              className="link danger"
              onClick={() => {
                if (!confirmDelete) return setConfirmDelete(true)
                removeProject(project.id)
                onClose()
              }}
            >
              {confirmDelete ? 'Tryk igen for at slette' : 'Slet'}
            </button>
          )}
        </div>
      </form>

      {viewing && (
        <div className="viewer" role="dialog" aria-modal="true" aria-label="Billede">
          <BackToClose onClose={() => setViewing(null)} />
          {imageUrls[viewing.path] && <img src={imageUrls[viewing.path]} alt="" />}
          <div className="viewer-actions">
            <button
              type="button"
              className="link danger"
              onClick={() => {
                remove(viewing)
                setViewing(null)
              }}
            >
              Fjern billede
            </button>
            <button type="button" className="link" onClick={() => setViewing(null)}>
              Luk
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

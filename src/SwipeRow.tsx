import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'

type Side = {
  label: string
  tone: 'ok' | 'danger' | 'neutral'
  onCommit: () => void
  /**
   * The row springs back instead of flying off, for an action that asks
   * first (delete with a confirmation): the row is still there if the answer
   * is no.
   */
  stay?: boolean
}

type Props = {
  /** Revealed and triggered when the row is dragged to the right. */
  right: Side
  /** Revealed and triggered when the row is dragged to the left. */
  left: Side
  /** A row that was just added: it animates in. */
  fresh?: boolean
  children: ReactNode
}

const LOCK_DISTANCE = 10 // px of movement before we decide swipe vs scroll
const COMMIT_FRACTION = 0.35 // of the row width
const SLIDE_MS = 160 // the row flying off
const COLLAPSE_MS = 140 // then the gap it left closing

/** A list row that can be swiped either way to trigger an action. */
export default function SwipeRow({ right, left, fresh, children }: Props) {
  const rowRef = useRef<HTMLLIElement>(null)
  const start = useRef<{ x: number; y: number; locked: boolean } | null>(null)
  /** True from a sideways drag until the next touch: its tap must not open the row. */
  const dragged = useRef(false)
  const [dx, setDx] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [leaving, setLeaving] = useState<-1 | 0 | 1>(0)
  // The row's height while its gap closes: measured, then 0.
  const [height, setHeight] = useState<number | null>(null)
  // How far the row must be dragged to trigger; measured when a drag starts.
  const [threshold, setThreshold] = useState(110)

  function onPointerDown(e: PointerEvent<HTMLLIElement>) {
    if (leaving || (e.pointerType === 'mouse' && e.button !== 0)) return
    dragged.current = false
    start.current = { x: e.clientX, y: e.clientY, locked: false }
  }

  function onPointerMove(e: PointerEvent<HTMLLIElement>) {
    const s = start.current
    if (!s) return
    const moveX = e.clientX - s.x
    const moveY = e.clientY - s.y
    if (!s.locked) {
      if (Math.abs(moveX) < LOCK_DISTANCE && Math.abs(moveY) < LOCK_DISTANCE) return
      // Mostly vertical: it's a scroll, leave it to the browser.
      if (Math.abs(moveY) > Math.abs(moveX)) {
        start.current = null
        return
      }
      s.locked = true
      dragged.current = true
      setThreshold(Math.min(140, (rowRef.current?.offsetWidth ?? 320) * COMMIT_FRACTION))
      setDragging(true)
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    setDx(moveX)
  }

  function end() {
    const s = start.current
    start.current = null
    if (!s?.locked) return
    setDragging(false)
    if (Math.abs(dx) < threshold) return setDx(0)
    const direction = dx > 0 ? 1 : -1
    const side = direction > 0 ? right : left
    if (side.stay) {
      setDx(0)
      side.onCommit()
      return
    }
    setLeaving(direction)
    // The row flies off, the rows below move up into its place, and only then
    // does it leave the list: nothing jumps.
    window.setTimeout(() => {
      setHeight(rowRef.current?.offsetHeight ?? 0)
      requestAnimationFrame(() => requestAnimationFrame(() => setHeight(0)))
      window.setTimeout(side.onCommit, COLLAPSE_MS)
    }, SLIDE_MS)
  }

  function cancel() {
    start.current = null
    setDragging(false)
    setDx(0)
  }

  const side = dx > 0 || leaving > 0 ? right : left
  const armed = Math.abs(dx) >= threshold || leaving !== 0
  const offset = leaving ? `${leaving * 110}%` : `${dx}px`
  const collapse: CSSProperties | undefined =
    height === null
      ? undefined
      : {
          height,
          // The list's gap goes too, or the rows below would jump at the end.
          marginBottom: height === 0 ? 'calc(-1 * var(--row-gap))' : 0,
          opacity: height === 0 ? 0 : 1,
          transition: `height ${COLLAPSE_MS}ms ease, margin-bottom ${COLLAPSE_MS}ms ease, opacity ${COLLAPSE_MS}ms ease`,
        }

  return (
    <li
      ref={rowRef}
      className={fresh ? 'swipe-row fresh' : 'swipe-row'}
      style={collapse}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={cancel}
      onClickCapture={(e) => {
        if (!dragged.current) return
        e.stopPropagation()
        e.preventDefault()
      }}
    >
      {(dx !== 0 || leaving !== 0) && (
        <div
          className={`swipe-under tone-${side.tone} ${armed ? 'armed' : ''} ${
            side === right ? 'from-left' : 'from-right'
          }`}
          aria-hidden="true"
        >
          {side.label}
        </div>
      )}
      <div
        className="swipe-content"
        style={{
          transform: `translateX(${offset})`,
          transition: dragging ? 'none' : `transform ${SLIDE_MS}ms ease-out`,
        }}
      >
        {children}
      </div>
    </li>
  )
}

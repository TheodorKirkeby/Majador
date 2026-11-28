// Movement between screens. Everything here is short (about a fifth of a
// second) and never waits for an animation before saving or showing data: the
// app must feel smooth, not slower. People who have asked their phone for
// less motion get none.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * How one screen turns into the next:
 * forward / back = the whole page slides (the bottom menu's tabs),
 * sub-forward / sub-back = only the list slides (the two tabs at the top),
 * fade = a plain cross-fade.
 */
export type Move = 'forward' | 'back' | 'sub-forward' | 'sub-back' | 'fade'

let latest = 0

/**
 * Makes a state change as a view transition: the browser takes a picture of
 * the screen before and after, and animates between them as index.css says
 * for `html[data-vt=...]`. Where the browser cannot do that, the change just
 * happens.
 */
export function transition(move: Move, update: () => void) {
  if (!('startViewTransition' in document) || reducedMotion()) return update()
  const mine = ++latest
  const root = document.documentElement
  root.dataset.vt = move
  const running = document.startViewTransition(() => flushSync(update))
  // A second tap before the first is done skips the first: not an error.
  running.ready.catch(() => {})
  running.finished
    .catch(() => {})
    .then(() => {
      if (latest === mine) delete root.dataset.vt
    })
}

/** As long as the closing animations in index.css, plus a little. */
const CLOSE_MS = 170

/**
 * For a layer that animates out: `close` marks it as closing (put the flag on
 * the element as `data-closing`) and calls `onClose` once the animation has
 * had its time.
 */
export function useClosing(onClose: () => void): [closing: boolean, close: () => void] {
  const [closing, setClosing] = useState(false)
  const handler = useRef(onClose)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => {
    handler.current = onClose
  })
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const close = useCallback(() => {
    if (timer.current !== undefined) return // already on its way out
    if (reducedMotion()) return handler.current()
    setClosing(true)
    timer.current = window.setTimeout(() => {
      timer.current = undefined
      setClosing(false)
      handler.current()
    }, CLOSE_MS)
  }, [])

  return [closing, close]
}

/** How long a new row counts as new. */
const FRESH_MS = 400

/**
 * The ids that joined a list after it was first shown. Those rows get an
 * entrance animation; the rows that were there from the start do not, so
 * switching tabs does not make the whole list flicker in.
 */
export function useFresh(ids: string[]): Set<string> {
  const [fresh, setFresh] = useState<Set<string>>(() => new Set())
  const seen = useRef<Set<string> | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const all = ids.join(' ')

  // Before the browser paints, so a new row never shows un-animated first.
  useLayoutEffect(() => {
    const current = all ? all.split(' ') : []
    if (seen.current === null) {
      seen.current = new Set(current)
      return
    }
    const added = current.filter((id) => !seen.current!.has(id))
    if (added.length === 0) return
    for (const id of added) seen.current.add(id)
    setFresh(new Set(added))
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setFresh(new Set()), FRESH_MS)
  }, [all])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  return fresh
}

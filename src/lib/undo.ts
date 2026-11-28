import { useEffect, useRef, useState } from 'react'

export type Undo = { message: string; run: () => void }

/** How long the "Fortryd" bar stays up. */
const UNDO_MS = 6000

/** The last action that can be undone, offered for a few seconds. */
export function useUndo() {
  const [undo, setUndo] = useState<Undo | null>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  function offer(next: Undo) {
    window.clearTimeout(timer.current)
    setUndo(next)
    timer.current = window.setTimeout(() => setUndo(null), UNDO_MS)
  }

  function take() {
    undo?.run()
    window.clearTimeout(timer.current)
    setUndo(null)
  }

  return { undo, offer, take }
}

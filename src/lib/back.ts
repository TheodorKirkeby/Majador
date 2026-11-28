// The phone's Back button closes whatever is open on top (a drawer, the
// search screen, a photo, the settings) instead of leaving the app.
//
// Each open layer adds one entry to the browser history. Back removes that
// entry, which we hear as `popstate` and answer by closing the top layer. When
// a layer is closed from the screen instead, its entry is removed again so
// history and screen stay in step.

import { useEffect, useRef } from 'react'

type Layer = { close: () => void }

const layers: Layer[] = []
/** History entries of layers closed from the screen, still to be removed. */
let owed = 0
/** Our own history.go() calls: their popstate is not a press on Back. */
let silent = 0

window.addEventListener('popstate', () => {
  if (silent > 0) {
    silent--
    return
  }
  layers.pop()?.close()
})

function settle() {
  if (owed === 0) return
  const steps = owed
  owed = 0
  silent++
  // One call for all of them: two layers closing at once is still one popstate.
  history.go(-steps)
}

/** Call from a component that is mounted exactly while the layer is open. */
export function useBackToClose(onClose: () => void) {
  const latest = useRef(onClose)
  useEffect(() => {
    latest.current = onClose
  })
  useEffect(() => {
    const layer: Layer = { close: () => latest.current() }
    layers.push(layer)
    history.pushState({ majadorLayer: true }, '')
    return () => {
      const at = layers.indexOf(layer)
      if (at === -1) return // closed by Back: its history entry is already gone
      layers.splice(at, 1)
      owed++
      queueMicrotask(settle)
    }
  }, [])
}

/** The same as a component, for layers that are a few lines of JSX. */
export function BackToClose({ onClose }: { onClose: () => void }) {
  useBackToClose(onClose)
  return null
}

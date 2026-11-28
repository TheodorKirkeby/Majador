import type { Undo } from './lib/undo'

/** "Købt: kaffe · Fortryd", shown just above the add bar. */
export default function Toast({ undo, onUndo }: { undo: Undo; onUndo: () => void }) {
  return (
    <div className="toast" role="status">
      <span>{undo.message}</span>
      <button className="link" onClick={onUndo}>
        Fortryd
      </button>
    </div>
  )
}

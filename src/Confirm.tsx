import { useBackToClose } from './lib/back'
import { useClosing } from './lib/motion'

type Props = {
  title: string
  text: string
  /** The word on the button that goes through with it, e.g. "Slet". */
  action: string
  onConfirm: () => void
  onClose: () => void
}

/** A small drawer that asks before something that cannot be undone. */
export default function Confirm({ title, text, action, onConfirm, onClose }: Props) {
  const [closing, close] = useClosing(onClose)
  useBackToClose(close)
  return (
    <div
      className="sheet-backdrop"
      data-closing={closing || undefined}
      onClick={(e) => {
        // It can sit on top of another drawer: the tap must not reach that one.
        e.stopPropagation()
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        className="drawer"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-text"
      >
        <h2 id="confirm-title">{title}</h2>
        <p id="confirm-text" className="hint">
          {text}
        </p>
        <button
          type="button"
          className="danger"
          onClick={() => {
            onConfirm()
            close()
          }}
        >
          {action}
        </button>
        <button type="button" className="link" onClick={close}>
          Annuller
        </button>
      </div>
    </div>
  )
}

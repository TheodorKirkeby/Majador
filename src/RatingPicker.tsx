import { useRef, type CSSProperties } from 'react'
import { formatRating } from './lib/format'

type Props = {
  /** 1-10 with one decimal; null = not rated yet. */
  value: number | null
  onChange: (rating: number) => void
}

// Everything is counted in tenths, so 8,1 is exactly 81 and never 8.1000001.
const MIN = 10
const MAX = 100
/** Where the handle rests before a rating is given. */
const UNSET = 55
const SCALE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

/**
 * The rating: a slider for the whole number, and − / + for the decimal.
 * A finger on the slider lands on whole numbers, so "8" is one tap; the
 * buttons then move it a tenth at a time.
 */
export default function RatingPicker({ value, onChange }: Props) {
  const tenths = value === null ? null : Math.round(value * 10)
  // A finger is too coarse for 91 steps, the arrow keys are not: only slider
  // moves made by touch or mouse are rounded to a whole number.
  const coarse = useRef(false)
  const set = (t: number) => onChange(Math.min(MAX, Math.max(MIN, t)) / 10)
  const whole = (t: number) => Math.round(t / 10) * 10
  const shown = tenths ?? UNSET

  return (
    <div className={tenths === null ? 'rating unset' : 'rating'}>
      <div className="rating-steps">
        <button
          type="button"
          aria-label="0,1 lavere"
          disabled={tenths === null || tenths <= MIN}
          onClick={() => set(tenths! - 1)}
        >
          −
        </button>
        <output className="rating-value">{value === null ? '–' : formatRating(value)}</output>
        <button
          type="button"
          aria-label="0,1 højere"
          disabled={tenths === null || tenths >= MAX}
          onClick={() => set(tenths! + 1)}
        >
          +
        </button>
      </div>
      <input
        type="range"
        min={MIN}
        max={MAX}
        step={1}
        value={shown}
        aria-label="Din bedømmelse fra 1 til 10"
        aria-valuetext={value === null ? 'Ikke bedømt' : formatRating(value)}
        style={{ '--fill': (shown - MIN) / (MAX - MIN) } as CSSProperties}
        onPointerDown={() => {
          coarse.current = true
        }}
        onKeyDown={() => {
          coarse.current = false
        }}
        onChange={(e) => {
          const t = Number(e.target.value)
          set(coarse.current ? whole(t) : t)
        }}
        // A tap on the resting handle moves nothing, so it gives no change
        // event; it still means "this one".
        onClick={(e) => {
          if (tenths === null) set(whole(Number(e.currentTarget.value)))
        }}
      />
      <div className="rating-scale" aria-hidden="true">
        {SCALE.map((n) => (
          <span key={n}>{n}</span>
        ))}
      </div>
    </div>
  )
}

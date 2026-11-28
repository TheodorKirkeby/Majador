/** 8.5 -> "8,5", 9 -> "9". */
export const formatRating = (n: number) =>
  n.toLocaleString('da-DK', { maximumFractionDigits: 1 })

/** "28. nov." this year, "28. nov. 2025" for other years. */
export function shortDate(iso: string, now = new Date()): string {
  const d = new Date(iso)
  return d.toLocaleDateString('da-DK', {
    day: 'numeric',
    month: 'short',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  })
}

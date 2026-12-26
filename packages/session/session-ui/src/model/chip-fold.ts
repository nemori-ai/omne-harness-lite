/** How many of these stand in the room beside what always stands at the end, with a way to the rest when some do not. The first always stands: it gets shorter instead. */
export function fitting(
  widths: readonly number[],
  { room, gap, end, more }: Readonly<{ room: number; gap: number; end: number; more: number }>,
): number {
  const upTo = (count: number): number =>
    widths.slice(0, count).reduce((total, width) => total + width + gap, 0) + end
  if (upTo(widths.length) <= room) return widths.length
  let count = widths.length - 1
  while (count > 1 && upTo(count) + more + gap > room) count -= 1
  return Math.max(1, count)
}

export type PieceLimits = Readonly<{
  /** How many characters a piece holds, of a script that spells words out. */
  characters: number
  /** Pieces taken of one text; what stands further down is found by its words only. */
  most: number
}>

const LOOKED_AT = 2000
const WIDE = /[\u2e80-\u{3ffff}]/gu
// Where a character is a syllable or a word, a piece of the same meaning is that much shorter.
const SHORTER = 0.6
const STOPS = ['\n\n', '\n', '. ', '。', ' ']

/** Parts a text where it pauses, each piece starting a little before the last one ended. */
export function piecesOf(
  text: string,
  { characters, most }: PieceLimits,
): readonly Readonly<{ start: number; text: string }>[] {
  const seen = text.slice(0, LOOKED_AT)
  const wide = (seen.match(WIDE)?.length ?? 0) / Math.max(1, seen.length)
  const size = Math.max(1, Math.floor(characters * (1 - SHORTER * wide)))
  if (text.length <= size * 1.3) return [{ start: 0, text }]
  const pieces: { start: number; text: string }[] = []
  for (let start = 0; pieces.length < most;) {
    let end = Math.min(text.length, start + size)
    if (end < text.length)
      for (const stop of STOPS) {
        const at = text.lastIndexOf(stop, end - stop.length)
        if (at <= start + (size >> 1)) continue
        end = at + stop.length
        break
      }
    pieces.push({ start, text: text.slice(start, end) })
    if (end >= text.length) break
    start = Math.max(start + 1, end - (size >> 3))
  }
  return pieces
}

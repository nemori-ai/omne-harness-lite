const EXCERPT = 240
const BEFORE_MATCH = 60
const BINARY_WITHIN = 8000

/** As git tells: a NUL near the start. */
export function isBinary(bytes: Uint8Array): boolean {
  return bytes.subarray(0, BINARY_WITHIN).includes(0)
}

/** A piece of a line that holds the start of the match, cut between characters. */
export function excerptOf(line: string, at: number): string {
  const from = Math.max(0, Math.min(at - BEFORE_MATCH, line.length - EXCERPT))
  return line
    .slice(from, from + EXCERPT)
    .replace(/^[\uDC00-\uDFFF]/, '')
    .replace(/[\uD800-\uDBFF]$/, '')
}

const HEAD = 80

/** The same of a line that begins with where it stands: its beginning is kept, whatever is cut out before the match. */
export function headedExcerptOf(line: string, at: number): string {
  if (at < EXCERPT - HEAD) return excerptOf(line, 0)
  const from = at - BEFORE_MATCH
  const around = line
    .slice(from, from + EXCERPT - HEAD)
    .replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '')
  return `${line.slice(0, HEAD).replace(/[\uD800-\uDBFF]$/, '')}…${around}`
}

/** The lines of a text, without their ends. A line end closes a line, it does not open another. */
export function* linesOf(text: string): Generator<string> {
  let start = 0
  while (start < text.length) {
    const found = text.indexOf('\n', start)
    const end = found < 0 ? text.length : found
    yield text.slice(start, text[end - 1] === '\r' && end > start ? end - 1 : end)
    start = end + 1
  }
}

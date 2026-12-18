export const MIN_PART_BYTES = 16

function unitBytes(text: string, at: number): Readonly<{ units: number; bytes: number }> {
  const code = text.charCodeAt(at)
  if (code === 0x22 || code === 0x5c) return { units: 1, bytes: 2 }
  if (code === 0x08 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d)
    return { units: 1, bytes: 2 }
  if (code < 0x20) return { units: 1, bytes: 6 }
  if (code < 0x80) return { units: 1, bytes: 1 }
  if (code < 0x800) return { units: 1, bytes: 2 }
  if (code >= 0xd800 && code <= 0xdbff) {
    const next = text.charCodeAt(at + 1)
    return next >= 0xdc00 && next <= 0xdfff ? { units: 2, bytes: 4 } : { units: 1, bytes: 6 }
  }
  if (code >= 0xdc00 && code <= 0xdfff) return { units: 1, bytes: 6 }
  return { units: 1, bytes: 3 }
}

const splitsPair = (text: string, at: number): boolean =>
  at > 0 &&
  at < text.length &&
  text.charCodeAt(at - 1) >= 0xd800 &&
  text.charCodeAt(at - 1) <= 0xdbff &&
  text.charCodeAt(at) >= 0xdc00 &&
  text.charCodeAt(at) <= 0xdfff

/** The part of `text` from `offset` whose JSON string form, quotes left out, fits `partBytes`; `next` is null at the end. */
export function entryPart(
  text: string,
  offset: number,
  partBytes: number,
): Readonly<{ part: string; next: number | null }> | null {
  if (partBytes < MIN_PART_BYTES || offset > text.length || splitsPair(text, offset)) return null
  let end = offset
  let bytes = 0
  while (end < text.length) {
    const unit = unitBytes(text, end)
    if (bytes + unit.bytes > partBytes) break
    bytes += unit.bytes
    end += unit.units
  }
  return { part: text.slice(offset, end), next: end < text.length ? end : null }
}

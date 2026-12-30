/** The pieces a tokenizer knows, packed: as strings of their own they would take ten times the room. */
export type Vocabulary = Readonly<{
  longest: number
  /** The number of the piece that stands in the text from `start` to `end`, with this before it; -1 for none. */
  find(prefix: string, text: string, start: number, end: number): number
}>

const PRIME = 16_777_619
const SEED = 0x811c9dc5
const hashed = (hash: number, text: string, start: number, end: number): number => {
  let now = hash
  for (let at = start; at < end; at += 1) now = Math.imul(now ^ text.charCodeAt(at), PRIME)
  return now
}

type Piece = readonly [piece: string, id: number]

/** Goes over the pieces twice: once to know the room they take. */
export function createVocabulary(pieces: Iterable<Piece>): Vocabulary {
  let count = 0
  let length = 0
  for (const [piece] of pieces) {
    count += 1
    length += piece.length
  }
  const slots = new Int32Array(2 ** Math.ceil(Math.log2(count * 2 + 1)))
  const mask = slots.length - 1
  const slotOf = (hash: number) => (hash ^ (hash >>> 15)) & mask
  const ids = new Int32Array(count)
  const ends = new Int32Array(count + 1)
  const units = new Uint16Array(length)
  let at = 0
  let longest = 0
  for (const [piece, id] of pieces) {
    ids[at] = id
    const from = ends[at]!
    ends[at + 1] = from + piece.length
    for (let unit = 0; unit < piece.length; unit += 1) units[from + unit] = piece.charCodeAt(unit)
    longest = Math.max(longest, piece.length)
    let slot = slotOf(hashed(SEED, piece, 0, piece.length))
    while (slots[slot] !== 0) slot = (slot + 1) & mask
    at += 1
    slots[slot] = at
  }

  function stands(at: number, prefix: string, text: string, start: number, end: number): boolean {
    const from = ends[at]!
    if (ends[at + 1]! - from !== prefix.length + end - start) return false
    for (let unit = 0; unit < prefix.length; unit += 1)
      if (units[from + unit] !== prefix.charCodeAt(unit)) return false
    const rest = from + prefix.length - start
    for (let unit = start; unit < end; unit += 1)
      if (units[rest + unit] !== text.charCodeAt(unit)) return false
    return true
  }

  return {
    longest,
    find(prefix, text, start, end) {
      let slot = slotOf(hashed(hashed(SEED, prefix, 0, prefix.length), text, start, end))
      for (; slots[slot] !== 0; slot = (slot + 1) & mask) {
        const at = slots[slot]! - 1
        if (stands(at, prefix, text, start, end)) return ids[at]!
      }
      return -1
    },
  }
}

const OPENING = /"vocab"\s*:\s*\{/u
const PIECE = /\s*("(?:[^"\\]|\\.)*")\s*:\s*(\d+)\s*(?:,|(?=\}))/uy

/** The pieces a tokenizer file holds, out of its text as it is read: it is never there as a whole. `rest` is told what stands around them once they are through. */
export function piecesIn(
  parts: Iterable<string>,
  rest: (text: string) => void = () => {},
): Iterable<Piece> {
  return {
    *[Symbol.iterator]() {
      let text = ''
      let before: string | null = null
      for (const part of parts) {
        text += part
        if (before === null) {
          const opening = OPENING.exec(text)
          if (opening === null) continue
          const from = opening.index + opening[0].length
          before = text.slice(0, from)
          text = text.slice(from)
        }
        let to = 0
        PIECE.lastIndex = 0
        for (let found = PIECE.exec(text); found !== null; found = PIECE.exec(text)) {
          to = PIECE.lastIndex
          yield [JSON.parse(found[1]!) as string, Number(found[2])]
          PIECE.lastIndex = to
        }
        text = text.slice(to)
      }
      rest((before ?? '') + text)
    },
  }
}

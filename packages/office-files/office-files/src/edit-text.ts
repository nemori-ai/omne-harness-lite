import { isXmlText, xmlWritten, type Splice } from './splice.ts'

/** A piece of a text as one tag holds it. `GAP` stands for what is no text: a tab, a break, a note. */
export type Piece = Readonly<{ text: string; start: number; end: number }>
export const GAP: Piece = { text: '\uFFFC', start: -1, end: -1 }
/** Told of every paragraph: in which part it stands and where it begins there, at which place, and of which pieces it is made. */
export type Traced = (path: string, at: string, pieces: readonly Piece[], start: number) => void

export type TextEdit = Readonly<{ at: string; from: string; to: string }>
export type TextRefusal = 'not-found' | 'more-than-once' | 'twice' | 'not-writable'
type Cut = { from: number; to: number; text: string }

const anyBlank = (text: string) =>
  new RegExp(
    text
      .trim()
      .replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&')
      .replace(/\s+/gu, '\\s+'),
    'gu',
  )

/** The places of texts in the parts of a file, and the changes asked for in them. */
export function textEdits() {
  const paragraphs = new Map<string, { path: string; pieces: readonly Piece[] }[]>()
  const cuts = new Map<string, Map<Piece, Cut[]>>()

  function cut(path: string, piece: Piece, made: Cut): boolean {
    const inPart = cuts.get(path) ?? new Map<Piece, Cut[]>()
    cuts.set(path, inPart)
    const before = inPart.get(piece) ?? []
    inPart.set(piece, [...before, made])
    return before.every(({ from, to }) => to <= made.from || from >= made.to)
  }

  return {
    traced: ((path, at, pieces, _start) => {
      if (pieces.length > 0) paragraphs.set(at, [...(paragraphs.get(at) ?? []), { path, pieces }])
    }) satisfies Traced,
    /** The new text stands in the piece where the old one began, and looks as that piece does. */
    change({ at, from, to }: TextEdit): TextRefusal | undefined {
      if (from.trim() === '') return 'not-found'
      if (!isXmlText(to) || /[\r\n]/u.test(to)) return 'not-writable'
      const sought = anyBlank(from)
      const found = (paragraphs.get(at) ?? []).flatMap(each => {
        const whole = each.pieces.map(({ text }) => text).join('')
        return [...whole.matchAll(sought)].map(match => ({
          ...each,
          begin: match.index,
          match: match[0],
        }))
      })
      const [hit] = found
      if (hit === undefined) return 'not-found'
      if (found.length > 1) return 'more-than-once'
      const finish = hit.begin + hit.match.length
      let passed = 0
      let text = to
      let isFree = true
      for (const piece of hit.pieces) {
        const [start, end] = [passed, passed + piece.text.length]
        passed = end
        if (end <= hit.begin || start >= finish) continue
        const made = {
          from: Math.max(hit.begin, start) - start,
          to: Math.min(finish, end) - start,
          text,
        }
        isFree = cut(hit.path, piece, made) && isFree
        text = ''
      }
      return isFree ? undefined : 'twice'
    },
    splices: (path: string, source: string): readonly Splice[] =>
      [...(cuts.get(path) ?? [])].flatMap(([piece, made]) => pieceSplices(source, piece, made)),
    paths: (): readonly string[] => [...cuts.keys()],
  }
}

function pieceSplices(source: string, piece: Piece, made: readonly Cut[]): readonly Splice[] {
  let text = ''
  let at = 0
  for (const cut of made.toSorted((a, b) => a.from - b.from)) {
    text += piece.text.slice(at, cut.from) + cut.text
    at = cut.to
  }
  text += piece.text.slice(at)
  const splice = { start: piece.start, end: piece.end, text: xmlWritten(text) }
  const tag = source.slice(source.lastIndexOf('<', piece.start - 1), piece.start)
  // Word drops the blanks at the ends of a text whose tag does not say to keep them.
  const keeps = !tag.startsWith('<w:t') || text.trim() === text || tag.includes('xml:space')
  const end = piece.start - 1
  return keeps ? [splice] : [{ start: end, end, text: ' xml:space="preserve"' }, splice]
}

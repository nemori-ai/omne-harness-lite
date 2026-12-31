const SVG = 'image/svg+xml'
const LOOKED_AT_BYTES = 65_536

/** What may stand before the root, by how it opens and what ends it. */
const PROLOG: readonly (readonly [opens: string, ends: RegExp])[] = [
  ['<?', /\?>/gu],
  ['<!--', /-->/gu],
  ['<!DOCTYPE', /[[>]/gu],
]
const SPACE = /\s*/uy
const SUBSET_END = /\]\s*>/gu
const ROOT = /<(?:[\w.-]+:)?svg(?<attributes>(?:\s+[^\s=<>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/uy
const ATTRIBUTE = /(?<name>[^\s=]+)\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)')/gu

function matchFrom(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at
  return pattern.exec(text)
}

/** Where a match ends, or the end of the text when there is none: nothing is found behind that. */
const endOf = (pattern: RegExp, text: string, at: number): number =>
  matchFrom(pattern, text, at) === null ? text.length : pattern.lastIndex

/** Goes over each thing before the root once and never back: these bytes are of anybody's making. */
function rootAt(text: string): number {
  let at = endOf(SPACE, text, 0)
  for (;;) {
    const passed = PROLOG.find(([opens]) => text.startsWith(opens, at))
    if (passed === undefined) return at
    at = endOf(passed[1], text, at + passed[0].length)
    if (text[at - 1] === '[') at = endOf(SUBSET_END, text, at)
    at = endOf(SPACE, text, at)
  }
}

function rootAttributes(text: string): ReadonlyMap<string, string> {
  const written = matchFrom(ROOT, text, rootAt(text))?.groups?.['attributes'] ?? ''
  return new Map(
    [...written.matchAll(ATTRIBUTE)].map(({ groups }) => [
      groups?.['name'] ?? '',
      groups?.['double'] ?? groups?.['single'] ?? '',
    ]),
  )
}

const declarations = (style: string): ReadonlyMap<string, string> =>
  new Map(
    style.split(';').map(each => {
      const [name = '', ...value] = each.split(':')
      return [name.trim().toLowerCase(), value.join(':')]
    }),
  )

function hasProportion(viewBox: string | undefined): boolean {
  const [, , width = 0, height = 0] = (viewBox ?? '')
    .trim()
    .split(/[\s,]+/u)
    .map(Number)
  return width > 0 && height > 0
}

/** Left open to the room there is: not written, `auto`, or a share of that room. */
function isOpen(length = ''): boolean {
  const written = length.trim().toLowerCase()
  return written === '' || written === 'auto' || written.endsWith('%')
}

/** Whether a picture says how wide it is; what cannot be read counts as saying so. A browser tells a width of one
 * that gives a proportion alone too, so the root tag is asked. */
export function hasOwnWidth(bytes: Uint8Array, mediaType: string): boolean {
  if (mediaType !== SVG) return true
  const root = rootAttributes(new TextDecoder().decode(bytes.subarray(0, LOOKED_AT_BYTES)))
  if (!hasProportion(root.get('viewBox'))) return true
  const style = declarations(root.get('style') ?? '')
  return ['width', 'height'].some(side => !isOpen(style.get(side) ?? root.get(side)))
}

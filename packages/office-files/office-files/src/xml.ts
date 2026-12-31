/** One tag as it stands in the text. Names are without their prefix. */
export type Tag = Readonly<{
  name: string
  /** What stands between the name and the end of the tag. */
  attributes: string
  /** Where the tag begins and ends in the text. */
  start: number
  end: number
}>

export type XmlReader = Readonly<{
  /** `isEmpty`: the tag closes itself; `close` is told of it all the same. */
  open?(tag: Tag, isEmpty: boolean): void
  close?(name: string, end: number): void
  text?(value: string): void
}>

/** The text is not XML this reads: a tag that never ends, tags that do not match, or a DOCTYPE. */
export class BadXml extends Error {}

const DEPTH_MOST = 256
const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function characterOf(entity: string): string {
  const named = NAMED[entity]
  if (named !== undefined) return named
  const code = entity.startsWith('#x')
    ? Number.parseInt(entity.slice(2), 16)
    : entity.startsWith('#')
      ? Number.parseInt(entity.slice(1), 10)
      : Number.NaN
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) throw new BadXml(`&${entity};`)
  return String.fromCodePoint(code)
}

export const unescaped = (text: string): string =>
  text.includes('&')
    ? text.replace(/&([^;&]{1,12});/gu, (_, entity: string) => characterOf(entity))
    : text

const withoutPrefix = (name: string) => name.slice(name.indexOf(':') + 1)

/** The value of one attribute, by its name with its prefix if it has one. */
export function attributeOf(
  { attributes }: Pick<Tag, 'attributes'>,
  name: string,
): string | undefined {
  let from = 0
  for (;;) {
    const at = attributes.indexOf(name, from)
    if (at < 0) return undefined
    from = at + name.length
    const before = attributes.charCodeAt(at - 1)
    if (at > 0 && before > 32) continue
    const [, quote, value] =
      /^\s*=\s*(["'])([\s\S]*?)\1/u.exec(attributes.slice(from, from + 4096)) ?? []
    if (quote !== undefined && value !== undefined) return unescaped(value)
  }
}

/** Where a tag that begins at `from` ends: a `>` within a quoted value is not its end. */
function endOfTag(source: string, from: number): number {
  let end = source.indexOf('>', from)
  if (end < 0) throw new BadXml('a tag has no end')
  const inside = source.slice(from, end)
  if (!inside.includes('"') && !inside.includes("'")) return end
  let quote = ''
  for (let at = from; at < source.length; at += 1) {
    const character = source[at]!
    if (quote !== '') {
      if (character === quote) quote = ''
    } else if (character === '"' || character === "'") quote = character
    else if (character === '>') return at
  }
  throw new BadXml('a quoted value has no end')
}

const past = (source: string, mark: string, from: number): number => {
  const at = source.indexOf(mark, from)
  if (at < 0) throw new BadXml(`no ${mark}`)
  return at + mark.length
}

/** Tells a reader of the tags and texts of a document, in order. No entity is fetched or expanded but the five and characters by number. */
export function readXml(source: string, reader: XmlReader): void {
  const open: string[] = []
  let at = 0
  for (;;) {
    const start = source.indexOf('<', at)
    if (start < 0) break
    if (start > at && open.length > 0) reader.text?.(unescaped(source.slice(at, start)))
    const mark = source[start + 1]
    if (mark === '?') {
      at = past(source, '?>', start)
      continue
    }
    if (mark === '!') {
      if (source.startsWith('<!--', start)) at = past(source, '-->', start + 4)
      else if (source.startsWith('<![CDATA[', start)) {
        at = past(source, ']]>', start)
        reader.text?.(source.slice(start + 9, at - 3))
      } else throw new BadXml('a DOCTYPE')
      continue
    }
    const end = endOfTag(source, start)
    at = end + 1
    if (mark === '/') {
      const name = source.slice(start + 2, end).trimEnd()
      if (open.pop() !== name) throw new BadXml(`</${name}>`)
      reader.close?.(withoutPrefix(name), at)
      continue
    }
    const isEmpty = source[end - 1] === '/'
    const inside = source.slice(start + 1, isEmpty ? end - 1 : end)
    const space = inside.search(/\s/u)
    const name = space < 0 ? inside : inside.slice(0, space)
    if (name === '') throw new BadXml('a tag without a name')
    const tag = {
      name: withoutPrefix(name),
      attributes: space < 0 ? '' : inside.slice(space),
      start,
      end: at,
    }
    reader.open?.(tag, isEmpty)
    if (isEmpty) reader.close?.(tag.name, at)
    else if (open.push(name) > DEPTH_MOST) throw new BadXml('too deep')
  }
  if (open.length > 0) throw new BadXml(`<${open.at(-1)}> is not closed`)
}

/** The text of an XML part, by the byte order mark it begins with. */
export function xmlText(bytes: Uint8Array): string {
  const [first, second] = bytes
  if (first === 0xff && second === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (first === 0xfe && second === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  return new TextDecoder('utf-8').decode(bytes)
}

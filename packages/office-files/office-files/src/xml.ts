export type Tag = Readonly<{
  name: string
  attributes: string
  start: number
  end: number
}>

export type XmlReader = Readonly<{
  open?(tag: Tag, isEmpty: boolean): void
  close?(name: string, end: number): void
  text?(value: string, start: number, end: number): void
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

const oneBreak = (text: string) => (text.includes('\r') ? text.replace(/\r\n?/gu, '\n') : text)

const withoutPrefix = (name: string) => name.slice(name.indexOf(':') + 1)

/** The value of an attribute. A name with a prefix is met by its rest too: a writer may call the namespace what it likes. */
export function attributeOf(
  { attributes }: Pick<Tag, 'attributes'>,
  name: string,
): string | undefined {
  const local = name.includes(':') ? name.slice(name.indexOf(':')) : undefined
  if (!attributes.includes(local ?? name)) return undefined
  let near: string | undefined
  for (let from = 0; ;) {
    const equals = attributes.indexOf('=', from)
    if (equals < 0) break
    const said = attributes.slice(from, equals).trim()
    let at = equals + 1
    while (attributes.charCodeAt(at) <= 32) at += 1
    const end = attributes.indexOf(attributes[at] ?? '"', at + 1)
    if (end < 0) break
    if (said === name) return unescaped(attributes.slice(at + 1, end))
    if (local !== undefined && said.endsWith(local) && !said.startsWith('xmlns:'))
      near ??= attributes.slice(at + 1, end)
    from = end + 1
  }
  return near === undefined ? undefined : unescaped(near)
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

function afterMark(source: string, start: number, reader: XmlReader): number {
  if (source[start + 1] === '?') return past(source, '?>', start)
  if (source.startsWith('<!--', start)) return past(source, '-->', start + 4)
  if (!source.startsWith('<![CDATA[', start)) throw new BadXml('a DOCTYPE')
  const at = past(source, ']]>', start)
  reader.text?.(oneBreak(source.slice(start + 9, at - 3)), start, at)
  return at
}

function openedAt(source: string, start: number, end: number): Tag & { written: string } {
  const inside = source.slice(start + 1, end)
  const space = inside.search(/\s/u)
  const written = space < 0 ? inside : inside.slice(0, space)
  if (written === '') throw new BadXml('a tag without a name')
  const attributes = space < 0 ? '' : inside.slice(space)
  return { written, name: withoutPrefix(written), attributes, start, end }
}

/** Tells a reader of the tags and texts of a document, in order. No entity is fetched or expanded but the five and characters by number. */
export function readXml(source: string, reader: XmlReader): void {
  const open: string[] = []
  let at = 0
  for (;;) {
    const start = source.indexOf('<', at)
    if (start < 0) break
    if (start > at && open.length > 0)
      reader.text?.(unescaped(oneBreak(source.slice(at, start))), at, start)
    const mark = source[start + 1]
    if (mark === '?' || mark === '!') {
      at = afterMark(source, start, reader)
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
    const { written, ...tag } = openedAt(source, start, isEmpty ? end - 1 : end)
    reader.open?.({ ...tag, end: at }, isEmpty)
    if (isEmpty) reader.close?.(tag.name, at)
    else if (open.push(written) > DEPTH_MOST) throw new BadXml('too deep')
  }
  if (open.length > 0) throw new BadXml(`<${open.at(-1)}> is not closed`)
}

export function xmlText(bytes: Uint8Array): string {
  const [first, second] = bytes
  if (first === 0xff && second === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (first === 0xfe && second === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  return new TextDecoder('utf-8').decode(bytes)
}

/** `within`: the names of the tags around, the last of them the one told of. */
type OnTag = (tag: Tag, within: readonly string[]) => void
export type TagReader = Readonly<{
  opened?: Readonly<Record<string, OnTag>>
  closed?: Readonly<Record<string, (within: readonly string[]) => void>>
  text?(value: string, within: readonly string[], start: number, end: number): void
  passed?: ReadonlySet<string>
}>

/** Tells of tags by their names, and once of what is drawn a second time for programs that do not know the first form. */
export function readTags(
  source: string,
  { opened = {}, closed = {}, text, passed }: TagReader,
): void {
  const within: string[] = []
  let skipped = 0
  readXml(source, {
    open(tag) {
      within.push(tag.name)
      if (skipped > 0 || tag.name === 'Fallback' || passed?.has(tag.name)) skipped += 1
      else if (Object.hasOwn(opened, tag.name)) opened[tag.name]!(tag, within)
    },
    text(value, start, end) {
      if (skipped === 0) text?.(value, within, start, end)
    },
    close(name) {
      within.pop()
      if (skipped > 0) skipped -= 1
      else if (Object.hasOwn(closed, name)) closed[name]!(within)
    },
  })
}

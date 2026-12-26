import { createHash } from 'node:crypto'
import type { FileDigest, FileIdentity } from '@omne-harness/execution-environment-contract'
import type { FilesAuthorEnvironment } from './environment.ts'
import type { ChangedNow, SeenFiles, SinceSeen } from './seen-files.ts'
import type { FileAsk } from './files-failures.ts'
import { placePath, type WorkingDirectory } from './files-paths.ts'
import type { Undone } from './text.ts'

/** The most one read takes, whatever the call asks: a page always fits the value a program is given. */
export const READ_PAGE_MAX_BYTES = 1024 * 1024

const HEAD_BYTES = 64 * 1024
const NEWLINE = 10
const ATTEMPTS = 3

export function seenBy(
  { seen, files }: FilesAuthorEnvironment,
  directory: WorkingDirectory | undefined,
): SeenFiles {
  const at = (path: string) => placePath(path, directory)
  return {
    look: request => (seen?.look ?? files.read.bind(files))({ ...request, path: at(request.path) }),
    since: path => seen?.since(at(path)) ?? Promise.resolve({ kind: 'not-known' }),
    shown: path => seen?.shown(at(path)),
    notAllShown: path => seen?.notAllShown(at(path)),
    attempts: seen?.attempts ?? ATTEMPTS,
  }
}

/** All of a file as it is now. `bytes` is null past what the caller asked to keep of it. */
export type Now = Readonly<{
  identity: FileIdentity
  digest: FileDigest
  sizeBytes: number
  bytes: Uint8Array | null
  isText: boolean
  hasNul: boolean
  lineCount: number
  head: readonly string[]
}>

export type NotNow =
  /** Another file, or another content, took its place while it was read. */
  Readonly<{ kind: 'moved' }> | Readonly<{ kind: 'refused'; result: Undone; isAbsent: boolean }>

const decoded = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

export function linesOf(text: string): readonly string[] {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

function createReading(kept: number) {
  const hash = createHash('sha256')
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const pages: Uint8Array[] = []
  let [sizeBytes, ends, last] = [0, 0, NEWLINE]
  let [isText, hasNul] = [true, false]
  return {
    take(page: Uint8Array, eof: boolean): void {
      hash.update(page)
      if (sizeBytes <= Math.max(kept, HEAD_BYTES)) pages.push(page)
      sizeBytes += page.byteLength
      for (let at = page.indexOf(NEWLINE); at >= 0; at = page.indexOf(NEWLINE, at + 1)) ends += 1
      last = page.at(-1) ?? last
      hasNul ||= page.includes(0)
      try {
        if (isText) decoder.decode(page, { stream: !eof })
      } catch {
        isText = false
      }
    },
    over(identity: FileIdentity): Now {
      const held = Buffer.concat(pages)
      return {
        identity,
        digest: `sha256:${hash.digest('hex')}`,
        sizeBytes,
        bytes: sizeBytes <= kept ? held : null,
        isText,
        hasNul,
        lineCount: ends + (last === NEWLINE ? 0 : 1),
        head: isText ? linesOf(decoded(held.subarray(0, HEAD_BYTES))) : [],
      }
    },
  }
}

export async function readNow(
  { path }: Pick<FileAsk, 'path'>,
  look: SeenFiles['look'],
  kept = Infinity,
): Promise<Now | NotNow> {
  const reading = createReading(kept)
  let first: FileIdentity | undefined
  let offset = 0
  for (;;) {
    const result = await look({ path, offsetBytes: offset, limitBytes: READ_PAGE_MAX_BYTES })
    if (result.kind === 'rejected' && result.reason === 'conflict') return { kind: 'moved' }
    if (result.kind !== 'done') {
      const isAbsent =
        first === undefined && result.kind === 'rejected' && result.reason === 'notFound'
      return { kind: 'refused', result, isAbsent }
    }
    const page = result.value
    const isOther =
      first !== undefined &&
      (first.version !== page.version || first.object.token !== page.object.token)
    if (isOther || (!page.eof && page.nextOffsetBytes <= offset)) return { kind: 'moved' }
    first ??= page
    reading.take(page.bytes, page.eof)
    if (page.eof) return reading.over(first)
    offset = page.nextOffsetBytes
  }
}

export type Standing = SinceSeen

/** Whether whoever the call works for has seen all that a change was made on top of. */
export const isAllSeen = (now: Now, standing: Standing): boolean =>
  standing.kind === 'same' || now.sizeBytes === 0

/** A version the call names itself goes before what is recorded. */
export async function standingOf(
  now: Now,
  { path, expectedVersion }: Pick<FileAsk, 'path' | 'expectedVersion'>,
  seen: SeenFiles,
): Promise<Standing> {
  if (expectedVersion === undefined) return seen.since(path)
  if (expectedVersion === now.identity.version) return { kind: 'same' }
  const since = await seen.since(path)
  return since.kind === 'changed' ? since : { kind: 'changed', lines: null }
}

export const LINES_SHOWN = 40
const LINE_SHOWN = 200
const numbered = (line: string, number: number) =>
  `${String(number)}\t${isLong(line) ? `${line.slice(0, LINE_SHOWN).toWellFormed()}…` : line.replace(/\r$/u, '')}`

const counted = (count: number, what: string) => `${String(count)} ${what}${count === 1 ? '' : 's'}`

const rangeText = ({ afterLine, count }: ChangedNow): string =>
  count === 1 ? String(afterLine + 1) : `${String(afterLine + 1)}-${String(afterLine + count)}`

const PLACES_TOLD = 50
const takenOut = ({ afterLine, removed }: ChangedNow): string =>
  `${counted(removed, 'line')} taken out ${afterLine === 0 ? 'at the start' : `after line ${String(afterLine)}`}`

export function changedText(lines: readonly ChangedNow[]): string {
  const told = lines.slice(0, PLACES_TOLD)
  const more = lines.length > told.length ? [`and ${String(lines.length - told.length)} more`] : []
  const ranges = told.filter(({ count }) => count > 0).map(rangeText)
  const gone = told.filter(({ count }) => count === 0).map(takenOut)
  return [
    ...(ranges.length === 0
      ? []
      : [
          `${ranges.length === 1 && !ranges[0]?.includes('-') ? 'line' : 'lines'} ${ranges.join(', ')}`,
        ]),
    ...gone,
    ...more,
  ].join('; ')
}

/** What stands in a file now, in no more lines than there is room for. `isAll`: with it the caller has seen the whole text; `isMore`: a read would show it the rest. */
export type Shown = Readonly<{ text: string; isAll: boolean; isMore: boolean; used: number }>
const isLong = (line: string) => line.length > LINE_SHOWN

function headShown(now: Now, room: number): Shown {
  const lines = now.head.slice(0, room)
  const rest = now.lineCount - lines.length
  const isAll = rest <= 0 && !lines.some(isLong)
  return {
    text: [
      ...lines.map((line, index) => numbered(line, index + 1)),
      rest > 0
        ? `Not shown: the other ${counted(rest, 'line')}.`
        : isAll
          ? 'That is all of it.'
          : 'Those are all its lines; the long ones are cut.',
    ].join('\n'),
    isAll,
    isMore: !isAll,
    used: lines.length,
  }
}

function changesShown(
  lines: readonly string[],
  places: readonly ChangedNow[],
  most: number,
): Shown {
  const rows: string[] = []
  const unshown: ChangedNow[] = []
  let used = 0
  let isCut = false
  for (const place of places) {
    const { afterLine, count } = place
    const fits = Math.min(count, most - used)
    if (count === 0) rows.push(`(${takenOut(place)})`)
    const part = lines.slice(afterLine, afterLine + fits)
    rows.push(...part.map((line, index) => numbered(line, afterLine + index + 1)))
    used += fits
    isCut ||= part.some(isLong)
    if (fits < count) unshown.push({ afterLine: afterLine + fits, count: count - fits, removed: 0 })
  }
  rows.push(
    unshown.length === 0
      ? `${isCut ? 'Long lines are cut. ' : ''}Everything else is as it was.`
      : `Changed too, and not shown: ${changedText(unshown)}.`,
  )
  const isAll = unshown.length === 0 && !isCut
  return { text: rows.join('\n'), isAll, isMore: !isAll, used }
}

export function shownNow(now: Now, standing: Standing, room = LINES_SHOWN): Shown {
  const version = `version ${JSON.stringify(now.identity.version)}`
  if (!now.isText || now.hasNul)
    return {
      text: `it has ${counted(now.sizeBytes, 'byte')} and is not text; ${version}.`,
      isAll: false,
      isMore: false,
      used: 0,
    }
  if (now.sizeBytes === 0)
    return { text: `it is empty; ${version}.`, isAll: true, isMore: false, used: 0 }
  const has = `it has ${counted(now.lineCount, 'line')}; ${version}.`
  if (standing.kind === 'changed' && standing.lines !== null && now.bytes !== null) {
    const shown = changesShown(linesOf(decoded(now.bytes)), standing.lines, room)
    return { ...shown, text: `${has} What changed, each line after its number:\n${shown.text}` }
  }
  const unknown = standing.kind === 'changed' ? ' Which lines changed is not known here.' : ''
  const shown = headShown(now, room)
  return {
    ...shown,
    text: `${has}${unknown} Its first lines, each after its number:\n${shown.text}`,
  }
}

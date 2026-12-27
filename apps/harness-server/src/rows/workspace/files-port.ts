import { PORTS_POINT, type PortCaller, type PortItem } from '@omne-harness/plugin-host-local'
import type { PortAnswer, PortData, PortFactory } from '@omne-harness/plugin-protocol'
import type { Shape } from '@omne-harness/shape'
import {
  directoryHolds,
  FILE_PAGES,
  pathBelow,
  relativePath,
  type FileRange,
  type ContentsAnswer,
  type FilesPattern,
  type FilesPosition,
  type FilesSkipped,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import {
  isNoReach,
  pluginReach,
  refused,
  unavailable,
  type ReachedDirectory,
  type PluginReach,
  type PluginReachPorts,
} from './plugin-reach.ts'
import { pageTokens, type PageTokens } from './page-token.ts'
import type { ReadingTurns } from './reading-turns.ts'

export const WORKSPACE_FILES_PORT = 'workspace-files'
const MOST_PATHS = 100
const MOST_BYTES = 4 * 1024 * 1024
const AT_ONCE = 16

type Contents = PluginReachPorts['contents']
type Fields = Readonly<Record<string, PortData>>
type At = Readonly<{ contents: Contents; reach: PluginReach; tokens: PageTokens }>
type Method = (at: At, fields: Fields) => Promise<PortAnswer>

const done = (value: PortData): PortAnswer => ({ outcome: 'done', value })
const text = (value: PortData | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined
const given = <K extends string, T>(key: K, value: T | undefined) =>
  (value === undefined ? {} : { [key]: value }) as Readonly<Partial<Record<K, T>>>

function outside({ directories, only }: PluginReach, path: string): PortAnswer {
  if (only !== null && !directoryHolds(only, path as RelativePath))
    return refused(`outside: ${path} is not in ${only}, which this call was made for`)
  const where =
    directories.length === 0
      ? 'there is no directory of this workspace that is declared so and that this call may read'
      : `this plugin may read ${directories.map(each => each.path).join(', ')}`
  return refused(`outside: ${path} is not in what this plugin interprets; ${where}`) as PortAnswer
}

/** Of an answer that is no content: undefined when it is one. */
function withoutContent<T>(
  path: string,
  answer: ContentsAnswer<T>,
): Exclude<PortAnswer, { outcome: 'done' }> | undefined {
  switch (answer.kind) {
    case 'read':
      return undefined
    case 'absent':
      return refused(`absent: there is nothing at ${path}`)
    case 'refused':
      return refused(`${answer.reason}: ${path}`)
    case 'replaced':
      return unavailable('the workspace is not there now: another directory stands in its place')
    case 'unavailable':
      return unavailable(answer.diagnostic)
  }
}

/** What was left out, named only where it may be named; how many there were is told of all. */
const toldOf = (reach: PluginReach, skipped: readonly FilesSkipped[]) =>
  Promise.all(
    skipped.map(async each => {
      const isGiven = await Promise.all(each.first.map(path => reach.holds(path as RelativePath)))
      return { ...each, first: each.first.filter((_, at) => isGiven[at]) }
    }),
  )

/** Null when it is none of what this plugin may read. */
const pathIn = async (reach: PluginReach, written: string) => {
  const path = relativePath(written)
  return path === null ? null : reach.named(path)
}

const entryOf = ({ path, partOf }: ReachedDirectory): PortData => ({
  name: path,
  kind: 'directory',
  ...given('partOf', partOf),
})
const NOT_A_PAGE = refused(
  'invalid: after is the next of the page before, as it was given; it holds while the server that gave it runs',
)

async function list({ contents, reach, tokens }: At, fields: Fields): Promise<PortAnswer> {
  const written = text(fields['path'])
  if (written === undefined)
    return done({ entries: reach.directories.map(entryOf), skipped: [], next: null })
  const path = await pathIn(reach, written)
  if (path === null) return outside(reach, written)
  if (typeof path !== 'string') return path
  const token = text(fields['after'])
  const after = token === undefined ? undefined : tokens.open(token)
  if (token !== undefined && typeof after !== 'string') return NOT_A_PAGE
  const page = { ...given('after', after as string | undefined), limit: FILE_PAGES.entries }
  const answer = await contents.list({ ...reach.root, path }, page)
  if (answer.kind !== 'read') return withoutContent(path, answer)!
  const { entries, skipped, next } = answer.value
  const isGiven = await Promise.all(entries.map(({ name }) => reach.mayTell(pathBelow(path, name))))
  return done({
    entries: entries.filter((_, at) => isGiven[at]),
    skipped: await toldOf(reach, skipped),
    next: next === null ? null : tokens.seal(next),
  } as unknown as PortData)
}

type ReadOne = Readonly<{ path: string; bytes: number }> &
  Readonly<{ answer: PortData } | { ended: PortAnswer }>

/** Where the last whole character of the bytes ends. */
function wholeCharacters(bytes: Uint8Array): number {
  let begins = bytes.length - 1
  while (begins > 0 && begins > bytes.length - 4 && (bytes[begins]! & 0xc0) === 0x80) begins -= 1
  const lead = bytes[begins] ?? 0
  const needs = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1
  return begins + needs > bytes.length ? begins : bytes.length
}

function decoded(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

async function readOne(
  contents: Contents,
  reach: PluginReach,
  written: string,
  from: number,
): Promise<ReadOne> {
  const none = (kind: string, reason?: string) => ({
    path: written,
    bytes: 0,
    answer: { path: written, kind, ...given('reason', reason) },
  })
  const path = await pathIn(reach, written)
  if (path === null) return none('refused', 'outside')
  if (typeof path !== 'string') return none('unread', path.reason)
  const range: FileRange = { from, bytes: FILE_PAGES.partBytes }
  const read = await contents.read({ ...reach.root, path }, range)
  if (read.kind === 'absent') return none('gone')
  if (read.kind === 'refused') return none('refused', read.reason)
  if (read.kind !== 'read') {
    const ended = withoutContent(path, read)!
    return read.kind === 'unavailable'
      ? none('unread', read.diagnostic)
      : { path: written, bytes: 0, ended }
  }
  const { part, bytes, version } = read.value
  const ends = from + part.length < bytes ? wholeCharacters(part) : part.length
  const words = decoded(part.subarray(0, ends))
  if (words === null) return none('refused', 'not-text')
  const next = from + ends < bytes ? from + ends : null
  return {
    path: written,
    bytes: part.length,
    answer: { path: written, kind: 'read', text: words, version, bytes, next },
  }
}

async function read({ contents, reach }: At, fields: Fields): Promise<PortAnswer> {
  const paths = fields['paths'] as readonly string[]
  const from = (fields['from'] as number | undefined) ?? 0
  if (paths.length === 0) return refused('invalid: paths names at least one file')
  if (from < 0 || (from > 0 && paths.length > 1))
    return refused('invalid: from is a place in one file, so paths names that one alone')
  const answers: PortData[] = []
  let bytes = 0
  for (let at = 0; at < paths.length; at += AT_ONCE) {
    if (bytes >= MOST_BYTES) return done({ files: answers, rest: paths.slice(at) })
    const some = await Promise.all(
      paths.slice(at, at + AT_ONCE).map(path => readOne(contents, reach, path, from)),
    )
    for (const one of some) {
      if ('ended' in one) return one.ended
      answers.push(one.answer)
      bytes += one.bytes
    }
  }
  return done({ files: answers, rest: [] })
}

function patternOf(fields: Fields): FilesPattern | null {
  const written = (['name', 'text', 'regex'] as const).flatMap(by => {
    const value = text(fields[by])
    return value === undefined ? [] : [{ by, [by]: value } as unknown as FilesPattern]
  })
  return written.length === 1 ? written[0]! : null
}

type Stopped = Readonly<{ start: RelativePath; after?: FilesPosition }>

/** One start of a search after the other: what this plugin may not read is not looked in, so neither where a page ends nor that there is another tells of it. */
async function find({ contents, reach, tokens }: At, fields: Fields): Promise<PortAnswer> {
  const written = text(fields['path'])!
  const path = await pathIn(reach, written)
  if (path === null) return outside(reach, written)
  if (typeof path !== 'string') return path
  const pattern = patternOf(fields)
  if (pattern === null) return refused('invalid: write exactly one of name, text and regex')
  const { starts, without } = await reach.searched(path)
  const token = text(fields['after'])
  const stopped =
    token === undefined ? { start: path } : (tokens.open(token) as Stopped | undefined)
  const nth = starts.findIndex(each => each === stopped?.start)
  if (stopped === undefined || nth < 0) return NOT_A_PAGE
  const { start, after } = stopped
  const asked = {
    pattern,
    ...given('ignoreCase', fields['ignoreCase'] as boolean | undefined),
    ...given('everything', fields['everything'] as boolean | undefined),
    ...given('after', after),
    without: without.filter(each => each !== start && directoryHolds(start, each)),
    limit: FILE_PAGES.hits,
  }
  const answer = await contents.find({ ...reach.root, path: start }, asked)
  if (answer.kind !== 'read') return withoutContent(start, answer)!
  const { hits, skipped, end } = answer.value
  const isGiven = await Promise.all(hits.map(hit => reach.holds(hit.path)))
  const further = starts[nth + 1]
  const next: Stopped | null =
    end.kind === 'more'
      ? { start, after: end.after }
      : further === undefined
        ? null
        : { start: further }
  return done({
    hits: hits.filter((_, at) => isGiven[at]),
    skipped: await toldOf(reach, skipped),
    next: next === null ? null : tokens.seal(next),
  } as unknown as PortData)
}

const METHODS: Readonly<Record<'list' | 'read' | 'find', Method>> = { list, read, find }

export type FilesPortPorts = Omit<PluginReachPorts, 'contents'> &
  Readonly<{ reading: ReadingTurns }>

/** The port `workspace-files`: the code of a plugin reads the directories it interprets, in the instance its call was pinned to or the one it writes. */
export function workspaceFilesPort(ports: FilesPortPorts): PortFactory<PortCaller> {
  const tokens = pageTokens()
  return (caller, ended = new AbortController().signal) =>
    Object.fromEntries(
      Object.entries(METHODS).map(([name, method]) => [
        name,
        async (input: PortData): Promise<PortAnswer> => {
          const fields = (input ?? {}) as Fields
          const answer = await ports.reading(
            { tenant: caller.tenant, call: ended },
            async contents => {
              const instance = text(fields['instance'])
              const reach = await pluginReach({ ...ports, contents }, caller, instance)
              return isNoReach(reach) ? reach : method({ contents, reach, tokens }, fields)
            },
          )
          return ended.aborted ? { outcome: 'closed' } : answer
        },
      ]),
    )
}

const TEXT = { kind: 'text' } as const satisfies Shape
const FLAG = { kind: 'boolean' } as const satisfies Shape
const INSTANCE = {
  shape: TEXT,
  optional: true,
  says: 'the instance to read in: of a tool call, one its session worked in when it was made, and left out when that was one',
} as const
const inside = (says: string) => ({
  shape: TEXT,
  says: `${says}, from the root of the workspace, in a directory this plugin interprets`,
})
const REFUSALS =
  'refused with outside (it is not in a directory whose convention this plugin alone interprets; the reason names those), which-instance (write instance; the reason names them), not-attached (the session of the call does not work there), not-permitted, absent or invalid; unavailable with the reason when the workspace or what is declared there cannot be read now, which does not mean that there is nothing'

export const workspaceFilesPortEntry = (ports: FilesPortPorts) => ({
  point: PORTS_POINT,
  key: WORKSPACE_FILES_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${WORKSPACE_FILES_PORT}@workspace`,
  item: {
    make: workspaceFilesPort(ports),
    effect: 'read',
    methods: {
      list: {
        takes: {
          kind: 'object',
          fields: {
            path: {
              ...inside('the directory'),
              optional: true,
            },
            after: { shape: TEXT, optional: true, says: 'the next of the page before' },
            instance: INSTANCE,
          },
        },
        answers: `done with { entries: [{ name, kind: file | directory | link, bytes?, modifiedMs?, ignored }], skipped: [{ why, count, first }], next }: at most ${String(FILE_PAGES.entries)} by the order of names, next what to give as after for the next page or null at the end. Without path, the directories this plugin may read, each by its whole path: { name, kind: directory, partOf? }, with partOf when the call may read only this part of partOf, the directory that is declared. ${REFUSALS}`,
      },
      read: {
        takes: {
          kind: 'object',
          fields: {
            paths: {
              shape: { kind: 'array', item: TEXT, max: MOST_PATHS },
              says: `the files, at most ${String(MOST_PATHS)}, each from the root of the workspace, in a directory this plugin interprets`,
            },
            from: {
              shape: { kind: 'integer' },
              optional: true,
              says: 'the byte to read on from, for one file: the next it was answered with',
            },
            instance: INSTANCE,
          },
        },
        answers: `done with { files, rest }: files in the order asked, each { path, kind: read, text, version, bytes, next } with at most ${String(FILE_PAGES.partBytes)} bytes of it, bytes its whole size and next where to read on or null at its end; or { path, kind: gone }, { path, kind: refused, reason: outside | not-text | is-link | … } or { path, kind: unread, reason }. rest: the paths not read because the answer was full; ask for them again. ${REFUSALS}`,
      },
      find: {
        takes: {
          kind: 'object',
          fields: {
            path: inside('the directory to look below'),
            name: { shape: TEXT, optional: true, says: 'a part of a name, or a glob' },
            text: { shape: TEXT, optional: true, says: 'words in a line' },
            regex: { shape: TEXT, optional: true, says: 'an RE2 expression for a line' },
            ignoreCase: { shape: FLAG, optional: true },
            everything: { shape: FLAG, optional: true, says: 'what is ignored as well' },
            after: { shape: TEXT, optional: true, says: 'the next of the page before' },
            instance: INSTANCE,
          },
        },
        answers: `done with { hits: [{ path, kind, line: { number, excerpt } | null }], skipped: [{ why, count, first }], next }: exactly one of name, text and regex is written; next is what to give as after to look on, though a page may have no hits, or null when it looked everywhere it may. ${REFUSALS}`,
      },
    },
    example: '{"port": "workspace-files", "method": "list", "input": {}}',
  } satisfies PortItem,
})

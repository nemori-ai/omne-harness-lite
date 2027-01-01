import {
  nameGlob,
  type FileSearchHit,
  type FileSearchPattern,
  type FileSearchPosition,
  type FileSkips,
} from '@omne-harness/execution-environment-contract'
import { given, isToolBrief, type CallFailure } from '@omne-harness/tool-contract/provider'
import { oneProblem } from './argument-check.ts'
import type { FilesAuthorEnvironment } from './environment.ts'
import { fileFailure, namedPath, type FileAsk } from './files-failures.ts'
import type { Answer } from './program-side.ts'
import type { Arguments } from './protocol.ts'
import { confirmation, versionText } from './text.ts'

type Files = FilesAuthorEnvironment['files']
type Found = Extract<Awaited<ReturnType<Files['search']>>, { kind: 'done' }>['value']

const invalid = (at: string, got: string, takes: string): CallFailure => ({
  kind: 'invalid',
  problems: oneProblem(at, given(got), takes),
})
const WRONG_PATTERN: Readonly<Record<string, string>> = {
  name: 'it is no whole glob: close every [ and {, or put \\ before one that is a character of the name',
  content: 'it is looked for within one line, so it takes no line break; send one of its lines',
  regex:
    'it is no RE2 expression: every bracket must be closed, and there is no lookaround and no backreference; for an exact text use match "content"',
}
const TOO_LARGE =
  'the expression is too large to run once its counted repeats ({n}, {n,m}) are written out; count less, or look for a part of it'

type NotSearched = Exclude<Awaited<ReturnType<Files['search']>>, { kind: 'done' }>

async function searchFailure(refused: NotSearched, ask: FileAsk, args: Arguments) {
  if (!('pattern' in refused)) return fileFailure(refused, ask)
  const takes = refused.pattern === 'tooLarge' ? TOO_LARGE : WRONG_PATTERN[args.text('match')]!
  return invalid('pattern', args.text('pattern'), takes)
}

const AFTER = 'it takes the next of the page before, copied whole; leave it out to start again'

const limitOf = (args: Arguments) => (args.has('limit') ? { limit: args.number('limit', 1) } : {})

/** Left out on purpose; for any other reason the paths are worth a look. */
const ASKED_FOR: ReadonlySet<FileSkips['why']> = new Set(['excluded', 'ignored'])
const SHOWN = 3

function skippedText(skipped: readonly FileSkips[]): string {
  return skipped
    .map(({ why, count, first }) => {
      const shown = ASKED_FOR.has(why)
        ? []
        : first.slice(0, SHOWN).map(path => JSON.stringify(path))
      const more = shown.length > 0 && count > shown.length ? ', ...' : ''
      return `\nskipped ${why}=${count}${shown.length > 0 ? ` (${shown.join(', ')}${more})` : ''}`
    })
    .join('')
}

const isEntryName = (name: unknown): name is string =>
  typeof name === 'string' && !['', '.', '..'].includes(name) && !/[/\0]/u.test(name)

export async function listEntries(ask: FileAsk, args: Arguments, header: string): Promise<Answer> {
  const after = args.optionalText('after')
  if (after !== undefined && !isEntryName(after)) return { failure: invalid('after', after, AFTER) }
  const limit = limitOf(args)
  const listed = await ask.files.list({
    path: ask.path,
    ...(after !== undefined && { after }),
    ...limit,
  })
  if (listed.kind !== 'done') return { failure: await fileFailure(listed, { ...ask, ...limit }) }
  const { value } = listed
  const lines: string[] = []
  const entries: unknown[] = []
  for (const entry of value.entries) {
    const { name } = entry
    if (!isEntryName(name)) {
      const what = `an entry of ${namedPath(ask.path, ask.directory)} came without a name that can be used`
      return { failure: { kind: 'fault', what, effect: 'none' } }
    }
    lines.push(`${JSON.stringify(name)}\t${entry.type}\t${entry.sizeBytes}\t${versionText(entry)}`)
    entries.push({ name, type: entry.type, size_bytes: entry.sizeBytes })
  }
  const next = value.next === undefined ? 'end' : JSON.stringify(value.next)
  return {
    text: confirmation(
      listed,
      () =>
        `${header} ${versionText(value.directory)}\nnext=${next}\n${lines.join('\n')}${skippedText(value.skipped)}`,
    ),
    data: { entries, next: value.next ?? null, skipped: value.skipped },
  }
}

function patternOf(args: Arguments): FileSearchPattern {
  const pattern = args.text('pattern')
  switch (args.text('match')) {
    case 'content':
      return { by: 'text', text: pattern }
    case 'regex':
      return { by: 'regex', regex: pattern }
    default:
      return { by: 'name', glob: nameGlob(pattern) }
  }
}

/** The place a search goes on from, as one text: the line, or 0 for none, before the path. */
const cursorOf = ({ path, line = 0 }: FileSearchPosition) => `${line}:${path}`
function positionOf(cursor: string): FileSearchPosition | null {
  const [, line = '', path = ''] = /^(\d+):(.+)$/su.exec(cursor) ?? []
  if (!path.split('/').every(isEntryName) || !Number.isSafeInteger(Number(line))) return null
  return { path, ...(Number(line) > 0 && { line: Number(line) }) }
}

function foundText(header: string, match: string, found: Found): string {
  const { hits, end } = found
  const rows = hits.map(({ path, line }) => {
    if (line === undefined) return JSON.stringify(path)
    const number = line.readOut ? '' : `${line.number}:`
    return `${JSON.stringify(path)}:${number} ${line.excerpt}`
  })
  const next = end.kind === 'more' ? JSON.stringify(cursorOf(end.after)) : 'end'
  const tail =
    end.kind === 'more'
      ? `\n[incomplete: stopped by ${end.stopped}; pass after=${next} with the same arguments to continue]`
      : ''
  return `${header} match=${match} ${versionText(found.root)}\nnext=${next}\n${rows.join('\n')}${skippedText(found.skipped)}${tail}`
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** One or two places by the names of their files, more of them by how many there are. */
function foundBrief({ hits, end }: Found, goesOn: boolean): string {
  const files = [...new Set(hits.map(({ path }) => path))]
  const names = files.map(nameOf).join('、')
  const rest = end.kind === 'more' ? '，没找完' : ''
  const again = goesOn ? '又找到 ' : ''
  if (hits.length === 0) return `${goesOn ? '没有别的了' : '没有找到'}${rest}`
  const named = `${again}${names}${rest}`
  return hits.length <= 2 && isToolBrief(named)
    ? named
    : `${again}${hits.length} 处，在 ${files.length} 个文件里${rest}`
}

/** A line of a text read out of a file has no number a reader could open it at. */
const hitData = ({ path, line }: FileSearchHit) => ({
  path,
  line: line === undefined || line.readOut ? null : line.number,
  text: line?.excerpt ?? null,
})

export async function findEntries(ask: FileAsk, args: Arguments, header: string): Promise<Answer> {
  const cursor = args.optionalText('after')
  const after = cursor === undefined ? undefined : positionOf(cursor)
  if (after === null) return { failure: invalid('after', args.text('after'), AFTER) }
  const limit = limitOf(args)
  const found = await ask.files.search({
    path: ask.path,
    pattern: patternOf(args),
    recursive: args.flag('recursive'),
    ignoreCase: args.flag('ignore_case'),
    excludeDirectories: args.strings('exclude'),
    ignoreFiles: args.flag('gitignore') ? ['.gitignore'] : [],
    ...(after !== undefined && { after }),
    ...limit,
  })
  if (found.kind !== 'done')
    return { failure: await searchFailure(found, { ...ask, ...limit }, args) }
  const { hits, skipped, end } = found.value
  return {
    text: confirmation(found, value => foundText(header, args.text('match'), value)),
    brief: foundBrief(found.value, after !== undefined),
    data: {
      hits: hits.map(hitData),
      next: end.kind === 'more' ? cursorOf(end.after) : null,
      skipped,
    },
  }
}

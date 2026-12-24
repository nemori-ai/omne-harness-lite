import {
  nameGlob,
  type FacilityResult,
  type FileSearchPattern,
  type FileSearchPosition,
  type FileSkips,
} from '@omne-harness/execution-environment-contract'
import type { FilesAuthorEnvironment } from './environment.ts'
import { facilityFailure } from './files-edits.ts'
import type { Answer } from './program-side.ts'
import type { Arguments } from './protocol.ts'
import { confirmation, identityText } from './text.ts'

type Files = FilesAuthorEnvironment['files']
type Found = Extract<Awaited<ReturnType<Files['search']>>, { kind: 'done' }>['value']

const refusedAnswer = (result: Exclude<FacilityResult<never>, { kind: 'done' }>): Answer => {
  const text = confirmation(result, () => '')
  return { text, failure: facilityFailure(result, text, true) }
}

const TOO_LARGE =
  'the expression is too large to run once its counted repeats ({n}, {n,m}) are written out: count less, or look for a part of it'

type NotSearched = Exclude<Awaited<ReturnType<Files['search']>>, { kind: 'done' }>

function refusedSearch(result: NotSearched): Answer {
  if (!('pattern' in result)) return refusedAnswer(result)
  const text = `${confirmation(result, () => '')}\n${TOO_LARGE}`
  return { text, failure: facilityFailure(result, text, true) }
}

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
  typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && !name.includes('/')

export async function listEntries(files: Files, args: Arguments, header: string): Promise<Answer> {
  const after = args.optionalText('after')
  const listed = await files.list({
    path: args.text('path'),
    ...(after !== undefined && { after }),
    ...limitOf(args),
  })
  if (listed.kind !== 'done') return refusedAnswer(listed)
  const { value } = listed
  const lines: string[] = []
  const entries: unknown[] = []
  for (const entry of value.entries) {
    const { name } = entry
    if (!isEntryName(name)) {
      const text = 'unavailable reason=entry-name-unavailable no entries returned'
      return { text, failure: { kind: 'unavailable', effect: 'none', message: text } }
    }
    lines.push(`${JSON.stringify(name)}\t${entry.type}\t${entry.sizeBytes}\t${identityText(entry)}`)
    entries.push({ name, type: entry.type, size_bytes: entry.sizeBytes })
  }
  const next = value.next === undefined ? 'end' : JSON.stringify(value.next)
  return {
    text: confirmation(
      listed,
      () =>
        `${header} ${identityText(value.directory)}\nnext=${next}\n${lines.join('\n')}${skippedText(value.skipped)}`,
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
function positionOf(cursor: string): FileSearchPosition {
  const [, line = '', path = ''] = /^(\d+):(.+)$/su.exec(cursor) ?? []
  return { path, ...(Number(line) > 0 && { line: Number(line) }) }
}

function foundText(header: string, match: string, found: Found): string {
  const { hits, end } = found
  const rows = hits.map(({ path, line }) =>
    line === undefined
      ? JSON.stringify(path)
      : `${JSON.stringify(path)}:${line.number}: ${line.excerpt}`,
  )
  const next = end.kind === 'more' ? JSON.stringify(cursorOf(end.after)) : 'end'
  const tail =
    end.kind === 'more'
      ? `\n[incomplete: stopped by ${end.stopped}; pass after=${next} with the same arguments to continue]`
      : ''
  return `${header} match=${match} ${identityText(found.root)}\nnext=${next}\n${rows.join('\n')}${skippedText(found.skipped)}${tail}`
}

export async function findEntries(files: Files, args: Arguments, header: string): Promise<Answer> {
  const after = args.optionalText('after')
  const found = await files.search({
    path: args.text('path'),
    pattern: patternOf(args),
    recursive: args.flag('recursive'),
    ignoreCase: args.flag('ignore_case'),
    excludeDirectories: args.strings('exclude'),
    ignoreFiles: args.flag('gitignore') ? ['.gitignore'] : [],
    ...(after !== undefined && { after: positionOf(after) }),
    ...limitOf(args),
  })
  if (found.kind !== 'done') return refusedSearch(found)
  const { hits, skipped, end } = found.value
  return {
    text: confirmation(found, value => foundText(header, args.text('match'), value)),
    data: {
      hits: hits.map(({ path, line }) => ({
        path,
        line: line?.number ?? null,
        text: line?.excerpt ?? null,
      })),
      next: end.kind === 'more' ? cursorOf(end.after) : null,
      skipped,
    },
  }
}

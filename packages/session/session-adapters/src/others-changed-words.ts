import { createHash } from 'node:crypto'
import type { BlockId } from '@omne-harness/content-block'
import type { LineChange } from '@omne-harness/line-changes'
import type { MessageId, SystemReminderMessage } from '@omne-harness/message'

export type NewsFile = Readonly<{
  path: string
  how: 'changed' | 'moved' | 'removed' | 'returned'
  from: string | null
  version: string | null
  lines: readonly LineChange[] | null
}>

export type NewsAuthor =
  | Readonly<{ kind: 'named'; reference: string; name: string; isLandedLine?: true }>
  | Readonly<{ kind: 'another-participant' }>
  | Readonly<{ kind: 'unknown' }>

export type NewsChange = Readonly<{
  id: string
  by: NewsAuthor
  files: readonly NewsFile[]
  besides: Readonly<{ count: number; first: readonly string[] }>
}>

/** `name`: the workspace, where the session has several attached. */
export type NewsHere = Readonly<{ name: string | null; changes: readonly NewsChange[] }>

/** So many lines of each file are shown; of the others only where they are. */
const LINES_OF_A_FILE = 40
const FILES_TOLD = 40
const FILES_NAMED = 100

const HEAD =
  'Files you read or changed in this session were changed by others since. Each change is told once. What they wrote is meant to stay: work from the files as they are now, and do not put back what was there before unless you are asked to.'

function whoOf(by: NewsAuthor): string {
  switch (by.kind) {
    case 'named':
      if (by.reference === 'person') return 'the person you work for'
      return by.reference.startsWith('session:')
        ? `an agent in another session (${by.reference.slice('session:'.length)})`
        : 'another agent'
    case 'another-participant':
      return 'someone else who uses this workspace'
    case 'unknown':
      return 'a program, which may be a command you ran yourself'
  }
}

function placeOf({ after: { start, count } }: LineChange): string {
  if (count === 0) return start === 0 ? 'above line 1' : `after line ${start}`
  return count === 1 ? `line ${start + 1}` : `lines ${start + 1}-${start + count}`
}

function diffOf({ text }: LineChange): readonly string[] {
  if (text === null) return []
  const { removed, added } = text
  return [...removed.map(line => `  - ${line}`), ...added.map(line => `  + ${line}`)]
}

type Room = Map<string, number>

function linesOf(where: string, lines: readonly LineChange[], who: string, room: Room) {
  const said: string[] = []
  for (const line of lines) {
    const diff = diffOf(line)
    const left = room.get(where) ?? LINES_OF_A_FILE
    const isShown = diff.length > 0 && diff.length <= left
    if (isShown) room.set(where, left - diff.length)
    const gone = line.after.count === 0 ? ', lines taken out' : ''
    said.push(`${placeOf(line)}${gone}${isShown ? ':' : ''}`, ...(isShown ? diff : []))
  }
  return [`- ${where}, changed by ${who}: ${said[0] ?? 'nothing is left of it'}`, ...said.slice(1)]
}

function fileWords(place: string, file: NewsFile, who: string, room: Room): readonly string[] {
  const where = `${place}${file.path}`
  switch (file.how) {
    case 'removed':
      return [`- ${where}, removed by ${who}.`]
    case 'moved':
      return [`- ${place}${file.from ?? ''}, moved to ${where} by ${who}.`]
    case 'returned':
      return [`- ${where}, which was gone, was put there again by ${who}: read it again.`]
    case 'changed':
      return file.lines === null || file.lines.length === 0
        ? [`- ${where}, changed by ${who}. Which lines cannot be told: read it again.`]
        : linesOf(where, file.lines, who, room)
  }
}

const besidesWords = ({ count, first }: NewsChange['besides']): readonly string[] =>
  count === 0
    ? []
    : [
        `  The same change touched ${count} more file${count === 1 ? '' : 's'} you have not read here, such as ${first.join(', ')}.`,
      ]

export function newsText(news: readonly NewsHere[]): string {
  const room: Room = new Map()
  const told = news.flatMap(({ name, changes }) => {
    const place = name === null ? '' : `${name}: `
    return changes.flatMap(change =>
      change.files.map((file, at) => ({
        name: `${place}${file.path}`,
        words: () => [
          ...fileWords(place, file, whoOf(change.by), room),
          ...(at === change.files.length - 1 ? besidesWords(change.besides) : []),
        ],
      })),
    )
  })
  const left = [...new Set(told.slice(FILES_TOLD).map(file => file.name))]
  return [
    HEAD,
    ...told.slice(0, FILES_TOLD).flatMap(file => file.words()),
    ...(left.length === 0
      ? []
      : [
          `- Changed too, ${left.length} more: ${left.slice(0, FILES_NAMED).join(', ')}${left.length > FILES_NAMED ? ', and others' : ''}.`,
        ]),
  ].join('\n')
}

const FILE_LINE =
  /^- (?<path>.+?), (?:changed by |removed by |moved to (?<to>.+) by |which was gone, was put there again by )/u
const MORE_LINE = /^- Changed too, \d+ more: (?<names>.+)\.$/u
const BESIDES_LINE =
  /^ {2}The same change touched \d+ more files? you have not read here, such as (?<names>.+)\.$/u

/** The files such a reminder names, for whoever reads it later in the history; null: it is another one. */
export function filesInNews(text: string): readonly string[] | null {
  const [head, ...lines] = text.split('\n')
  if (head !== HEAD) return null
  const named = lines.flatMap(line => {
    const file = FILE_LINE.exec(line)?.groups
    if (file !== undefined) return [file['path'], file['to']]
    const more = (MORE_LINE.exec(line) ?? BESIDES_LINE.exec(line))?.groups
    return (more?.['names'] ?? '').replace(/, and others$/u, '').split(', ')
  })
  return [...new Set(named.filter(path => path !== undefined && path !== ''))] as string[]
}

export function newsReminder(record: string, news: readonly NewsHere[]): SystemReminderMessage {
  const id = createHash('sha256').update(`others-changed/${record}`).digest('base64url')
  return {
    id: `msg_${id}` as MessageId,
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: `blk_${id}` as BlockId,
        visibility: { toHuman: true, toModel: true },
        text: newsText(news),
      },
    ],
  }
}

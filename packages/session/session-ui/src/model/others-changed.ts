import type { HistoryEntry } from './content.ts'
import { isRecord, listOf, textOf, type Plain } from './plain.ts'

type Who = 'person' | 'agent' | 'participant' | 'unknown'
type Span = Readonly<{ start: number; count: number }>

/** One file the agent was told somebody else changed; `name` is its workspace where several are attached. */
export type ToldFile = Readonly<{
  workspace: string
  instance: string
  name: string | null
  path: string
  from: string | null
  how: 'changed' | 'moved' | 'removed' | 'returned'
  /** The digest of all that was in it after this change; null when that was not told. */
  version: string | null
  lines: readonly Span[] | null
  who: Who
}>
/** What a line of work brought in is taken out again, or brought in again; `isAsked`: what came later hangs together
 * with it, and it is still to be done. `name` is empty where it is of another participant; `files`: the first of them. */
export type ToldLanding = Readonly<{
  name: string
  toward: 'out' | 'in'
  isAsked: boolean
  count: number
  who: Who
  files: readonly ToldFile[]
}>
/** Told of a landing, it says nothing of how each file was changed. */
export type ToldChange = Readonly<{
  id: string
  files: readonly ToldFile[]
  landing: ToldLanding | null
}>

const WHO: ReadonlySet<string> = new Set<Who>(['person', 'agent', 'participant', 'unknown'])
const HOW: ReadonlySet<string> = new Set<ToldFile['how']>([
  'changed',
  'moved',
  'removed',
  'returned',
])

const spanOf = (value: Plain): readonly Span[] => {
  if (!isRecord(value)) return []
  const { start, count } = value
  return typeof start === 'number' && typeof count === 'number' ? [{ start, count }] : []
}

function fileOf(
  value: Plain,
  of: Pick<ToldFile, 'workspace' | 'instance' | 'name' | 'who'>,
): readonly ToldFile[] {
  if (!isRecord(value)) return []
  const [path, how] = [textOf(value['path']), textOf(value['how'])]
  if (path === undefined || how === undefined || !HOW.has(how)) return []
  const { lines = null } = value
  return [
    {
      ...of,
      path,
      how: how as ToldFile['how'],
      from: textOf(value['from']) ?? null,
      version: textOf(value['version']) ?? null,
      lines: lines === null ? null : listOf(lines).flatMap(spanOf),
    },
  ]
}

function landingOf(value: Plain, files: readonly ToldFile[], who: Who): ToldLanding | null {
  if (!isRecord(value)) return null
  const { toward, count } = value
  if ((toward !== 'out' && toward !== 'in') || typeof count !== 'number') return null
  const name = textOf(value['name']) ?? ''
  return { name, toward, isAsked: value['is'] === 'asked', count, who, files }
}

function changeOf(value: Plain): readonly ToldChange[] {
  if (!isRecord(value)) return []
  const { by } = value
  const [id, workspace, instance] = ['id', 'workspace', 'instance'].map(key => textOf(value[key]))
  const kind = isRecord(by) ? textOf(by['kind']) : undefined
  if (id === undefined || workspace === undefined || instance === undefined) return []
  const who = kind !== undefined && WHO.has(kind) ? (kind as Who) : 'unknown'
  const of = { workspace, instance, name: textOf(value['name']) ?? null, who }
  const files = listOf(value['files'] ?? null).flatMap(file => fileOf(file, of))
  const { landing } = value
  return landing === undefined
    ? [{ id, files, landing: null }]
    : [{ id, files: [], landing: landingOf(landing, files, who) }]
}

/** What the reminder of an input tells the agent others changed; null for every other input. */
export function toldBy(
  entry: HistoryEntry,
): Readonly<{ input: string; changes: readonly ToldChange[] }> | null {
  if (entry.kind !== 'intake.routed' || !isRecord(entry.payload)) return null
  const input = textOf(entry.payload['input'])
  const told = entry.payload['othersChanged']
  return input === undefined || told === undefined
    ? null
    : { input, changes: listOf(told).flatMap(changeOf) }
}

/** The input a delivered message is of. */
export const inputOf = ({ payload }: HistoryEntry): string | undefined =>
  isRecord(payload) ? textOf(payload['input']) : undefined

const said = ({ start, count }: Span): string =>
  count === 1 ? String(start + 1) : `${String(start + 1)}–${String(start + count)}`

function linesSaid(lines: ToldFile['lines']): string {
  if (lines === null || lines.length === 0) return ''
  const there = lines.filter(({ count }) => count > 0)
  if (there.length > 0) return ` 第 ${there.map(said).join('、')} 行`
  const [{ start } = { start: 0 }] = lines
  return start === 0 ? '，删了开头几行' : `，删了第 ${String(start)} 行后面的几行`
}

export const placeSaid = ({ name }: ToldFile, path: string): string =>
  name === null ? path : `${name} · ${path}`

const ACTOR: Readonly<Record<Exclude<Who, 'unknown'>, string>> = {
  person: '你',
  agent: '另一个会话',
  participant: '另一位参与者',
}

/** The words before and after the name of the file, which can be opened. */
export function wordsOf(file: ToldFile): Readonly<{ before: string; after: string }> {
  const { who, how, from, lines } = file
  const actor = who === 'unknown' ? null : ACTOR[who]
  switch (how) {
    case 'removed':
      return actor === null
        ? { before: '', after: ' 不在了' }
        : { before: `${actor}删了 `, after: '' }
    case 'returned':
      return actor === null
        ? { before: '', after: ' 又放回来了' }
        : { before: `${actor}把 `, after: ' 又放回来了' }
    case 'moved': {
      const was = placeSaid(file, from ?? '')
      return actor === null
        ? { before: `${was} 移到了 `, after: '' }
        : { before: `${actor}把 ${was} 移到了 `, after: '' }
    }
    case 'changed':
      return actor === null
        ? { before: '', after: ' 变了' }
        : { before: `${actor}改了 `, after: linesSaid(lines) }
  }
}

const landingName = ({ name }: ToldLanding): string =>
  name === '' ? '另一位参与者合进来的那一份' : `「${name}」`

export function landingWords(landing: ToldLanding): string {
  const { who, toward, isAsked, count } = landing
  const actor = who === 'unknown' ? '有人' : ACTOR[who]
  const what = landingName(landing)
  if (isAsked) {
    const asked = toward === 'out' ? `退回${what}` : `把${what}要回来`
    return `${actor}要${asked}，它和后来的改动连着，正在理顺`
  }
  const done = toward === 'out' ? `${actor}退回了${what}` : `${actor}把${what}要回来了`
  return `${done}，${String(count)} 个文件变了`
}

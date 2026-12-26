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
  how: 'changed' | 'moved' | 'removed'
  lines: readonly Span[] | null
  who: Who
}>
export type ToldChange = Readonly<{ id: string; files: readonly ToldFile[] }>

const WHO: ReadonlySet<string> = new Set<Who>(['person', 'agent', 'participant', 'unknown'])
const HOW: ReadonlySet<string> = new Set<ToldFile['how']>(['changed', 'moved', 'removed'])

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
      lines: lines === null ? null : listOf(lines).flatMap(spanOf),
    },
  ]
}

function changeOf(value: Plain): readonly ToldChange[] {
  if (!isRecord(value)) return []
  const { by } = value
  const [id, workspace, instance] = ['id', 'workspace', 'instance'].map(key => textOf(value[key]))
  const kind = isRecord(by) ? textOf(by['kind']) : undefined
  if (id === undefined || workspace === undefined || instance === undefined) return []
  const who = kind !== undefined && WHO.has(kind) ? (kind as Who) : 'unknown'
  const of = { workspace, instance, name: textOf(value['name']) ?? null, who }
  return [{ id, files: listOf(value['files'] ?? null).flatMap(file => fileOf(file, of)) }]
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

/** The changes the agent has taken in, as far as the log read holds them. */
export function heardIn(entries: readonly HistoryEntry[]): readonly ToldChange[] {
  const told = new Map<string, readonly ToldChange[]>()
  const heard = new Map<string, ToldChange>()
  for (const entry of entries) {
    const found = toldBy(entry)
    if (found !== null) told.set(found.input, found.changes)
    if (entry.kind !== 'message.delivered') continue
    for (const change of told.get(inputOf(entry) ?? '') ?? []) heard.set(change.id, change)
  }
  return [...heard.values()]
}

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

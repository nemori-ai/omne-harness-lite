import { OPENED, type SessionCalls } from '@omne-harness/goal-session'
import type { ModesAsked } from './host.ts'

type ByDefault = (asked: ModesAsked) => Promise<boolean | undefined>
type Drives = Parameters<SessionCalls['drives']>[0]
type Opened = NonNullable<
  Extract<Awaited<ReturnType<SessionCalls['opened']>>, { value: unknown }>['value']
>
export type RoundEntry = Readonly<{ id: string; kind: string; payload: unknown }>

const UNAVAILABLE = { kind: 'unavailable' } as const
const RUN_STARTED = 'run.started'
const PERSON = 'message.user'
/** Where a round begins, and where a segment of the work does. */
export const BEGINNINGS = [RUN_STARTED, OPENED]
const MESSAGES = [PERSON, 'message.system_reminder']
const MARKS = [...BEGINNINGS, 'session.created']
export const ROUND_KINDS = [...MARKS, ...MESSAGES]

/** Whether a session drives itself, in the order its conditions read it: the last change of the mode,
 * what its creation named, the default of its definition. */
export async function drivesItself(
  { work, tenant, session }: Drives,
  byDefault: ByDefault,
): ReturnType<SessionCalls['drives']> {
  const changed = (work.changes ?? []).findLast(change => change.kind === 'collaboration-mode')
  if (changed?.kind === 'collaboration-mode')
    return { kind: 'read', value: changed.value === 'auto-drive' }
  const { modes } = work.creation
  if (modes.kind === 'explicit')
    return { kind: 'read', value: modes.value.collaboration === 'auto-drive' }
  const { definition } = work
  const drives = await byDefault({ tenant, session, definition, source: modes.source })
  return drives === undefined ? UNAVAILABLE : { kind: 'read', value: drives }
}

type Block = Readonly<{ kind?: unknown; text?: unknown; visibility?: { toModel?: unknown } }>
function wordsOf(payload: unknown): string {
  const message = (payload as { message?: { blocks?: readonly Block[] } } | null)?.message
  return (message?.blocks ?? [])
    .filter(block => block.kind === 'text' && block.visibility?.toModel !== false)
    .flatMap(block => (typeof block.text === 'string' ? [block.text] : []))
    .join('\n')
}

type Said = Block & Readonly<{ origin?: unknown; visibility?: { toHuman?: unknown } }>
function ownWordsOf(payload: unknown): string {
  const message = (payload as { message?: { blocks?: readonly Said[] } } | null)?.message
  return (message?.blocks ?? [])
    .filter(block => block.kind === 'text' && block.origin === undefined)
    .filter(block => block.visibility?.toHuman !== false)
    .flatMap(block => (typeof block.text === 'string' ? [block.text] : []))
    .join('\n')
    .trim()
}

/** Where the latest system reminder that begins with this line stands among these entries, newest first. */
export const reminderIn =
  (line: string) =>
  (entries: readonly RoundEntry[]): string | 'more' => {
    const begins = (text: string) => text === line || text.startsWith(`${line}\n`)
    const found = entries.find(
      entry => entry.kind === 'message.system_reminder' && begins(wordsOf(entry.payload)),
    )
    return found?.id ?? 'more'
  }

export function askedIn(
  entries: readonly RoundEntry[],
): Readonly<{ at: string; text: string }> | 'more' {
  for (const entry of entries) {
    const text = entry.kind === PERSON ? ownWordsOf(entry.payload) : ''
    if (text !== '') return { at: entry.id, text }
  }
  return 'more'
}

type Started = Readonly<{ run?: unknown; initial?: unknown }>
type Goes = Readonly<{ after?: unknown; goesOn?: Readonly<{ input?: unknown }> | null }>

/** The run this one went on with: the segment that opened right before it opened with an input it began with. */
function wentOnWith(start: RoundEntry, mark: RoundEntry): unknown {
  const { after, goesOn } = (mark.kind === OPENED ? mark.payload : {}) as Goes
  const { initial } = start.payload as Started
  return Array.isArray(initial) && initial.includes(goesOn?.input) ? after : undefined
}

/** The input a round is about, among these entries, newest first. A round that goes on with one that handed off is about the input of that one, however often that was. */
export const openedIn =
  (run: string) =>
  (entries: readonly RoundEntry[]): Opened | 'more' => {
    let named: unknown = run
    let older = entries
    for (;;) {
      const began = older.findIndex(
        ({ kind, payload }) => kind === RUN_STARTED && (payload as Started).run === named,
      )
      const start = older[began]
      if (start === undefined) return 'more'
      older = older.slice(began + 1)
      const input = older.find(({ kind }) => MESSAGES.includes(kind))
      const mark = older.find(({ kind }) => MARKS.includes(kind))
      if (input === undefined || (input.kind !== PERSON && mark === undefined)) return 'more'
      named = mark === undefined ? undefined : wentOnWith(start, mark)
      if (named === undefined) return { since: input.id, text: wordsOf(input.payload) }
    }
  }

/** Whether the latest round is the first one of a segment that follows another, by what began last, newest first. */
export function beginsIn(entries: readonly RoundEntry[]): boolean | 'more' {
  const [latest, before] = entries
  if (latest?.kind === OPENED) return false
  return before === undefined ? 'more' : before.kind === OPENED
}

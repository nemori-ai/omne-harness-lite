import type { SessionCalls } from '@omne-harness/goal-session'
import { OPENED } from '@omne-harness/session-reading'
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
export const BEGINNINGS = [RUN_STARTED, OPENED]
const MESSAGES = [PERSON, 'message.system_reminder']
const isMessage = ({ kind }: RoundEntry): boolean => MESSAGES.includes(kind)
export const ROUND_KINDS = [RUN_STARTED, ...MESSAGES]
export const ENDS = ['run.terminal']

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

/** The input this run was opened with, among these entries, newest first. */
export const openedIn =
  (run: string) =>
  (entries: readonly RoundEntry[]): Opened | 'more' => {
    const began = entries.findIndex(
      ({ kind, payload }) =>
        kind === RUN_STARTED && (payload as Readonly<{ run?: unknown }>).run === run,
    )
    const input = began === -1 ? undefined : entries.slice(began).find(isMessage)
    return input === undefined ? 'more' : { since: input.id, text: wordsOf(input.payload) }
  }

type Ended = Readonly<{
  terminal?: Readonly<{ run?: unknown }>
  end?: Readonly<{ failure?: Readonly<{ kind?: unknown }> | null }> | null
}>
/** The kind of failure this round ended with, among these entries, newest first. Empty when its end names none. */
export const failureIn =
  (run: string) =>
  (entries: readonly RoundEntry[]): string | 'more' => {
    const found = entries.find(({ payload }) => (payload as Ended).terminal?.run === run)
    if (found === undefined) return 'more'
    const kind = (found.payload as Ended).end?.failure?.kind
    return typeof kind === 'string' ? kind : ''
  }

/** Whether the latest round is the first one of a segment that follows another, by what began last, newest first. */
export function beginsIn(entries: readonly RoundEntry[]): boolean | 'more' {
  const [latest, before] = entries
  if (latest?.kind === OPENED) return false
  return before === undefined ? 'more' : before.kind === OPENED
}

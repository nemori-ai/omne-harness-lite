import { writeJsonText } from '@omne-harness/json-text'
import { quotedName, type HistoryEntry, type SessionHistory } from '@omne-harness/session-contract'
import {
  mentionSourceName,
  type MentionGiven,
  type MentionSource,
} from '@omne-harness/session-cordis-contract/cordis'

export const PASSAGES_MENTION_SOURCE = mentionSourceName('session.passages')
const PAGE_BYTES = 1024 * 1024
const SAID_BY = { 'message.user': '人', 'message.assistant': 'agent' } as const
type Speaking = keyof typeof SAID_BY
const KINDS = Object.keys(SAID_BY) as Speaking[]
const UNREAD = 'the conversation cannot be read now'

type History<P> = Pick<SessionHistory<P>, 'begin' | 'next'>
type Block = Readonly<{
  id: string
  kind: string
  text?: string
  visibility: Readonly<{ toHuman: boolean }>
}>
type Message = Readonly<{ id: string; blocks: readonly Block[] }>
type Passage = Readonly<{ kind: Speaking; lines: number }>
type Named = readonly [message: string, block: string]

/** A block of a message: `["<message>","<block>"]`. */
function namedBy(identity: string): Named | null {
  try {
    const parts: unknown = JSON.parse(identity)
    if (!Array.isArray(parts) || parts.length !== 2) return null
    const [message, block] = parts as unknown[]
    return typeof message === 'string' && typeof block === 'string' ? [message, block] : null
  } catch {
    return null
  }
}

type Stretch =
  | Readonly<{ direction: 'backward' }>
  | Readonly<{ direction: 'forward'; inherited: true }>
/** What the session was started with from another comes apart from its own, and last. */
const STRETCHES: readonly Stretch[] = [
  { direction: 'backward' },
  { direction: 'forward', inherited: true },
]

function passageIn(
  { kind, payload }: HistoryEntry,
  [message, block]: Named,
): Passage | null | undefined {
  const { message: said } = JSON.parse(writeJsonText(payload)) as { message: Message }
  if (said.id !== message) return undefined
  const found = said.blocks.find(each => each.id === block)
  return found?.text === undefined || !found.visibility.toHuman
    ? null
    : { kind: kind as Speaking, lines: found.text.split('\n').length }
}

/** Undefined: it is not in this stretch. */
async function readIn<P>(
  history: History<P>,
  { principal, tenant, session, signal }: MentionGiven<P>,
  named: Named,
  stretch: Stretch,
): Promise<Passage | null | undefined | 'untold'> {
  const access = { principal, tenant, session }
  const asked = { ...access, kinds: KINDS, from: null, pageBytes: PAGE_BYTES, ...stretch }
  let page = await history.begin(asked)
  while (!signal.aborted && 'ok' in page) {
    const { entries, exhausted, next } = page.ok
    for (const entry of entries) {
      const found = passageIn(entry, named)
      if (found !== undefined) return found
    }
    if (exhausted || next === null) return undefined
    page = await history.next({ ...access, cursor: next })
  }
  return 'untold'
}

/** What was said in this session, to point at. It is never found by typing: only pointed at where it stands. */
export function createPassagesSource<P>(history: () => History<P> | undefined): MentionSource<P> {
  /** Null: it was not said here, or a person does not see it. */
  async function read(
    given: MentionGiven<P>,
    identity: string,
  ): Promise<Passage | null | 'untold'> {
    const [named, reads] = [namedBy(identity), history()]
    if (reads === undefined) return 'untold'
    if (named === null) return null
    for (const stretch of STRETCHES) {
      const found = await readIn(reads, given, named, stretch)
      if (found !== undefined) return found
    }
    return null
  }

  return {
    title: '对话里的一段',
    icon: 'conversation',
    async check(given, { identity }) {
      const passage = await read(given, identity)
      if (passage === 'untold') return { kind: 'unavailable', diagnostic: UNREAD }
      return passage === null
        ? { kind: 'gone' }
        : { kind: 'here', version: null, isChanged: false, lines: passage.lines }
    },
    async write(given, { identity, lines }) {
      const passage = await read(given, identity)
      const named = namedBy(identity)
      if (passage === 'untold' || passage === null || named === null) throw new Error(UNREAD)
      const where =
        lines === undefined ? '' : `，第 ${String(lines.from)} 到 ${String(lines.to)} 行`
      return `这次对话里${SAID_BY[passage.kind]}说过的一段，消息 ${quotedName(named[0])}${where}。`
    },
  }
}

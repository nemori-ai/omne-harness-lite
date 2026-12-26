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

type Said = Readonly<{ id: string; passages: ReadonlyMap<string, Passage | null> }>

function saidIn({ kind, payload }: HistoryEntry): Said {
  const { message } = JSON.parse(writeJsonText(payload)) as { message: Message }
  const passages = message.blocks.map(({ id, text, visibility }) => {
    const isSeen = text !== undefined && visibility.toHuman
    const passage = isSeen ? { kind: kind as Speaking, lines: text.split('\n').length } : null
    return [id, passage] as const
  })
  return { id: message.id, passages: new Map(passages) }
}

/** What was said, the newest first, a page at a time, and at the end whether that was all. */
async function* pagesOf<P>(
  history: History<P>,
  { principal, tenant, session, signal }: MentionGiven<P>,
): AsyncGenerator<readonly Said[], 'all' | 'untold'> {
  const access = { principal, tenant, session }
  for (const stretch of STRETCHES) {
    const asked = { ...access, kinds: KINDS, from: null, pageBytes: PAGE_BYTES, ...stretch }
    let page = await history.begin(asked)
    for (;;) {
      if (signal.aborted || !('ok' in page)) return 'untold'
      const { entries, exhausted, next } = page.ok
      yield entries.map(saidIn)
      if (exhausted || next === null) break
      page = await history.next({ ...access, cursor: next })
    }
  }
  return 'all'
}

type Look = (named: Named) => Promise<Passage | null | 'untold'>

/** Goes back over the conversation as far as it is asked, once for all that is looked for. */
function lookingBack<P>(history: History<P>, given: MentionGiven<P>): Look {
  const seen = new Map<string, Said['passages']>()
  const pages = pagesOf(history, given)
  let end: 'all' | 'untold' | undefined
  let turn: Promise<unknown> = Promise.resolve()

  async function look([message, block]: Named): Promise<Passage | null | 'untold'> {
    for (;;) {
      const passages = seen.get(message)
      if (passages !== undefined) return passages.get(block) ?? null
      if (end !== undefined) return end === 'all' ? null : end
      const page = await pages.next()
      if (page.done === true) end = page.value
      else for (const { id, passages: of } of page.value) if (!seen.has(id)) seen.set(id, of)
    }
  }
  return named => {
    const found = turn.then(() => look(named))
    turn = found.catch(() => undefined)
    return found
  }
}

/** What was said in this session, to point at. It is never found by typing: only pointed at where it stands. */
export function createPassagesSource<P>(history: () => History<P> | undefined): MentionSource<P> {
  const ofMessage = new WeakMap<MentionGiven<P>, Look>()

  /** Null: it was not said here, or a person does not see it. */
  async function read(given: MentionGiven<P>, identity: string): ReturnType<Look> {
    const [named, reads] = [namedBy(identity), history()]
    if (reads === undefined) return 'untold'
    if (named === null) return null
    const look = ofMessage.get(given) ?? lookingBack(reads, given)
    ofMessage.set(given, look)
    return look(named)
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

import type { Context } from '@deepseek-ai/cordis'
import { replyMessageId } from '@omne-harness/agent'
import type { AgentExecutionId, StepId } from '@omne-harness/agent-contract'
import { writeJsonText } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import type { StepNote } from '@omne-harness/session-adapters/cordis'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { stepNotesHolder } from '../session-conditions/step-notes.ts'
import type { StepSeen } from './agent-looks.ts'
import type { Reading } from './reading.ts'

const KIND = 'message.assistant'
const PAGE_BYTES = 512 * 1024
const PAGES_MOST = 8
const SAID_LENGTH = 160
const CALLS_TOLD = 6
/** The latest step has no later one that would end it. */
const LATEST_CALLS = 20

/** The arguments as a history keeps them: each value with its kind beside it. */
type Kept = Readonly<{ entries?: readonly Readonly<{ key: string; value: { value?: unknown } }>[] }>
type Call = Readonly<{ name?: string; arguments?: Kept }>
type Block = Readonly<{ kind: string; text?: string }> & Call
type Written = Readonly<{ message?: Readonly<{ id?: string; blocks?: readonly Block[] }> }>

function callText({ name = 'a tool', arguments: given }: Call): string {
  const [command, intent] = ['command', 'intent'].map(
    name => given?.entries?.find(({ key }) => key === name)?.value.value,
  )
  const what = typeof command === 'string' ? `${name} ${command}` : name
  return typeof intent === 'string' ? `${what} (${intent})` : what
}

/** What the agent wrote in a step, and the tools it called: enough to know the step by. */
export function didText(blocks: readonly Block[]): string {
  const said = blocks
    .flatMap(({ kind, text }) => (kind === 'text' && text !== undefined ? [text.trim()] : []))
    .join(' ')
    .replaceAll(/\s+/gu, ' ')
  const calls = blocks.filter(({ kind }) => kind === 'tool_call').map(callText)
  const more = calls.length > CALLS_TOLD ? [`and ${String(calls.length - CALLS_TOLD)} more`] : []
  const first = said === '' ? [] : [said.slice(0, SAID_LENGTH)]
  return [...first, ...calls.slice(0, CALLS_TOLD), ...more].join('; ')
}

type Asked = Readonly<{ tenant: TenantId; session: string; execution: AgentExecutionId }>

/** The steps of one round, each with how the copies were before it, as its entry has it. */
export function stepsSeenBy(
  ctx: Context,
  reading: Pick<Reading, 'asSession'>,
  warn: (line: string) => void,
) {
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })

  async function writtenIn(
    tenant: TenantId,
    session: SessionId,
    wanted: ReadonlySet<string>,
  ): Promise<ReadonlyMap<string, string>> {
    const did = new Map<string, string>()
    const principal = await reading.asSession(tenant, session)
    const history = (reader.get(sessionKey, false) as SessionService | undefined)?.history
    if (principal === null || history === undefined) return did
    const at = { principal, tenant, session }
    let page = await history.begin({
      ...at,
      kinds: [KIND],
      from: null,
      direction: 'backward',
      pageBytes: PAGE_BYTES,
    })
    for (let pages = 1; 'ok' in page; pages += 1) {
      for (const { payload } of page.ok.entries) {
        const { message } = JSON.parse(writeJsonText(payload)) as Written
        if (message?.id !== undefined && wanted.has(message.id))
          did.set(message.id, didText(message.blocks ?? []))
      }
      const { next } = page.ok
      if (next === null || pages === PAGES_MOST) break
      page = await history.next({ ...at, cursor: next })
    }
    return did
  }

  async function seenIn(at: Asked): Promise<readonly StepSeen[] | 'unavailable'> {
    const { tenant, execution } = at
    const session = at.session as SessionId
    const readNotes = stepNotesHolder(ctx).read
    if (readNotes === null) return 'unavailable'
    const read = await readNotes({ tenant, session, execution })
    if (read.kind === 'unavailable') return 'unavailable'
    const repliesIn = ({ calls: { from, until } }: StepNote): readonly string[] =>
      Array.from({ length: (until ?? from + LATEST_CALLS) - from }, (_, index) =>
        String(replyMessageId(execution, `step-${String(from + index)}` as StepId)),
      )
    const wanted = new Set(read.notes.flatMap(repliesIn))
    const did = await writtenIn(tenant, session, wanted).catch(() => new Map<string, string>())
    return read.notes.map(note => ({
      step: note.step,
      did: repliesIn(note)
        .flatMap(reply => did.get(reply) ?? [])
        .join('; '),
      copies: (note.before as Readonly<{ copies?: StepSeen['copies'] }>).copies ?? [],
    }))
  }

  return (at: Asked) =>
    seenIn(at).catch((error: unknown) => {
      warn(`the steps of ${at.session} cannot be read: ${String(error)}`)
      return 'unavailable' as const
    })
}

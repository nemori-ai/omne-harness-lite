import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { REASONS } from './words.ts'

type Client = ClientOf<WorkspaceProtocol>
export type CommitName = 'register' | 'grant-participation' | 'remove'
type QueryName = `query-${CommitName}`
type Body<N extends CommitName> = Parameters<Client[N]>[0]

/** A commit whose end is not known yet, kept so it can be asked again with the same body. */
export type Pending = { [N in CommitName]: Readonly<{ name: N; body: Body<N> }> }[CommitName]

/** The tone of what a person is told: a known end that did not happen is a failure, an end not known is neutral. */
export type ToldTone = 'neutral' | 'danger' | 'caution' | 'unknown'

/** What a person is told after a commit, null when it did what was asked: the list read again says so. `changed`
 * asks the page to read the list again. */
export type Told = Readonly<{
  text: string | null
  tone: ToldTone
  changed: boolean
  pending: Pending | null
}>

const VERBS: Readonly<Record<CommitName, string>> = {
  register: '登记',
  'grant-participation': '授予',
  remove: '移除',
}
const SAME: Readonly<Record<CommitName, string>> = {
  register: '这个目录已经登记过了',
  'grant-participation': '对方已经是参与者了',
  remove: '对方本来就不在这个工作区里',
}

type Answer = Readonly<{ outcome: string; body?: unknown }>

const said = (text: string | null, tone: ToldTone, changed = false): Told => ({
  text,
  tone,
  changed,
  pending: null,
})

function refusal(verb: string, reason: string): Told {
  const known = REASONS[reason]
  return said(known === undefined ? `没有${verb}成。` : `没有${verb}：${known}`, 'danger')
}

function toldOf(name: CommitName, answer: Answer): Told {
  const verb = VERBS[name]
  switch (answer.outcome) {
    case 'succeeded':
      return said(null, 'neutral', true)
    case 'no-change':
      return said(SAME[name], 'neutral', true)
    case 'invalid':
      return refusal(verb, (answer.body as { reason: string }).reason)
    case 'conflict':
      return said(`没有${verb}：刚好有别的改动，刷新之后再试`, 'danger')
    case 'denied':
      return said(`没有${verb}：没有权限`, 'danger')
    case 'basis-unavailable':
      return said(`没有${verb}：服务暂时不可用，稍后再试`, 'caution')
    default:
      return said(`没有${verb}成。`, 'danger')
  }
}

async function call(run: () => Promise<Answer>): Promise<Answer> {
  try {
    return await run()
  } catch {
    return { outcome: 'unknown' }
  }
}

// The same body names the same operation, so asking again cannot do the commit a second time.
export async function recheck(client: Client, pending: Pending): Promise<Told> {
  const query = client[`query-${pending.name}` as QueryName] as (body: unknown) => Promise<Answer>
  const answer = await call(() => query(pending.body))
  const verb = VERBS[pending.name]
  switch (answer.outcome) {
    case 'succeeded':
      return said(null, 'neutral', true)
    case 'not-committed':
      return said(`没有${verb}成。`, 'danger')
    default:
      return { text: `不知道${verb}成没有`, tone: 'unknown', changed: false, pending }
  }
}

/** Sends a commit; an end it does not learn is asked again once with the same body. */
export async function commit(client: Client, pending: Pending): Promise<Told> {
  const send = client[pending.name] as (body: unknown) => Promise<Answer>
  const answer = await call(() => send(pending.body))
  return answer.outcome === 'unknown' ? recheck(client, pending) : toldOf(pending.name, answer)
}

import { formatBytes } from '@omne-harness/ui-kit'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { REASONS } from './words.ts'

type Client = ClientOf<WorkspaceProtocol>
type LandingCommit = 'undo-landing' | 'redo-landing' | 'sort-out-landing'
type CopyCommit = 'discard-copy' | 'bring-back-copy' | 'continue-copy'
export type CommitName =
  | 'register'
  | 'grant-participation'
  | 'remove'
  | 'set-rules-reach'
  | LandingCommit
  | CopyCommit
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
  'set-rules-reach': '改',
  'undo-landing': '退回',
  'redo-landing': '再要回来',
  'sort-out-landing': '交给会话处理',
  'discard-copy': '丢弃',
  'bring-back-copy': '找回',
  'continue-copy': '交给这个会话接着做',
}
const SAME: Readonly<Partial<Record<CommitName, string>>> = {
  register: '这个目录已经登记过了',
  'grant-participation': '对方已经是参与者了',
  remove: '对方本来就不在这个工作区里',
}

const COPY_REASONS: Readonly<Partial<Record<string, string>>> = {
  'kept-no-more': '过了能退的期限，那时的内容已经清掉了',
  going: '它正在退回或正在回来，等它做完',
  entangled: '它和后来的改动连着，还没理顺',
  'being-written': '它正在写进去，等写完再丢弃',
  'partly-in-source': '它已经合进去了一部分，先让它合完或停下',
  expired: '过了能找回的期限',
  'not-built': '它没有建成过',
  'source-gone': '它的源目录不在了',
  closed: '它已经关了，先找回来',
  landing: '它正在合进去，等合完',
  'round-running': '原来那个会话正有一轮在跑，等它停下',
  'no-session': '那个会话已经不在了',
  'not-in-copy': '那个会话没有在这份副本里工作',
  'not-entangled': '它已经理顺了',
}

type Answer = Readonly<{ outcome: string; body?: unknown }>

const said = (text: string | null, tone: ToldTone, changed = false): Told => ({
  text,
  tone,
  changed,
  pending: null,
})

export const DONE: Told = said(null, 'neutral', true)
export const notDone = (name: CommitName, why: string | null, tone: ToldTone = 'danger'): Told =>
  said(why === null ? `没有${VERBS[name]}成。` : `没有${VERBS[name]}：${why}`, tone)

function refusal(verb: string, reason: string): Told {
  const known = COPY_REASONS[reason] ?? REASONS[reason]
  return said(known === undefined ? `没有${verb}成。` : `没有${verb}：${known}`, 'danger')
}

type Limited = Readonly<{ what: 'disk'; missingBytes: number } | { what: 'copies'; most: number }>

const limitWords = (room: Limited): string =>
  room.what === 'disk'
    ? `磁盘满了，还差 ${formatBytes(room.missingBytes)}`
    : `没关的副本已经有 ${String(room.most)} 份，先丢弃用不着的`

function toldOf(name: CommitName, answer: Answer): Told {
  const verb = VERBS[name]
  switch (answer.outcome) {
    case 'succeeded':
      return said(null, 'neutral', true)
    case 'no-change':
      return said(SAME[name] ?? null, 'neutral', true)
    case 'invalid':
      return refusal(verb, (answer.body as { reason: string }).reason)
    case 'limited':
      return said(`没有${verb}：${limitWords(answer.body as Limited)}`, 'caution')
    case 'conflict':
      return said(`没有${verb}：刚好有别的改动，刷新之后再试`, 'danger')
    case 'denied':
      return said(`没有${verb}：没有权限`, 'danger')
    case 'unavailable':
      return said(`没有${verb}：连不上服务`, 'caution')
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

const NOT_KNOWN: ReadonlySet<string> = new Set(['unknown', 'uncertain'])

/** Sends a commit; an end it does not learn is asked again once with the same body. */
export async function commit(client: Client, pending: Pending): Promise<Told> {
  const send = client[pending.name] as (body: unknown) => Promise<Answer>
  const answer = await call(() => send(pending.body))
  return NOT_KNOWN.has(answer.outcome) ? recheck(client, pending) : toldOf(pending.name, answer)
}

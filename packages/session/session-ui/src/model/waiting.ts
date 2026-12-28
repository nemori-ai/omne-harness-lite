import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { runOutcomeOf, type HistoryEntry } from './content.ts'
import { NOT_SENT, refused } from './notices.ts'
import type { Notice } from './session-machine.ts'

type Client = ClientOf<SessionProtocol>
export type WaitingAnswer = Awaited<ReturnType<Client['read-waiting']>>
export type RetryAnswer = Awaited<ReturnType<Client['retry-run']>>

export type Fault = Readonly<{ cause: string; upstreamStatus: string | null; throttled: boolean }>

export type Cause = Readonly<{
  kind: string
  detail: string | null
  fault: Fault | null
  interruptions?: number
}>

/** `unread` is before any answer; `unreadable` is an answer that did not say (not available, refused, not there). */
export type WaitingFact =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'unreadable' }>
  | Readonly<{ kind: 'not-waiting' }>
  | Readonly<{ kind: 'waiting'; run: string; pending: number; cause: Cause | null }>

export type Retry =
  | Readonly<{ kind: 'idle'; notice: Notice | null }>
  | Readonly<{ kind: 'sending'; run: string; controlId: string }>
  | Readonly<{ kind: 'unknown'; run: string; controlId: string }>
  | Readonly<{ kind: 'no-change' }>

export type Waiting = Readonly<{
  fact: WaitingFact
  retry: Retry
  reading: number | null
  issued: number
  again: boolean
}>

export type WaitingEffect =
  | Readonly<{ kind: 'read-waiting'; session: string; token: number }>
  | Readonly<{ kind: 'retry-run'; session: string; run: string; controlId: string }>

export type WaitingStep = Readonly<{ waiting: Waiting; effects: readonly WaitingEffect[] }>

const IDLE: Retry = { kind: 'idle', notice: null }

export const NO_WAITING: Waiting = {
  fact: { kind: 'unread' },
  retry: IDLE,
  reading: null,
  issued: 0,
  again: false,
}

const keep = (waiting: Waiting): WaitingStep => ({ waiting, effects: [] })

export function readWaiting(waiting: Waiting, session: string): WaitingStep {
  if (waiting.reading !== null) return keep({ ...waiting, again: true })
  const token = waiting.issued + 1
  return {
    waiting: { ...waiting, reading: token, issued: token, again: false },
    effects: [{ kind: 'read-waiting', session, token }],
  }
}

type Found = NonNullable<Extract<WaitingAnswer, { outcome: 'succeeded' }>['body']['waiting']>

const causeOf = (cause: Found['cause']): Cause | null =>
  cause === null
    ? null
    : {
        kind: cause.kind,
        detail: cause.detail,
        fault: cause.fault ?? null,
        ...(cause.interruptions === undefined ? {} : { interruptions: cause.interruptions }),
      }

function factOf(answer: WaitingAnswer): WaitingFact {
  if (answer.outcome !== 'succeeded') return { kind: 'unreadable' }
  const found = answer.body.waiting
  return found === null
    ? { kind: 'not-waiting' }
    : { kind: 'waiting', run: found.run, pending: found.pending, cause: causeOf(found.cause) }
}

export function waitingRead(
  waiting: Waiting,
  session: string,
  token: number,
  answer: WaitingAnswer,
): WaitingStep {
  if (waiting.reading !== token) return keep(waiting)
  const fact = factOf(answer)
  const keepRetry =
    waiting.retry.kind === 'sending' ||
    (waiting.retry.kind === 'unknown' && fact.kind === 'waiting' && fact.run === waiting.retry.run)
  const read: Waiting = {
    ...waiting,
    fact,
    retry: keepRetry ? waiting.retry : IDLE,
    reading: null,
  }
  return waiting.again ? readWaiting(read, session) : keep(read)
}

export function retry(waiting: Waiting, session: string, controlId: string): WaitingStep {
  const held = waiting.retry
  if (held.kind === 'unknown') return send(waiting, session, held.run, held.controlId)
  const fact = waiting.fact
  if (held.kind !== 'idle' || fact.kind !== 'waiting' || fact.pending === 0) return keep(waiting)
  return send(waiting, session, fact.run, controlId)
}

function send(waiting: Waiting, session: string, run: string, controlId: string): WaitingStep {
  return {
    waiting: { ...waiting, retry: { kind: 'sending', run, controlId } },
    effects: [{ kind: 'retry-run', session, run, controlId }],
  }
}

export function retryAnswered(
  waiting: Waiting,
  session: string,
  controlId: string,
  answer: RetryAnswer,
): WaitingStep {
  const held = waiting.retry
  if (held.kind !== 'sending' || held.controlId !== controlId) return keep(waiting)
  switch (answer.outcome) {
    case 'succeeded':
    case 'conflict':
    case 'not-found':
      return readWaiting({ ...waiting, retry: IDLE }, session)
    case 'no-change':
      return keep({ ...waiting, retry: { kind: 'no-change' } })
    case 'unknown':
    case 'uncertain':
      return keep({ ...waiting, retry: { ...held, kind: 'unknown' } })
    case 'unavailable':
      return keep({ ...waiting, retry: { kind: 'idle', notice: NOT_SENT('重试') } })
    default:
      return keep({
        ...waiting,
        retry: { kind: 'idle', notice: refused(answer.outcome, '没有重试：') },
      })
  }
}

/** The run it waits after handed off: nothing of it failed, and what goes on waits for the person to speak. */
export function waitsAtHandoff(waiting: Waiting, entries: readonly HistoryEntry[]): boolean {
  const { fact } = waiting
  return fact.kind === 'waiting' && runOutcomeOf(entries, fact.run) === 'handed-off'
}

export function canRetry(waiting: Waiting, entries: readonly HistoryEntry[]): boolean {
  const { fact, retry } = waiting
  if (fact.kind !== 'waiting' || fact.pending === 0 || retry.kind === 'no-change') return false
  return !waitsAtHandoff(waiting, entries)
}

const CAUSES: Readonly<Record<string, string>> = {
  'node-failed': '推进这一轮的一个步骤出了故障。',
  'cannot-fit': '当前请求装不进模型的上下文。',
  'handoffs-spent':
    '这段对话交接的次数用完了，写满之后不能再接着做。请在侧边栏新开一个会话；要在这里接着做，先打开「不限交接次数」（设置的「实验功能」里对全部对话，或这段对话的「更多」里只对它），再接着说一句就行。',
  'compaction-failed': '压缩前面的对话时，压缩服务执行失败。',
  'compaction-invalid': '压缩前面的对话时得到的结果不能用。',
  'request-rejected': '发给模型的请求不合规定，没有发出。',
  'no-reply': '模型没有给出有效的回复。',
  'model-refused': '模型拒绝了这次调用。',
  'message-rejected': '有一条消息没有被接纳。',
  'extension-stop': '一个扩展要求这一轮停下。',
  guard: '守卫停下了这一轮。',
}

const CALL_FAILED = '模型调用没有成功，这一轮没有得到回复。'

/** The holder's process kept going down on this session's work; a traced error goes under 详情, an untraced one is said. */
function pausedSentence(cause: Cause): string {
  const said =
    cause.interruptions === undefined
      ? '这个会话的工作接连让服务进程意外退出，已经停止自动继续。'
      : `这个会话的工作连续 ${String(cause.interruptions)} 次让服务进程意外退出，已经停止自动继续。`
  return cause.detail === null ? `${said}原因没有查明。` : said
}

/** The reason in words a person reads, not repeating that it failed; the diagnosis goes under 详情. */
export function causeSentence(cause: Cause | null): string {
  if (cause === null) return '没有记下失败的原因。'
  if (cause.kind === 'unit-paused') return pausedSentence(cause)
  if (cause.kind === 'no-reply' && cause.fault !== null) return CALL_FAILED
  return CAUSES[cause.kind] ?? '失败的原因这里显示不了。'
}

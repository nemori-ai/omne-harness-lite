import { isRecord, type Plain } from './plain.ts'
import type { Notice } from './session-machine.ts'

const SENTENCES: Readonly<Record<string, string>> = {
  limited: '超过了服务端的限额。',
  invalid: '服务端认为这个请求的内容不合规定。',
  conflict: '和服务端已有的记录冲突。',
  archived: '这个会话已归档，不能再发消息。',
  frozen: '这个会话已冻结，不能再发消息。',
  denied: '没有权限，或登录已失效。',
  'not-found': '服务端找不到这一轮。',
  'protocol-rejected': '服务端不认这个请求的格式。',
  'basis-unavailable': '服务端暂时不能处理，稍后再试。',
  'stage-not-provided': '这个部署没有提供这个操作。',
  'uniform-auth-failure': '登录没有通过。',
  unknown: '没有收到答复。',
  unavailable: '连不上服务。',
}

/** An outcome code in the words a person reads; a code not known here is not shown. */
export const outcomeSentence = (outcome: string): string => SENTENCES[outcome] ?? '服务端没有接受。'

/** The reason an answer gives for refusing the content of a request. */
export function statedReason(
  answer: Readonly<{ outcome: string; body?: unknown }>,
): string | undefined {
  if (answer.outcome !== 'invalid') return undefined
  const body = answer.body as Plain | undefined
  const reason = isRecord(body) ? body['reason'] : undefined
  return typeof reason === 'string' ? reason : undefined
}

export type MentionRefusal = Readonly<{ mention: number; why: string; movedTo?: string }>

/** Which thing pointed at was not taken, and so nothing of the message; undefined when that is not why. */
export function mentionRefusal(
  answer: Readonly<{ outcome: string; body?: unknown }>,
): MentionRefusal | undefined {
  const body = answer.body as Plain | undefined
  if (answer.outcome === 'limited') {
    const longest = isRecord(body) ? body['mention'] : undefined
    return typeof longest === 'number' ? { mention: longest, why: 'too-long' } : undefined
  }
  if (answer.outcome !== 'invalid') return undefined
  const refusal = isRecord(body) ? body['refused'] : undefined
  if (!isRecord(refusal) || refusal['code'] !== 'mention-refused') return undefined
  const { mention, why, movedTo } = refusal
  if (typeof mention !== 'number' || typeof why !== 'string') return undefined
  return { mention, why, ...(typeof movedTo === 'string' ? { movedTo } : {}) }
}

export function refused(outcome: string, prefix: string, reason?: string): Notice {
  const sentence = outcomeSentence(outcome)
  return reason === undefined
    ? { kind: 'refused', text: `${prefix}${sentence}` }
    : { kind: 'refused', text: `${prefix}${sentence}原因：${reason}`, reason }
}

/** Why a message that was handed over is known not to be sent; null when it is sent, or that is not known. */
export function sendRefusal(answer: Readonly<{ outcome: string; body?: unknown }>): Notice | null {
  switch (answer.outcome) {
    case 'succeeded':
    case 'unknown':
    case 'uncertain':
      return null
    case 'unavailable':
      return NOT_SENT('这条消息')
    default:
      return refused(answer.outcome, '没有发出：', statedReason(answer))
  }
}
export const NOT_COMMITTED: Notice = { kind: 'refused', text: '确认过了：这条消息没有发出。' }

/** The tenant the shell handed over does not read: nothing was sent, and nothing on this side can mend it. */
export const TENANT_UNREAD = '读不出当前账户，重新登录再试'

export const NOT_SENT = (what: string): Notice => ({
  kind: 'unavailable',
  text: `连不上服务，${what}没有发出去。`,
})
export const UNKNOWN = (what: string): Notice => ({
  kind: 'unknown',
  text: `${what}的结果未知，正在确认。`,
})
export const SENT_UNKNOWN: Notice = { kind: 'unknown', text: '不知道它发出去没有。' }
export const STILL_UNKNOWN = (what: string): Notice => ({
  kind: 'unknown',
  text: `${what}的结果仍然未知。可以再确认一次。`,
})

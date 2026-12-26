import {
  mentionRefusal,
  sendRefusal,
  SENT_UNKNOWN,
  UNKNOWN,
  type MentionRefusal,
} from './notices.ts'
import { isRecord, type Plain } from './plain.ts'
import type { Notice, SendAnswer, SendQueryAnswer } from './session-machine.ts'

/** What an answer makes of a message on its way. `unsent`: it is known not to be taken, and waits to be sent anew.
 * `back`: so it is, and goes back to where it was written. `unsure`: it may be taken; `isToAsk`: that can be asked. */
export type SentFate =
  | Readonly<{ kind: 'taken'; isCommand: boolean }>
  | Readonly<{ kind: 'unsent'; notice: Notice }>
  | Readonly<{ kind: 'back'; why: string | null; mention?: MentionRefusal }>
  | Readonly<{ kind: 'unsure'; notice: Notice; isToAsk: boolean }>

type Answered = Readonly<{ outcome: string; body?: unknown }>

/** These are about what the message says, so that no earlier try with the same id was taken either. */
const FOR_GOOD: ReadonlySet<string> = new Set(['invalid', 'archived', 'frozen', 'not-found'])

function isRefusedForGood({ outcome, body }: Answered): boolean {
  if (outcome !== 'limited') return FOR_GOOD.has(outcome)
  const limit = body as Plain | undefined
  return isRecord(limit) && limit['resource'] === 'input-bytes'
}

/** `isUnsure`: an earlier try with the same id may have been taken. */
export function fateOf(answer: SendAnswer, isUnsure: boolean): SentFate {
  if (answer.outcome === 'succeeded') {
    const body = answer.body as Readonly<{ operation?: unknown }> | undefined
    return { kind: 'taken', isCommand: body?.operation !== undefined }
  }
  const mention = mentionRefusal(answer)
  if (mention !== undefined) return { kind: 'back', why: null, mention }
  const refusal = sendRefusal(answer)
  if (refusal === null) return { kind: 'unsure', notice: UNKNOWN('发送'), isToAsk: true }
  if (!isUnsure) return { kind: 'unsent', notice: refusal }
  if (isRefusedForGood(answer)) return { kind: 'back', why: refusal.text }
  const text = `${SENT_UNKNOWN.text}再发一次时：${refusal.text}`
  return { kind: 'unsure', notice: { ...SENT_UNKNOWN, text }, isToAsk: false }
}

/** That it is not found is no proof: it may still be on its way. */
export function fateFound(answer: SendQueryAnswer): SentFate {
  return answer.outcome === 'succeeded'
    ? { kind: 'taken', isCommand: answer.body?.command === true }
    : { kind: 'unsure', notice: SENT_UNKNOWN, isToAsk: false }
}

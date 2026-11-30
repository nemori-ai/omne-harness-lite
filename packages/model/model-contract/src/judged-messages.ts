import { judgeMessage, type Message } from '@omne-harness/message'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { InputTree, rememberJudged } from './input-tree.ts'
import type { ModelInputRejection } from './judge-request.ts'

const judgedMessages = new WeakSet<object>()

export const isJudgedMessage = (value: unknown): value is Message =>
  typeof value === 'object' && value !== null && judgedMessages.has(value)

/** A message judged as a request judges its messages, frozen, with what it costs the budget: a request made of such messages keeps them as they are. */
export function judgeModelMessage(value: unknown): Outcome<Message, ModelInputRejection> {
  if (isJudgedMessage(value)) return succeed(value)
  const taken = new InputTree().take(value, '')
  if ('failure' in taken) return taken
  const parsed = judgeMessage(taken.ok.value)
  if ('rejected' in parsed) return fail({ field: '', reason: 'message' })
  const measured = new InputTree().take(parsed.ok, '')
  if ('failure' in measured) return measured
  const message = rememberJudged(parsed.ok, measured.ok.usage)
  judgedMessages.add(message)
  return succeed(message)
}

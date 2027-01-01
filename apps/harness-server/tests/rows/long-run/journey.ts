import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { undecided } from '../../support/decisions-script.ts'
import {
  toolCallsByRequest,
  type ReleaseTree,
  type ScriptedToolCall,
} from '../../support/release-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'

const call = (id: string, command: string, params: object): ScriptedToolCall => ({
  id,
  tool: 'LongRun',
  arguments: JSON.stringify({ command, intent: 'keep the book', params }),
})

export const FAST = '首页在常用手机上一秒内打开'
export const NOTED = '改动说明写进 CHANGELOG'
export const OPENS = call('call-open', 'open', {
  why: '这件事要做好几天，中间会压缩、会换会话。',
  asks: [FAST, NOTED],
})
export const records = (id: string, params: object) => call(id, 'record', params)
/** `looked`: the call it looked with. */
export const meets = (id: string, asks: readonly string[], looked: string) =>
  call(id, 'done', {
    asks: asks.map(ask => ({
      ask,
      saw: '打开看过，是这样',
      again: '再打开看一眼',
      calls: [looked],
    })),
  })
export const looks = (id: string): ScriptedToolCall => ({
  id,
  tool: 'Files',
  arguments: JSON.stringify({ command: 'list', params: { path: '.' } }),
})
export const waits = (id: string, ask: string, what: unknown) =>
  call(id, 'wait', { ask, for: what })
export const shows = (id: string, params: object = {}) => call(id, 'show', params)

/** The question before the work ends. */
export const ASKED_FIRST = 'Before you stop, each of these needs an outcome.'

/** An agent that makes these calls, request by request, and says it is done where there are none. No decision is answered, and none is counted. */
export function agentThat(steps: readonly (readonly ScriptedToolCall[])[]) {
  const requests: Asked[] = []
  const script = toolCallsByRequest(asked => {
    requests.push(asked)
    return steps[requests.length - 1] ?? []
  })
  return { requests, script: undecided(script) }
}

/** The person lets the conversation have its book. */
export async function letsItOpen(tree: ReleaseTree, session: string) {
  const card = await pendingCard(tree, session, 'the book')
  await answerCard(tree, card, ['--option', 'allow-once'], 'reply-open')
  return card
}

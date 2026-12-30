import type { ScriptedToolCall } from '../../support/release-tree.ts'

const call = (id: string, command: string, params: object): ScriptedToolCall => ({
  id,
  tool: 'LongRun',
  arguments: JSON.stringify({ command, intent: 'keep the book', params }),
})

export const FAST = '首页在常用手机上一秒内打开'
export const NOTED = '改动说明写进 CHANGELOG'
export const OPENS = call('call-open', 'open', {
  why: '这件事要做好几天，中间会压缩、会换会话。',
  asks: [{ says: FAST }, { says: NOTED }],
})
export const records = (id: string, params: object) => call(id, 'record', params)
export const meets = (id: string, asks: readonly string[]) =>
  call(id, 'done', {
    asks: asks.map(ask => ({ ask, saw: '打开看过，是这样', again: '再打开看一眼', calls: [] })),
  })
export const waits = (id: string, ask: string, what: unknown) =>
  call(id, 'wait', { ask, for: what })
export const shows = (id: string) => call(id, 'show', {})

/** The question before the work ends. */
export const ASKED_FIRST = 'Before you stop, each of these needs an outcome.'

import type { Context } from '@deepseek-ai/cordis'
import type { WorkPort } from '@omne-harness/session-contract'
import { workLinesKey } from '@omne-harness/session-cordis-contract/cordis'

const UNAVAILABLE = Object.freeze({ kind: 'unavailable' })
const NOT_HERE = 'Session is not here now'
const AWAY = Object.freeze({ kind: 'later', diagnostic: NOT_HERE })
const UNREAD = Object.freeze({ kind: 'unavailable', diagnostic: NOT_HERE })

/** The work of sessions as one part of the system has it, read at each call: absent now is a later, never a none. */
export function workPortOf(ctx: Context, principal: unknown): WorkPort {
  const lines = () => ctx.get(workLinesKey, false) ?? undefined
  return {
    lineOf: async at => lines()?.lineOf(at) ?? UNAVAILABLE,
    standing: async at => lines()?.standing(at) ?? UNAVAILABLE,
    voiceOf: async at => lines()?.voiceOf(at) ?? UNAVAILABLE,
    segments: async at => lines()?.segments(at) ?? UNAVAILABLE,
    stop: async at => lines()?.stop(at) ?? 'later',
    fate: async request => lines()?.fate({ principal, ...request }) ?? UNREAD,
    send: async request => lines()?.send({ principal, ...request }) ?? AWAY,
  }
}

import type { Deps } from './deps.ts'
import type { Register } from './register.ts'
import { owedOf } from './taking-down.ts'

/** A round that broke off says nothing to anybody: the person hears of it where the colleagues have no answer. */
export function createWatching(
  { store, talks, clock }: Pick<Deps, 'store' | 'talks' | 'clock'>,
  register: Register,
) {
  return async (tenant: string, id: string): Promise<void> => {
    const read = await store.exchange(tenant, id)
    if (read.kind !== 'read' || read.value?.watched === undefined) return
    const { watched, state, answered, home } = read.value
    const session = state === 'talking' && answered < watched ? (home?.session ?? null) : null
    const is =
      session === null
        ? 'rests'
        : await talks.rests(tenant, session).catch(() => 'unknown' as const)
    await register.change(tenant, id, async now => {
      if (now.watched !== watched) return { answer: null }
      if (is === 'going' || is === 'unknown')
        return { command: { exchange: now, due: register.looksAgain(now) }, answer: null }
      const { watched: _seen, ...exchange } = now
      const isUnanswered = is === 'failed' && now.state === 'talking' && now.answered < watched
      const about = { who: '', text: '', at: clock.now() }
      const owes = [owedOf('not-answered', `${id}/${String(watched)}`, now, about)]
      return { command: { exchange, ...(isUnanswered ? { owes } : {}) }, answer: null }
    })
  }
}

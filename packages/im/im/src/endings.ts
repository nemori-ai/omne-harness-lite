import type { ImOutcome, SentTo } from '@omne-harness/im-contract'
import { done, refused } from './answers.ts'
import type { Deps } from './deps.ts'
import type { Sending } from './records.ts'
import { fateText } from './told.ts'

/** What is said of a message: to whoever sent it, and to the session once it is known later. */
export function createEndings({ store, talks }: Pick<Deps, 'store' | 'talks'>) {
  /** Rejects where the message may be there and nothing of it can be told: that is never answered as if nothing had been done. */
  async function outcomeOf(tenant: string, sending: Sending): Promise<ImOutcome<SentTo>> {
    const { state, why } = sending
    if (state === 'refused') return refused({ kind: 'platform', reason: why ?? '' })
    const read = await store.exchange(tenant, sending.exchange)
    if (read.kind !== 'read' || read.value === null)
      throw new Error('what became of a message cannot be read')
    const fate = state === 'sending' ? 'unknown' : state
    return done({ exchange: read.value, fate })
  }

  async function tells(tenant: string, sending: Sending, text: string): Promise<void> {
    if (sending.state !== 'sent' && sending.state !== 'unsure') return
    const read = await store.exchange(tenant, sending.exchange)
    if (read.kind !== 'read' || read.value === null) return
    const request = `im/fate/${sending.id}`
    const words = fateText(read.value, sending.state, text)
    await talks
      .say(tenant, { session: sending.session, request, text: words, about: 'notice' })
      .catch(() => {})
  }

  return { outcomeOf, tells }
}

import {
  clearToSend,
  sendStep,
  sentLately,
  type Exchange,
  type ImOutcome,
  type SentTo,
} from '@omne-harness/im-contract'
import type { Used, UsedAccounts } from './accounts.ts'
import { done, refused, UNAVAILABLE } from './answers.ts'
import type { Deps } from './deps.ts'
import type { Asking } from './asking.ts'
import type { Fates } from './fates.ts'
import type { Hearing } from './hearing.ts'
import { later, type Register } from './register.ts'
import type { Sending } from './records.ts'
import type { WriteCommand } from './command.ts'
import { fateText } from './told.ts'

export type Draft = Readonly<{
  id: string
  session: string
  text: string
}>
export type Placing = Readonly<{
  exchange: Exchange
  /** The session has words of this exchange, as it reads now, that it had not read when it wrote. */
  unseen: boolean
  to: Sending['to']
  more: Pick<WriteCommand, 'keys' | 'expects'>
}>

/** Sends each message once. It is written down before it is given; what became of it is asked of the platform, and it is never given again. */
export function createSending(
  deps: Deps,
  register: Register,
  accounts: UsedAccounts,
  { stops }: Pick<Hearing, 'stops'>,
  moved: Fates,
  { gives, looks, triesMarks, lookAt }: Asking,
) {
  const { store, clock, limits, talks } = deps
  const going = new Map<string, Promise<ImOutcome<SentTo>>>()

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

  async function givesOver(tenant: string, first: Sending, used: Used): Promise<Sending | null> {
    let sending: Sending | null = await gives(tenant, first, used)
    const start = Date.parse(clock.now())
    while (sending?.state === 'waiting') {
      const ms = Date.parse(sending.due ?? clock.now()) - Date.parse(clock.now())
      if (Date.parse(clock.now()) + ms - start > limits.waitMs) return sending
      await clock.wait(Math.max(0, ms))
      sending = await givesAgain(tenant, sending, used)
    }
    return sending
  }

  /** The platform never had it, so it may be given, if it would still be given now. It is written with the exchange it was judged on, so nothing comes in between. */
  async function givesAgain(tenant: string, first: Sending, used: Used): Promise<Sending | null> {
    let sending = first
    for (let attempt = 0; attempt < register.attempts; attempt += 1) {
      const read = await store.exchange(tenant, sending.exchange)
      if (read.kind !== 'read' || read.value === null) return null
      const unseen = read.value.heard > sending.seen
      const by = { session: sending.session, unseen, now: clock.now(), hourly: Infinity }
      const why = clearToSend(read.value, by)
      const { id } = sending
      if (why !== null)
        return (await moved(tenant, id, { kind: 'give', clear: why }, { why }))?.sending ?? null
      const { state, act } = sendStep(sending.state, { kind: 'give', clear: null })
      if (act !== 'give' || state === null) return sending
      const at = clock.now()
      const next = { ...sending, state, at, due: later(at, limits.givenUpMs), why }
      const written = await register.write(tenant, { exchange: read.value, sending: next })
      if (written === 'written')
        return gives(tenant, { ...next, revision: next.revision + 1 }, used)
      if (written !== 'stale') return null
      const now = await store.sending(tenant, id)
      if (now.kind !== 'read' || now.value === null) return null
      sending = now.value
    }
    return null
  }

  /** Gives what was just written down, and answers with what is known of it afterwards. */
  async function sees(tenant: string, sending: Sending, used: Used): Promise<ImOutcome<SentTo>> {
    const given = await givesOver(tenant, sending, used)
    const looked = given?.state === 'unknown' ? ((await looks(tenant, given)) ?? given) : given
    if (looked?.state === 'sent') await triesMarks(tenant, looked, used).catch(() => {})
    if (looked !== null) return outcomeOf(tenant, looked)
    const now = await store.sending(tenant, sending.id)
    return outcomeOf(tenant, (now.kind === 'read' ? now.value : null) ?? sending)
  }

  async function begins(
    tenant: string,
    draft: Draft,
    used: Used,
    placed: () => Promise<Placing | ImOutcome<never>>,
  ): Promise<ImOutcome<SentTo>> {
    const mark = deps.mark()
    for (let attempt = 0; attempt < register.attempts; attempt += 1) {
      const known = await store.sending(tenant, draft.id)
      if (known.kind !== 'read') return UNAVAILABLE
      // Written by this very call, though the storage could not say so: nobody gave it yet.
      if (known.value?.mark === mark) return sees(tenant, known.value, used)
      if (known.value !== null) return outcomeOf(tenant, known.value)
      const placing = await placed()
      if ('kind' in placing) return placing
      const { exchange, to, more, unseen } = placing
      const { session } = draft
      const now = clock.now()
      const why = clearToSend(exchange, { session, unseen, now, hourly: limits.hourly })
      if (why !== null) {
        if (why === 'too-many') await stops(tenant, exchange.id, 'too-many')
        if (why === 'new-words') deps.wake(tenant)
        return refused({ kind: 'not-clear', why, exchange })
      }
      const sending: Sending = {
        id: draft.id,
        mark,
        account: exchange.account,
        exchange: exchange.id,
        session,
        state: 'sending',
        revision: 0,
        text: draft.text,
        to,
        at: now,
        seen: exchange.heard,
        looks: 0,
        due: later(now, limits.givenUpMs),
        landed: null,
        why: null,
      }
      const sentAt = [...sentLately(exchange.sentAt, now), now]
      const next = { ...exchange, sentAt, lastAt: now }
      const written = await register.write(tenant, { ...more, exchange: next, sending })
      if (written === 'stale' || written === 'unknown') continue
      if (written !== 'written') return UNAVAILABLE
      return sees(tenant, { ...sending, revision: 1 }, used)
    }
    return UNAVAILABLE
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

  return {
    sends(
      tenant: string,
      draft: Draft,
      used: Used,
      placed: () => Promise<Placing | ImOutcome<never>>,
    ): Promise<ImOutcome<SentTo>> {
      const key = JSON.stringify([tenant, draft.id])
      const held = going.get(key)
      if (held !== undefined) return held
      const work = begins(tenant, draft, used, placed).finally(() => going.delete(key))
      going.set(key, work)
      return work
    },
    /** Looks after a message nobody waits for any more: found as being given, it may have gone. */
    async looksAfter(tenant: string, id: string): Promise<void> {
      if (going.has(JSON.stringify([tenant, id]))) return
      const read = await store.sending(tenant, id)
      if (read.kind !== 'read' || read.value === null) return
      let sending: Sending | null = read.value
      const { text } = sending
      if (sending.state === 'sending')
        sending =
          (await moved(tenant, id, { kind: 'restarted' }, { due: lookAt(0) }))?.sending ?? null
      if (sending?.state === 'waiting') {
        const used = await accounts.of(tenant, sending.account)
        sending = used.kind === 'done' ? await givesAgain(tenant, sending, used.value) : null
      }
      if (sending?.state === 'unknown') sending = await looks(tenant, sending)
      if (sending !== null) await tells(tenant, sending, text)
    },
  }
}
export type ImSending = ReturnType<typeof createSending>

import {
  clearToSend,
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
  /** The session had words of this exchange it had not read when it wrote. */
  unseen: boolean
}>
export type Placing = Readonly<{
  exchange: Exchange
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

  async function outcomeOf(tenant: string, sending: Sending | null): Promise<ImOutcome<SentTo>> {
    if (sending === null) return UNAVAILABLE
    const read = await store.exchange(tenant, sending.exchange)
    if (read.kind !== 'read' || read.value === null) return UNAVAILABLE
    const { state, why } = sending
    if (state === 'refused') return refused({ kind: 'platform', reason: why ?? '' })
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

  /** The platform never had it, so it may be given, if it would still be given now. */
  async function givesAgain(tenant: string, sending: Sending, used: Used): Promise<Sending | null> {
    const read = await store.exchange(tenant, sending.exchange)
    if (read.kind !== 'read' || read.value === null) return null
    const unseen = read.value.heard > sending.seen
    const by = { session: sending.session, unseen, now: clock.now(), hourly: Infinity }
    const clear = clearToSend(read.value, by)
    const more = { at: clock.now(), due: later(clock.now(), limits.givenUpMs), why: clear }
    const next = await moved(tenant, sending.id, { kind: 'give', clear }, more)
    if (next === null) return null
    return next.act === 'give' ? gives(tenant, next.sending, used) : next.sending
  }

  async function begins(
    tenant: string,
    draft: Draft,
    used: Used,
    placed: () => Promise<Placing | ImOutcome<never>>,
  ): Promise<ImOutcome<SentTo>> {
    for (let attempt = 0; attempt < register.attempts; attempt += 1) {
      const known = await store.sending(tenant, draft.id)
      if (known.kind !== 'read') return UNAVAILABLE
      if (known.value !== null) return outcomeOf(tenant, known.value)
      const placing = await placed()
      if ('kind' in placing) return placing
      const { exchange, to, more } = placing
      const { session, unseen } = draft
      const now = clock.now()
      const why = clearToSend(exchange, { session, unseen, now, hourly: limits.hourly })
      if (why !== null) {
        if (why === 'too-many') await stops(tenant, exchange.id, 'too-many')
        if (why === 'new-words') deps.wake(tenant)
        return refused({ kind: 'not-clear', why, exchange })
      }
      const sending: Sending = {
        id: draft.id,
        mark: deps.mark(),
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
      if (written === 'stale') continue
      if (written !== 'written') return UNAVAILABLE
      const given = await givesOver(tenant, { ...sending, revision: 1 }, used)
      const settled = given?.state === 'unknown' ? ((await looks(tenant, given)) ?? given) : given
      if (settled?.state === 'sent') await triesMarks(tenant, settled, used).catch(() => {})
      return outcomeOf(tenant, settled)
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

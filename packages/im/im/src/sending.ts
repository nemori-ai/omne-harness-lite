import {
  clearToSend,
  isSettled,
  sendStep,
  sentLately,
  topicKey,
  placeKey,
  type Exchange,
  type Landed,
  type SendAnswer,
  type SendEvent,
} from '@omne-harness/im-contract'
import type { Used, UsedAccounts } from './accounts.ts'
import { done, refused, UNAVAILABLE, type ImOutcome, type SentTo } from './answers.ts'
import type { Deps } from './deps.ts'
import { owedOf, type Hearing } from './hearing.ts'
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
) {
  const { store, clock, limits, talks } = deps
  const going = new Map<string, Promise<ImOutcome<SentTo>>>()

  function landedIn(
    now: Exchange,
    landed: Landed,
  ): Pick<WriteCommand, 'exchange' | 'keys' | 'ours'> {
    const place = now.place.id === '' ? { ...now.place, id: landed.place } : now.place
    const topic = now.topic ?? landed.topic
    const group = placeKey(now.account, place, now.with?.id ?? '')
    const { id, account } = now
    return {
      exchange: {
        ...now,
        place,
        topic,
        introduced: true,
        answered: now.given,
        lastAt: clock.now(),
      },
      keys: topic === null ? [] : [topicKey(group, topic)],
      ours: [{ id: landed.id, account, exchange: id, at: clock.now() }],
    }
  }

  async function moved(
    tenant: string,
    id: string,
    event: SendEvent,
    more: Partial<Sending> = {},
  ): Promise<Readonly<{ sending: Sending; act: 'give' | 'look' | 'tell' | null }> | null> {
    for (let attempt = 0; attempt < register.attempts; attempt += 1) {
      const read = await store.sending(tenant, id)
      if (read.kind !== 'read' || read.value === null) return null
      const before = read.value
      const { state, act } = sendStep(before.state, event)
      if (act === null && (state === null || state === before.state))
        return { sending: before, act }
      const next = { ...before, ...more, state: state ?? before.state }
      const sending: Sending = isSettled(next.state) ? { ...next, text: '', due: null } : next
      const command = await alongWith(tenant, before, sending, act)
      if (command === null) return null
      const written = await register.write(tenant, { ...command, sending })
      if (written === 'written') return { sending: { ...sending, text: next.text }, act }
      if (written !== 'stale') return null
    }
    return null
  }

  async function alongWith(
    tenant: string,
    before: Sending,
    sending: Sending,
    act: string | null,
  ): Promise<WriteCommand | null> {
    if (sending.landed === null && act !== 'tell') return {}
    const read = await store.exchange(tenant, before.exchange)
    if (read.kind !== 'read' || read.value === null) return null
    if (sending.landed !== null) return landedIn(read.value, sending.landed)
    const about = { who: '', text: before.text, at: before.at }
    return { owes: [owedOf('unsure', before.id, read.value, about)] }
  }

  const eventOf = (answer: SendAnswer): SendEvent => ({ kind: 'answered', answer })
  const lookAt = (looks: number): string => later(clock.now(), limits.lookMs * 2 ** looks)

  /** What is written with an answer of the platform. */
  function moreOf(answer: SendAnswer): Partial<Sending> {
    if (answer.kind === 'sent') {
      const { id, place, topic } = answer
      return { landed: { id, place, topic } }
    }
    if (answer.kind === 'refused') return { why: answer.reason }
    if (answer.kind === 'too-soon') return { due: later(clock.now(), answer.afterMs) }
    return { due: lookAt(0) }
  }

  async function gives(tenant: string, sending: Sending, { provider, access }: Used) {
    let answer: SendAnswer
    try {
      await deps.mayLeave()
      const { mark: id, text, to } = sending
      answer = await provider
        .send({ ...access, id, text, to })
        .catch(() => ({ kind: 'unknown', reason: 'failed' }) as const)
    } catch {
      answer = { kind: 'refused', reason: 'nothing may leave now', gone: false }
    }
    const next = await moved(tenant, sending.id, eventOf(answer), moreOf(answer))
    if (answer.kind === 'refused' && answer.gone)
      await stops(tenant, sending.exchange, 'removed').catch(() => {})
    return next?.sending ?? null
  }

  async function looks(tenant: string, sending: Sending): Promise<Sending | null> {
    const used = await accounts.of(tenant, sending.account)
    const note = await store.account(tenant, sending.account)
    const looked = sending.looks + 1
    const { mark: id, text, to, at: since } = sending
    const byText = note.kind === 'read' && note.value.marks === false
    const answer =
      used.kind === 'done'
        ? await used.value.provider
            .find({ ...used.value.access, id, text, to, since, byText })
            .catch(() => ({ kind: 'not-there' }) as const)
        : ({ kind: 'not-there' } as const)
    const next = await moved(
      tenant,
      sending.id,
      { kind: 'found', answer, looksLeft: limits.looks - looked },
      {
        looks: looked,
        due: lookAt(looked),
        ...(answer.kind === 'found'
          ? { landed: { id: answer.id, place: answer.place, topic: answer.topic } }
          : {}),
      },
    )
    return next?.sending ?? null
  }

  async function outcomeOf(tenant: string, sending: Sending | null): Promise<ImOutcome<SentTo>> {
    if (sending === null) return UNAVAILABLE
    const read = await store.exchange(tenant, sending.exchange)
    if (read.kind !== 'read' || read.value === null) return UNAVAILABLE
    const { state, why } = sending
    if (state === 'refused') return refused({ kind: 'platform', reason: why ?? '' })
    const fate = state === 'sending' ? 'unknown' : state
    return done({ exchange: read.value, fate })
  }

  /** Whether a number we give a message comes back when it is read, tried once with the first that went. */
  async function triesMarks(tenant: string, sending: Sending, { provider, access }: Used) {
    const note = await store.account(tenant, sending.account)
    if (note.kind !== 'read' || note.value.marks !== null) return
    const { mark: id, text, at: since, landed } = sending
    const to = { ...sending.to, topic: landed?.topic ?? sending.to.topic }
    const answer = provider.about.carriesId
      ? await provider.find({ ...access, id, text, to, since, byText: false })
      : ({ kind: 'cannot' } as const)
    const marks = answer.kind === 'found'
    await register.write(tenant, { account: { id: sending.account, note: { marks } } })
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

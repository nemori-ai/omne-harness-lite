import {
  stepOf,
  type Exchange,
  type ExchangeEvent,
  type Found,
  type ImExchanges,
  type ImOutcome,
  type PeopleFind,
  type ReadBack,
} from '@omne-harness/im-contract'
import type { UsedAccounts } from './accounts.ts'
import { done, refused, UNAVAILABLE } from './answers.ts'
import type { Deps } from './deps.ts'
import type { Register } from './register.ts'
import { exchangeIn } from './finding.ts'
import { createSpeaking } from './speaking.ts'
import type { Owed } from './records.ts'
import type { PageMark } from './store.ts'
import { endedWith } from './taking-down.ts'
import type { ImSending } from './sending.ts'

function markOf(before: string | null): PageMark | null {
  if (before === null) return null
  const at = before.indexOf('/')
  return { lastAt: before.slice(0, at), id: before.slice(at + 1) }
}

export function createExchanges(
  deps: Deps,
  register: Register,
  accounts: UsedAccounts,
  sending: ImSending,
): ImExchanges {
  const { store, clock, talks, briefs } = deps

  /** What a person or the agent does to an exchange, by the one table. */
  async function moves(
    tenant: string,
    id: string,
    eventFor: (now: Exchange) => Promise<ExchangeEvent | null>,
  ): Promise<ImOutcome<Exchange>> {
    type Moved = ImOutcome<Exchange>
    const answer = await register.change<Moved>(tenant, id, async now => {
      const event = await eventFor(now)
      if (event === null) return { answer: UNAVAILABLE }
      const step = stepOf(now, event)
      if (step.kind === 'barred')
        return { answer: refused({ kind: 'barred', why: step.why, exchange: now }) }
      if (step.kind === 'stays') return { answer: done(now) }
      const { next, along } = step
      // What is on its way to the session stays so: handed back, it goes as the same request and arrives once.
      if (next.state !== 'over' && next.state !== 'stopped')
        return { command: { exchange: next }, answer: done(next) }
      const kept = await store.words(tenant, id)
      if (kept.kind !== 'read') return { answer: UNAVAILABLE }
      const tells = along.tells as Owed['kind'] | null
      return { command: endedWith(now, next, tells, kept.value, clock.now()), answer: done(next) }
    })
    if (answer.kind !== 'read') return UNAVAILABLE
    return answer.value ?? refused({ kind: 'no-such-exchange', exchange: id })
  }

  const handBack = (tenant: string, id: string): Promise<ImOutcome<Exchange>> =>
    moves(tenant, id, async now => {
      const brief = await briefs.covers(tenant, now)
      if (brief.kind !== 'read') return null
      const gone = await isGone(tenant, now)
      return gone === null ? null : { kind: 'hand-back', brief: brief.value, gone }
    })

  /** Whether what an exchange was stopped for is no more. */
  async function isGone(
    tenant: string,
    { why, home, place, account }: Exchange,
  ): Promise<boolean | null> {
    if (why === 'archived') {
      if (home?.session == null) return true
      const stands = await talks.stands(tenant, home.session).catch(() => UNAVAILABLE)
      return stands.kind === 'read' ? stands.value === 'open' : null
    }
    if (why !== 'removed') return true
    const used = await accounts.of(tenant, account)
    if (used.kind !== 'done') return null
    const find = { group: place.id }
    const people = await used.value.provider.people({ ...used.value.access, find })
    return people.kind === 'read'
  }

  return {
    ...createSpeaking(deps, accounts, sending),
    handBack,
    takeOver: (tenant: string, id: string) =>
      moves(tenant, id, async () => ({ kind: 'take-over' })),
    finish: (tenant: string, id: string, by: string) =>
      moves(tenant, id, async () => ({ kind: 'finish', by })),
    async read(
      tenant: string,
      id: string,
      { before, limit }: Readonly<{ before: string | null; limit: number }>,
    ): Promise<ImOutcome<ReadBack>> {
      const found = await exchangeIn(store, tenant, id)
      if (found.kind !== 'done') return found
      const used = await accounts.of(tenant, found.value.account)
      if (used.kind !== 'done') return used
      const { provider, access } = used.value
      const { place, topic } = found.value
      const history =
        provider.history === undefined || place.id === ''
          ? ({ kind: 'unavailable', reason: 'no-history' } as const)
          : await provider.history({ ...access, place, topic, before, limit })
      return done({ exchange: found.value, history })
    },
    async people(tenant: string, find: PeopleFind): Promise<ImOutcome<Found>> {
      const used = await accounts.of(tenant, null)
      if (used.kind !== 'done') return used
      const { provider, access } = used.value
      const answer = await provider.people({ ...access, find })
      return answer.kind === 'read'
        ? done(answer)
        : refused({ kind: 'platform', reason: answer.reason })
    },
    async mine(tenant: string, session: string): Promise<ImOutcome<readonly Exchange[]>> {
      const read = await store.answeredBy(tenant, session)
      return read.kind === 'read' ? done(read.value) : UNAVAILABLE
    },
    async page(tenant: string, before: string | null, limit: number) {
      const read = await store.page(tenant, markOf(before), limit)
      if (read.kind !== 'read') return UNAVAILABLE
      const last = read.value.length < limit ? undefined : read.value.at(-1)
      return done({
        exchanges: read.value,
        before: last === undefined ? null : `${last.lastAt}/${last.id}`,
      })
    },
    sessions: (tenant: string, home: 'reply' | 'work') => store.sessions(tenant, home),
  }
}

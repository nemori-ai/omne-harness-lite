import {
  briefId,
  briefIdOf,
  isUnreadIn,
  stepOf,
  type Brief,
  type Exchange,
  type ImBriefs,
} from '@omne-harness/im-contract'
import type { StoreRead } from './command.ts'
import type { Deps } from './deps.ts'
import type { Hearing } from './hearing.ts'

export type BriefOf = (
  tenant: string,
  exchange: Pick<Exchange, 'account' | 'place' | 'with'>,
) => Promise<StoreRead<Brief | null>>
export const briefReader =
  (store: Pick<Deps['store'], 'brief'>): BriefOf =>
  (tenant, exchange) =>
    store.brief(tenant, briefIdOf(exchange))

/** Nothing goes in the name of the person once the note is gone, though what goes on could not be stopped. */
export const uncoveredBy =
  (briefOf: BriefOf) =>
  async (tenant: string, exchange: Exchange): Promise<'stopped' | 'unread' | null> => {
    if (exchange.home?.kind !== 'reply') return null
    const brief = await briefOf(tenant, exchange)
    if (brief.kind !== 'read') return 'unread'
    return brief.value === null ? 'stopped' : null
  }

/** Whether what is shown to those who answer there has something made for a colleague in it that the person has not read. */
export const unreadBy =
  ({ jobs }: Pick<Deps['store'], 'jobs'>, briefOf: BriefOf) =>
  async (
    tenant: string,
    exchanges: readonly Exchange[],
  ): Promise<StoreRead<readonly Exchange[]>> => {
    const made = await jobs(tenant)
    if (made.kind !== 'read') return made
    if (!made.value.some(({ state, given }) => state !== 'over' && given === 0))
      return { kind: 'read', value: [] }
    const found: Exchange[] = []
    for (const exchange of exchanges) {
      const brief = await briefOf(tenant, exchange)
      if (brief.kind !== 'read') return brief
      if (isUnreadIn(made.value, brief.value?.shows ?? null)) found.push(exchange)
    }
    return { kind: 'read', value: found }
  }

/** What the person wrote down about who is answered in their name. */
export function createBriefs(
  {
    store,
    services,
    clock,
    changes,
    wake,
  }: Pick<Deps, 'store' | 'services' | 'clock' | 'changes' | 'wake'>,
  { stops }: Pick<Hearing, 'stops'>,
): ImBriefs {
  /** What falls in between is stopped where it is next looked at: nothing is said there without a brief. */
  async function endsWhatGoesOn(tenant: string, { id, account }: Brief): Promise<void> {
    const read = await store.goingOn(tenant, account, null)
    if (read.kind !== 'read') return
    const covered = read.value.filter(
      ({ exchange }) =>
        briefIdOf(exchange) === id && stepOf(exchange, { kind: 'brief-gone' }).kind === 'to',
    )
    for (const { exchange } of covered) await stops(tenant, exchange.id, 'no-brief')
  }

  return {
    services: tenant => services.list(tenant).catch(() => ({ kind: 'unavailable' }) as const),
    list: tenant => store.briefs(tenant),
    async put(tenant, { version, ...given }) {
      const id = briefId(given.account, given.whom)
      const brief: Brief = { ...given, id, at: clock.now(), version }
      const answer = await store.write(tenant, { brief })
      if (answer.kind !== 'committed') return { kind: 'unavailable' }
      if (answer.value !== 'written') return { kind: 'changed' }
      changes.changed(tenant)
      wake(tenant)
      return { kind: 'put', brief: { ...brief, version: version + 1 } }
    },
    async remove(tenant, id, version) {
      const read = await store.brief(tenant, id)
      if (read.kind !== 'read') return read
      if (read.value === null) return { kind: 'removed' }
      const answer = await store.write(tenant, { unbriefs: { id, version } })
      if (answer.kind !== 'committed') return { kind: 'unavailable' }
      if (answer.value !== 'written') return { kind: 'changed' }
      await endsWhatGoesOn(tenant, read.value).catch(() => {})
      changes.changed(tenant)
      return { kind: 'removed' }
    },
  }
}

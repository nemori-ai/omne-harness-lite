import { randomUUID } from 'node:crypto'
import { createIm, type Deps, type ImStore, type PersonDesk } from '@omne-harness/im'
import type { ImAccounts, ImBriefs, ImExchanges, PlatformView } from '@omne-harness/im-contract'
import { createLifetime } from './lifetime.ts'
import type { Timers } from './link.ts'
import { imPolicySchema } from './policy.ts'
import { createSqlImStore, type ImSqlOptions } from './storage/store.ts'
import { holdTenant, type HeldAccounts, type HeldTenant } from './tenant.ts'

export type PersonGiven = Readonly<{
  store: Pick<ImStore, 'card' | 'cards' | 'write'>
  clock: Deps['clock']
  timers: Timers
  mayLeave: Deps['mayLeave']
  mark(): string
  report(error: unknown): void
}>
export type ImLocalOptions = Readonly<{
  /** Parsed against the policy schema. A missing or invalid value refuses to load. */
  policy: unknown
  sql: ImSqlOptions
  ports: Pick<Deps, 'talks' | 'providers' | 'services' | 'notices' | 'changes' | 'mayLeave'> &
    Readonly<{
      accounts: HeldAccounts
      platforms(tenant: string): readonly PlatformView[]
      /** The person on each platform, with what this register keeps of the cards shown there. */
      person(given: PersonGiven): PersonDesk
    }>
  clock: Deps['clock']
  timers: Timers
  report?: (error: unknown) => void
}>
export type ImLocalApplication = Readonly<{
  exchanges: ImExchanges
  accounts: ImAccounts
  briefs: ImBriefs
  /** This process holds the tenant from now on, until what is given back is called: it alone hears for it. */
  holds(tenant: string): () => Promise<void>
  /** Another process wrote something of this tenant. */
  elsewhere(tenant: string): void
  /** Stops admitting, lets what is in flight have its ending, then hears no more. */
  close(): Promise<void>
}>

const AWAY = { kind: 'unavailable' } as const
const NOBODY = Promise.resolve({ kind: 'read', value: [] } as const)

export function createImLocalApplication(options: ImLocalOptions): ImLocalApplication {
  const policy = imPolicySchema.parse(options.policy)
  const report = options.report ?? (() => {})
  const { ports, clock, timers } = options
  const { accounts, providers, platforms, mayLeave } = ports
  const held = new Map<string, HeldTenant>()
  const lifetime = createLifetime()
  const elsewhere = (tenant: string): void => held.get(tenant)?.soon()
  const store = createSqlImStore(options.sql)
  const mark = (): string => randomUUID()
  const person = ports.person({ store, clock, timers, mayLeave, mark, report })
  const im = createIm({
    ...ports,
    person,
    store,
    clock,
    limits: policy.limits,
    mark,
    wake: elsewhere,
  })
  const deps = {
    im,
    policy: policy.link,
    clock,
    timers,
    mayLeave,
    person,
    report,
    accounts,
    providers,
  }

  const faces: ImExchanges & ImAccounts = {
    ...im.exchanges,
    sessions: (tenant, home) =>
      accounts.any(tenant) ? im.exchanges.sessions(tenant, home) : NOBODY,
    answering: tenant => (accounts.any(tenant) ? im.exchanges.answering(tenant) : NOBODY),
    draftsOnly: tenant =>
      accounts.any(tenant)
        ? im.exchanges.draftsOnly(tenant)
        : Promise.resolve({ kind: 'read', value: [] }),
    async list(tenant) {
      if (!accounts.any(tenant)) return { kind: 'read', value: [] }
      const read = await accounts.inUse(tenant)
      if (read.kind !== 'read') return read
      const views = await Promise.all(
        read.value.map(async ({ account, platform }) => {
          const note = await im.noteOf(tenant, account)
          return { account, platform, standing: note.kind === 'read' ? note.value.standing : null }
        }),
      )
      return { kind: 'read', value: views }
    },
    platforms: () => [],
  }
  const { platforms: _, list, ...rest } = faces
  const guarded = lifetime.guarded({ ...rest, list }, AWAY)
  const briefs = lifetime.guarded(im.briefs, AWAY)

  let closing: Promise<void> | undefined
  return {
    exchanges: guarded,
    accounts: { list: guarded.list, platforms },
    briefs,
    holds(tenant) {
      const mine = holdTenant(deps, tenant)
      held.set(tenant, mine)
      return async () => {
        if (held.get(tenant) === mine) held.delete(tenant)
        await mine.stop()
      }
    },
    elsewhere,
    close() {
      closing ??= lifetime
        .drain()
        .then(() => Promise.all([...held.values()].map(each => each.stop())))
        .then(() => held.clear())
      return closing
    },
  }
}

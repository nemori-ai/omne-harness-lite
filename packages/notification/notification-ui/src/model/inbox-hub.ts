import type { NotificationProtocol } from '@omne-harness/notification-protocol'
import { encodeTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { InboxDriver, type Schedule } from './inbox-driver.ts'
import { PreferencesDriver } from './preferences-driver.ts'
import { StandingDriver, type StandingAnswer, type StandingReader } from './standing.ts'

export type InboxHubDeps = Readonly<{
  client: ClientOf<NotificationProtocol>
  schedule?: Schedule
}>

const ABSENT: StandingAnswer = { outcome: 'absent' }

/** One inbox driver, one preferences driver and one reader of standing items per tenant, shared by the page and the count beside its title. */
export class InboxHub {
  readonly #deps: InboxHubDeps
  readonly #drivers = new Map<string, InboxDriver>()
  readonly #preferences = new Map<string, PreferencesDriver>()
  readonly #standing = new Map<string, StandingDriver>()

  constructor(deps: InboxHubDeps) {
    this.#deps = deps
  }

  driver(tenant: TenantId): InboxDriver {
    const key = encodeTenantText(tenant)
    const known = this.#drivers.get(key)
    if (known !== undefined) return known
    const created = new InboxDriver({ ...this.#deps, tenant })
    this.#drivers.set(key, created)
    return created
  }

  preferences(tenant: TenantId): PreferencesDriver {
    const key = encodeTenantText(tenant)
    const known = this.#preferences.get(key)
    if (known !== undefined) return known
    const created = new PreferencesDriver({ client: this.#deps.client, tenant })
    this.#preferences.set(key, created)
    return created
  }

  standing(tenant: TenantId): StandingDriver {
    const key = encodeTenantText(tenant)
    const known = this.#standing.get(key)
    if (known !== undefined) return known
    const created = new StandingDriver(this.#standingReader(tenant))
    this.#standing.set(key, created)
    return created
  }

  #standingReader(tenant: TenantId): StandingReader {
    const ops = this.#deps.client as Readonly<Record<string, unknown>>
    return async () => {
      const list = ops['list-standing']
      if (typeof list !== 'function') return ABSENT
      return (list as (body: unknown) => Promise<StandingAnswer>)({
        tenant,
        recipient: { kind: 'person' },
      })
    }
  }

  dispose(): void {
    for (const driver of [
      ...this.#drivers.values(),
      ...this.#preferences.values(),
      ...this.#standing.values(),
    ])
      driver.dispose()
    this.#drivers.clear()
    this.#preferences.clear()
    this.#standing.clear()
  }
}

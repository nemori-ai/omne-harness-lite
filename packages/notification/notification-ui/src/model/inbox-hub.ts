import type { NotificationProtocol } from '@omne-harness/notification-protocol'
import { encodeTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { InboxDriver, type Schedule } from './inbox-driver.ts'
import { PreferencesDriver } from './preferences-driver.ts'

export type InboxHubDeps = Readonly<{
  client: ClientOf<NotificationProtocol>
  schedule?: Schedule
}>

/** One inbox driver and one preferences driver per tenant, shared by the page and the count beside its title. */
export class InboxHub {
  readonly #deps: InboxHubDeps
  readonly #drivers = new Map<string, InboxDriver>()
  readonly #preferences = new Map<string, PreferencesDriver>()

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

  dispose(): void {
    for (const driver of [...this.#drivers.values(), ...this.#preferences.values()])
      driver.dispose()
    this.#drivers.clear()
    this.#preferences.clear()
  }
}

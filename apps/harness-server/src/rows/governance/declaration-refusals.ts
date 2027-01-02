import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SettingView } from '@omne-harness/settings'
import type { DeclarationRefusal } from '../../entry/permission-declarations.ts'
import { refusalForPerson } from '../../entry/refusal-words.ts'
import { monotonicClock } from '../../shutdown.ts'
import type { HeldAsked } from './category-capabilities.ts'
import type { TenantGovernanceHost } from './tenant-host.ts'

type NamedItems = (
  tenant: TenantId,
  items: readonly SettingView[],
) => Promise<readonly SettingView[]>

const tenantRefOf = (tenant: TenantId) => {
  const encoded = tenantCodec.encode(tenant)
  return encoded.ok ? encoded.value : undefined
}

export type RefusalRead = (
  tenant: TenantId,
  asked: HeldAsked,
) => Promise<DeclarationRefusal | undefined>

/** How long an answer about a publication waits for the governance to take it up. */
const TAKEN_UP_MS = 10_000

export const refusalIn =
  (host: Pick<TenantGovernanceHost, 'settings'>): RefusalRead =>
  async (tenant, asked) => {
    const tenantRef = tenantRefOf(tenant)
    const settings = tenantRef === undefined ? undefined : await host.settings(tenantRef)
    if (settings?.refusalOf === undefined) return undefined
    const late = monotonicClock.after(TAKEN_UP_MS)
    await Promise.race([settings.reconciled?.(), late.promise]).finally(late.cancel)
    return settings.refusalOf(asked)
  }

/** A call permission that is not in force says on its row why, in the place of what it would decide. */
export const withRefusals =
  (host: Pick<TenantGovernanceHost, 'settings'>): NamedItems =>
  async (tenant, items) => {
    const isOut = (item: SettingView) =>
      item.kind === 'permission' && item.effective.kind === 'undeclared'
    const tenantRef = items.some(isOut) ? tenantRefOf(tenant) : undefined
    if (tenantRef === undefined) return items
    const settings = await host.settings(tenantRef)
    return items.map(item => {
      const refusal =
        isOut(item) && item.owner.kind === 'asset' ? settings?.refusalOf?.(item.owner) : undefined
      if (refusal === undefined) return item
      return { ...item, declaration: { ...item.declaration, purpose: refusalForPerson(refusal) } }
    })
  }

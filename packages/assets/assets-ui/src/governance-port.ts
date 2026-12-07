import { readTenantText, type TenantId } from '@omne-harness/public-contract'
import { serviceKey } from '@omne-harness/shell-contract'
import type { ComponentType } from 'react'
import {
  NO_ASSET_ACTIONS,
  type CategoryGovernance,
  type CategorySnapshot,
  type GovernanceModel,
} from './model/governance.ts'

export type CategoryView = CategoryGovernance & Readonly<{ Row: ComponentType<{ rowKey: string }> }>

export type AssetGovernance = Readonly<{
  open: (tenantText: string, category: string) => CategoryView
  /** The independent settings one provider declared, e.g. `plugin:<name>` for the ones a plugin brought. */
  openIndependent: (tenantText: string, providerId: string) => CategoryView
}>

export const assetGovernanceKey = serviceKey<AssetGovernance>('assets.governance')

const UNREADABLE_TENANT: CategorySnapshot = {
  kind: 'unreadable',
  notice: { kind: 'refused', text: '认不出现在登录的是谁，读不了这一类的资产。重新登录再试。' },
}

const nothing = (): void => undefined

const unreadableTenant: CategoryGovernance = {
  subscribe: () => nothing,
  getSnapshot: () => UNREADABLE_TENANT,
  read: nothing,
  set: nothing,
  setValue: nothing,
  setSecret: nothing,
  clear: nothing,
  confirm: nothing,
  retryRow: nothing,
  close: nothing,
  ...NO_ASSET_ACTIONS,
}

export function governancePort(
  governance: GovernanceModel,
  rowOf: (view: CategoryGovernance) => ComponentType<{ rowKey: string }>,
): AssetGovernance {
  const opened = (tenantText: string, open: (tenant: TenantId) => CategoryGovernance) => {
    const tenant = readTenantText(tenantText)
    const view = tenant === undefined ? unreadableTenant : open(tenant)
    return { ...view, Row: rowOf(view) }
  }
  return {
    open: (tenantText, category) => opened(tenantText, tenant => governance.open(tenant, category)),
    openIndependent: (tenantText, providerId) =>
      opened(tenantText, tenant => governance.openIndependent(tenant, providerId)),
  }
}

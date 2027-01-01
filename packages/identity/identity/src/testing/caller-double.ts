import {
  loginStateCodec,
  tenantCodec,
  tenantEquals,
  type AccountId,
  type TenantId,
} from '@omne-harness/legal-identity'
import type { Instant } from '@omne-harness/utc-instant'
import {
  field,
  isLive,
  storeDown,
  type IdentityRecords,
  type Instance,
  type LoginRecord,
  type Unavailable,
} from './records.ts'

const DENIED = Object.freeze({ kind: 'denied' as const })

export type Caller = Readonly<{
  kind: 'caller'
  record: LoginRecord
  account: AccountId
  now: Instant
}>

export function isTenant(value: unknown): value is TenantId {
  return typeof value === 'object' && value !== null && tenantCodec.encode(value as TenantId).ok
}

/** Who calls: a live login, and where it says it acts for a tenant, the one it stands in now. */
export const callerOver =
  (records: IdentityRecords, instance: Instance) =>
  (input: unknown, now: Instant, acting: boolean): Caller | typeof DENIED | Unavailable => {
    const down = storeDown(instance, 'logins')
    if (down !== undefined) return down
    const login = field(input, 'login')
    if (typeof login !== 'object' || login === null) return DENIED
    const encoded = loginStateCodec.encode(login as never)
    if (!encoded.ok) return DENIED
    const record = records.loginsById.get(encoded.value)
    if (record === undefined) return DENIED
    if (!isLive(record, now) && !instance.off.has('initiator-valid')) return DENIED
    if (acting && !instance.off.has('acting-tenant')) {
      const actingTenant = field(input, 'actingTenant')
      if (!isTenant(actingTenant) || !tenantEquals(actingTenant, record.selection)) return DENIED
    }
    return Object.freeze({ kind: 'caller', record, account: record.account, now })
  }

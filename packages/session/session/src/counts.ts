import { sessionKey, tenantKey, type SessionRef, type TenantId } from './scheduling.ts'

/** How often something came in a row: one of these from the first time until it is dropped. */
type Count = { times: number; isUnlisted: boolean }

/** What came in a row, for each session. What is no longer owed is dropped, or it would stay as long as the process. */
export type Counts = Readonly<{
  more(ref: SessionRef): Readonly<Count>
  /** Whether this is still the count of the session: nothing dropped it since. */
  stands(ref: SessionRef, count: Readonly<Count>): boolean
  drop(ref: SessionRef): void
  /** A scan that came round listed only these sessions of the tenant. One that is new since it began may not be among them yet: it is dropped the second time. */
  listed(tenant: TenantId, sessions: ReadonlySet<string>): void
  dropAll(tenant: TenantId): void
}>

const isOf = (tenant: TenantId, key: string): boolean =>
  key.startsWith(`${tenantKey(tenant)}\u0000`)

export function createCounts(): Counts {
  const counted = new Map<string, Count>()
  return {
    more: ref => {
      const key = sessionKey(ref)
      const count = counted.get(key) ?? { times: 0, isUnlisted: false }
      count.times += 1
      counted.set(key, count)
      return count
    },
    stands: (ref, count) => counted.get(sessionKey(ref)) === count,
    drop: ref => void counted.delete(sessionKey(ref)),
    listed: (tenant, sessions) => {
      for (const [key, count] of counted) {
        if (!isOf(tenant, key)) continue
        const isUnlisted = !sessions.has(key)
        if (isUnlisted && count.isUnlisted) counted.delete(key)
        count.isUnlisted = isUnlisted
      }
    },
    dropAll: tenant => {
      for (const key of counted.keys()) if (isOf(tenant, key)) counted.delete(key)
    },
  }
}

/** What the recovery counted, and when it goes: with the Run that is over, and with what the scan finds owed no more. */
export type OwedCounts = Readonly<{
  asked: Counts
  run: Counts
  record: Counts
  over(ref: SessionRef): void
  listed(what: 'run' | 'record', tenant: TenantId, sessions: ReadonlySet<string>): void
  idle(tenant: TenantId): void
}>

export function createOwedCounts(): OwedCounts {
  const [asked, run, record] = [createCounts(), createCounts(), createCounts()]
  const ofRun = [asked, run]
  return {
    asked,
    run,
    record,
    over: ref => ofRun.forEach(each => each.drop(ref)),
    listed: (what, tenant, sessions) =>
      (what === 'run' ? ofRun : [record]).forEach(each => each.listed(tenant, sessions)),
    idle: tenant => [...ofRun, record].forEach(each => each.dropAll(tenant)),
  }
}

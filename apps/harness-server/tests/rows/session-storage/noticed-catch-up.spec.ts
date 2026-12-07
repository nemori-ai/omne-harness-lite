// S-W2-05: 共用域的提交通告到达本进程时赶上目录视图；旧 seq 不覆盖新值。
import { Notices } from '@omne-harness/sqlite-provider'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { catchUpOnNotices } from '../../../src/rows/session-storage/noticed-catch-up.ts'

const storageOf = (): SqlStorage => ({ database: {} }) as unknown as SqlStorage

const tenantDomain = (tenant: string, domain: string) => ({
  scope: { kind: 'tenant' as const, tenant },
  transactionDomain: domain,
})

describe('the catch-up driven by the commit notices', () => {
  it('catches up after a tenant-domain commit and drops an old seq', () => {
    const notices = new Notices(1)
    let rounds = 0
    const stop = catchUpOnNotices(storageOf(), () => void (rounds += 1), notices)
    notices.publish(tenantDomain('tenant-a', 'domain-a'))
    notices.publish(tenantDomain('tenant-a', 'domain-a'))
    expect(rounds).toBe(2)
    // A notice the transport replays out of order must not overwrite what a newer seq settled.
    notices.deliver({ domain: tenantDomain('tenant-a', 'domain-a'), generation: 1, seq: 1 })
    expect(rounds).toBe(2)
    notices.deliver({ domain: tenantDomain('tenant-a', 'domain-a'), generation: 1, seq: 3 })
    expect(rounds).toBe(3)
    stop.close()
  })

  it('leaves the round alone for a domain that is not the tenant', () => {
    const notices = new Notices(1)
    let rounds = 0
    const stop = catchUpOnNotices(storageOf(), () => void (rounds += 1), notices)
    notices.publish({ scope: { kind: 'system' }, transactionDomain: 'domain-s' })
    expect(rounds).toBe(0)
    stop.close()
  })

  it('forgets every merged seq when the domains may have changed wholly', () => {
    const notices = new Notices(1)
    let rounds = 0
    const stop = catchUpOnNotices(storageOf(), () => void (rounds += 1), notices)
    notices.publish(tenantDomain('tenant-a', 'domain-a'))
    notices.publish(tenantDomain('tenant-a', 'domain-a'))
    notices.deliver({ kind: 'resubscribed' })
    // A restarted service numbers its domains from one again: after the resubscription that is news.
    notices.deliver({ domain: tenantDomain('tenant-a', 'domain-a'), generation: 2, seq: 1 })
    expect(rounds).toBe(4)
    stop.close()
  })

  it('does nothing when this storage hands out no notices', () => {
    const stop = catchUpOnNotices({ database: {} } as unknown as SqlStorage, () => {
      throw new Error('a round must not run')
    })
    stop.close()
    expect(true).toBe(true)
  })
})

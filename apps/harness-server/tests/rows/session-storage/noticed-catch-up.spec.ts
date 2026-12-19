// S-W2-05: 共用域的提交通告到达本进程时赶上目录视图；旧 seq 不覆盖新值。
import { Notices } from '@omne-harness/sqlite-provider'
import { sessionDomainOf, slotDomainOf, type SqlStorage } from '@omne-harness/sql-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  catchUpOnNotices,
  keepCaughtUp,
} from '../../../src/rows/session-storage/noticed-catch-up.ts'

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

  it('keeps the seq of each domain of each tenant apart: an old seq of one is news of another', () => {
    const notices = new Notices(1)
    let rounds = 0
    const stop = catchUpOnNotices(storageOf(), () => void (rounds += 1), notices)
    const told = (tenant: string, domain: string, seq: number): void =>
      notices.deliver({ domain: tenantDomain(tenant, domain), generation: 1, seq })
    told('tenant-a', 'domain-a', 5)
    told('tenant-a', 'domain-b', 2)
    told('tenant-b', 'domain-a', 3)
    expect(rounds).toBe(3)
    told('tenant-a', 'domain-a', 4)
    told('tenant-a', 'domain-b', 2)
    told('tenant-b', 'domain-a', 3)
    expect(rounds).toBe(3)
    told('tenant-b', 'domain-a', 4)
    expect(rounds).toBe(4)
    stop.close()
    told('tenant-b', 'domain-a', 9)
    expect(rounds).toBe(4)
  })

  it('leaves the round alone for a commit in the domain of one owner of the tenant: a session of it, a slot of it', () => {
    const notices = new Notices(1)
    let rounds = 0
    const stop = catchUpOnNotices(storageOf(), () => void (rounds += 1), notices)
    notices.publish(tenantDomain('tenant-a', sessionDomainOf('tenant-a', 'ses_1')))
    notices.publish(tenantDomain('tenant-a', slotDomainOf('tenant-a', 'local')))
    notices.publish(tenantDomain('tenant-a', slotDomainOf('tenant-a', 'local-2')))
    expect(rounds).toBe(0)
    notices.publish(tenantDomain('tenant-a', 'domain-a'))
    expect(rounds).toBe(1)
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

  it('requires a storage carrying sqlite-provider units when no explicit notices are passed', () => {
    expect(() =>
      catchUpOnNotices({ database: {} } as unknown as SqlStorage, () => {
        throw new Error('a round must not run')
      }),
    ).toThrow('not made by sqlite-provider')
  })
})

describe('the view kept caught up', () => {
  afterEach(() => vi.useRealTimers())

  /** A round that stays under way until it is let go. */
  function rounds() {
    const open: Array<() => void> = []
    let started = 0
    const round = (): Promise<void> => {
      started += 1
      return new Promise(resolve => open.push(resolve))
    }
    const settle = async (): Promise<void> => {
      open.shift()?.()
      await Promise.resolve()
      await Promise.resolve()
    }
    return { round, settle, started: () => started }
  }

  it('runs a round at each beat and at each notice, and neither after it is closed', async () => {
    vi.useFakeTimers()
    const notices = new Notices(1)
    const { round, settle, started } = rounds()
    const kept = keepCaughtUp(storageOf(), round, 1_000, notices)
    expect(started()).toBe(0)
    vi.advanceTimersByTime(999)
    expect(started()).toBe(0)
    vi.advanceTimersByTime(1)
    expect(started()).toBe(1)
    await settle()
    notices.publish(tenantDomain('tenant-a', 'domain-a'))
    expect(started()).toBe(2)
    await settle()
    kept.close()
    vi.advanceTimersByTime(5_000)
    notices.publish(tenantDomain('tenant-a', 'domain-a'))
    expect(started()).toBe(2)
  })

  it('runs one round at a time, and one more after it for what was asked meanwhile', async () => {
    vi.useFakeTimers()
    const notices = new Notices(1)
    const { round, settle, started } = rounds()
    const kept = keepCaughtUp(storageOf(), round, 1_000, notices)
    notices.publish(tenantDomain('tenant-a', 'domain-a'))
    notices.publish(tenantDomain('tenant-a', 'domain-a'))
    vi.advanceTimersByTime(1_000)
    expect(started()).toBe(1)
    await settle()
    expect(started()).toBe(2)
    await settle()
    expect(started()).toBe(2)
    notices.publish(tenantDomain('tenant-a', 'domain-a'))
    expect(started()).toBe(3)
    kept.close()
  })
})

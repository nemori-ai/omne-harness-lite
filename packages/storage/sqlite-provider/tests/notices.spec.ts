import { describe, expect, it } from 'vitest'
import type { CommitNotice, DomainRef } from '@omne-harness/sql-contract'
import { Notices, storageGeneration } from '../src/notices.ts'

const tenant = (name: string, domain: string): DomainRef => ({
  scope: { kind: 'tenant', tenant: name },
  transactionDomain: domain,
})
const system = (domain: string): DomainRef => ({
  scope: { kind: 'system' },
  transactionDomain: domain,
})

function heard(notices: Notices): CommitNotice[] {
  const seen: CommitNotice[] = []
  notices.subscribe(notice => seen.push(notice))
  return seen
}

describe('the notices of one storage', () => {
  it('numbers what committed per domain, from one, under the generation it was made with', () => {
    const notices = new Notices(7)
    const seen = heard(notices)
    notices.publish(tenant('a', 'd'))
    notices.publish(tenant('a', 'e'))
    notices.publish(tenant('a', 'd'))
    expect(seen).toEqual([
      { domain: tenant('a', 'd'), generation: 7, seq: 1 },
      { domain: tenant('a', 'e'), generation: 7, seq: 1 },
      { domain: tenant('a', 'd'), generation: 7, seq: 2 },
    ])
  })

  it('numbers the same domain name apart for another tenant and for the system scope', () => {
    const notices = new Notices(1)
    const seen = heard(notices)
    notices.publish(tenant('a', 'd'))
    notices.publish(tenant('b', 'd'))
    notices.publish(system('d'))
    notices.publish(tenant('-', 'd'))
    notices.publish(system('d'))
    expect(seen.map(notice => ('seq' in notice ? notice.seq : null))).toEqual([1, 1, 1, 1, 2])
  })

  it('stops telling a subscriber that left, and keeps telling the others when one throws', () => {
    const notices = new Notices(1)
    const first: CommitNotice[] = []
    const leave = notices.subscribe(notice => first.push(notice))
    notices.subscribe(() => {
      throw new Error('a subscriber that fails')
    })
    const last = heard(notices)
    notices.publish(system('d'))
    leave()
    notices.publish(system('d'))
    expect(first).toHaveLength(1)
    expect(last).toHaveLength(2)
  })

  it('passes on a notice it did not number, and says when kept state may be stale', () => {
    const notices = new Notices(1)
    const seen = heard(notices)
    const carried: CommitNotice = { domain: system('d'), generation: 9, seq: 40 }
    notices.deliver(carried)
    notices.resubscribed()
    expect(seen).toEqual([carried, { kind: 'resubscribed' }])
  })

  it('gives each storage made in this process the next generation', () => {
    const before = storageGeneration()
    expect([storageGeneration(), storageGeneration()]).toEqual([before + 1, before + 2])
  })
})

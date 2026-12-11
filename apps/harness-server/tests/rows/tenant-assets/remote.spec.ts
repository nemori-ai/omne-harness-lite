import { describe, expect, it } from 'vitest'
import { remoteFollower } from '../../../src/rows/tenant-assets/remote.ts'

type Revision = Readonly<{ kind: 'domain'; revision: number }> | Readonly<{ kind: 'rejected' }>

function opened(revisions: Revision[]) {
  const synced: number[] = []
  let at = 0
  return {
    synced,
    assets: {
      syncHeld: async () => {
        synced.push(at)
        return 'synced' as const
      },
      domainRevision: async () => revisions[Math.min(at++, revisions.length - 1)] as never,
    },
  }
}

function follower(
  tenants: Readonly<Record<string, readonly ReturnType<typeof opened>['assets'][]>>,
) {
  const told: string[] = []
  const follow = remoteFollower({
    openedOf: async tenant => tenants[tenant] ?? [],
    changed: tenant => told.push(tenant),
  })
  return { follow, told }
}

const at = (revision: number): Revision => ({ kind: 'domain', revision })

describe("another process's commit in a tenant", () => {
  it('reads the holdings again every time, and tells the listeners only when the asset facts moved', async () => {
    const one = opened([at(3), at(3), at(4), at(4)])
    const { follow, told } = follower({ alice: [one.assets] })
    await follow('alice')
    await follow('alice')
    await follow('alice')
    await follow('alice')
    expect(one.synced).toHaveLength(4)
    expect(told).toEqual(['alice', 'alice'])
  })

  it('that moved nothing of the assets (a read that only kept its own bookkeeping) is no change', async () => {
    const one = opened([at(7), at(7), at(7)])
    const { follow, told } = follower({ alice: [one.assets] })
    for (let notice = 0; notice < 3; notice += 1) await follow('alice')
    expect(told).toEqual(['alice'])
  })

  it('is told on when the revision cannot be read: not knowing is no proof nothing changed', async () => {
    const one = opened([at(2), { kind: 'rejected' }, at(2)])
    const { follow, told } = follower({ alice: [one.assets] })
    await follow('alice')
    await follow('alice')
    await follow('alice')
    expect(told).toEqual(['alice', 'alice'])
  })

  it('in a tenant this process holds nothing of is told on, for there is nothing here to compare', async () => {
    const { follow, told } = follower({})
    await follow('bob')
    await follow('bob')
    expect(told).toEqual(['bob', 'bob'])
  })

  it('in one tenant does not count as a change of another', async () => {
    const one = opened([at(1), at(1)])
    const two = opened([at(5), at(6)])
    const { follow, told } = follower({ alice: [one.assets], bob: [two.assets] })
    await follow('alice')
    await follow('bob')
    await follow('alice')
    await follow('bob')
    expect(told).toEqual(['alice', 'bob', 'bob'])
  })
})

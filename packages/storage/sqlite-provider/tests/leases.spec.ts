import { describe, expect, it } from 'vitest'
import { leaseKeyOf, Leases } from '../src/leases.ts'

const session = 'session-unit-1'
const a = { worker: 'worker-2' }
const b = { worker: 'worker-3' }

describe('the leases of transaction domains', () => {
  it('opens a free domain and gives it epoch 1', () => {
    const leases = new Leases()
    expect(leases.open(session, 'worker-2', a)).toEqual({ kind: 'opened', epoch: 1 })
  })

  it('answers held to the same holder asking twice, with the same epoch', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    expect(leases.open(session, 'worker-2', a)).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
  })

  it('answers held to another holder, with the epoch and the one holding it', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    expect(leases.open(session, 'worker-3', b)).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
  })

  it('gives the next opener epoch 2 once the holder let go', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    expect(leases.close(session, a)).toBe(true)
    expect(leases.open(session, 'worker-3', b)).toEqual({ kind: 'opened', epoch: 2 })
  })

  it('keeps the domains of a holder that went away for its owner: another owner is told whose they are', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    leases.open('slot-unit-1', 'worker-2', a)
    leases.drop(a)
    expect(leases.held(session)).toBeUndefined()
    expect(leases.open(session, 'worker-3', b)).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
    const again = { worker: 'worker-2' }
    expect(leases.open(session, 'worker-2', again)).toEqual({ kind: 'opened', epoch: 2 })
    expect(leases.open('slot-unit-1', 'worker-2', again)).toEqual({ kind: 'opened', epoch: 2 })
  })

  it('gives the domains of an owner the assembly no longer runs to whoever asks next', () => {
    const leases = new Leases({ serves: owner => owner !== 'worker-2' })
    leases.open(session, 'worker-2', a)
    leases.drop(a)
    expect(leases.open(session, 'worker-3', b)).toEqual({ kind: 'opened', epoch: 2 })
  })

  it('writes the owner down before it gives the lease, and takes it off when the holder lets go', () => {
    const written: unknown[] = []
    const leases = new Leases({
      book: {
        read: () => new Map(),
        write: (domain, kept) => written.push([domain, kept]),
      },
    })
    leases.open(session, 'worker-2', a)
    expect(written).toEqual([[session, { epoch: 1, owner: 'worker-2' }]])
    leases.open(session, 'worker-3', b)
    expect(written).toHaveLength(1)
    leases.close(session, a)
    expect(written.at(-1)).toEqual([session, { epoch: 1, owner: null }])
  })

  it('reads what was written down: the owner keeps its domain across a new service, and epochs go on', () => {
    const kept = new Map([
      [session, { epoch: 4, owner: 'worker-2' }],
      ['let-go', { epoch: 9, owner: null }],
    ])
    const leases = new Leases({ book: { read: () => kept, write: () => undefined } })
    expect(leases.open(session, 'worker-3', b)).toEqual({
      kind: 'held',
      epoch: 4,
      owner: 'worker-2',
    })
    expect(leases.open(session, 'worker-2', a)).toEqual({ kind: 'opened', epoch: 5 })
    expect(leases.open('let-go', 'worker-3', b)).toEqual({ kind: 'opened', epoch: 10 })
  })

  it('gives no lease it could not write down', () => {
    const leases = new Leases({
      book: {
        read: () => new Map(),
        write: () => {
          throw new Error('disk full')
        },
      },
    })
    expect(leases.open(session, 'worker-2', a)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the owner of the domain could not be written down: disk full',
    })
    expect(leases.held(session)).toBeUndefined()
  })

  it('admits a commit to a leased domain only from its holder, at its epoch', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    expect(leases.admits(session, a, 1)).toBe(true)
    expect(leases.admits(session, a, undefined)).toBe(true)
    expect(leases.admits(session, a, 2)).toBe(false)
    expect(leases.admits(session, b, 1)).toBe(false)
    expect(leases.admits(session, b, undefined)).toBe(false)
  })

  it('refuses the earlier holder once its owner opened the domain again', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    leases.drop(a)
    const again = { worker: 'worker-2' }
    leases.open(session, 'worker-2', again)
    expect(leases.admits(session, a, 1)).toBe(false)
    expect(leases.admits(session, a, undefined)).toBe(false)
    expect(leases.admits(session, again, 2)).toBe(true)
  })

  it('admits a commit that names no epoch to a domain nobody leased, and refuses one that names an epoch', () => {
    const leases = new Leases()
    expect(leases.admits('nobody-leased-this', a, undefined)).toBe(true)
    expect(leases.admits('nobody-leased-this', a, 7)).toBe(false)
    leases.open(session, 'worker-2', a)
    leases.drop(a)
    expect(leases.admits(session, a, 1)).toBe(false)
    expect(leases.admits(session, a, undefined)).toBe(true)
  })

  it('only lets the holder close its own domain', () => {
    const leases = new Leases()
    expect(leases.close(session, a)).toBe(false)
    leases.open(session, 'worker-2', a)
    expect(leases.close(session, b)).toBe(false)
    expect(leases.held(session)).toEqual({ epoch: 1, owner: 'worker-2' })
  })
  it('says whose a domain is and whether it is held now, and claims nothing by being asked', () => {
    const leases = new Leases()
    expect(leases.ownerOf(session)).toBeUndefined()
    leases.open(session, 'worker-2', a)
    expect(leases.ownerOf(session)).toEqual({ owner: 'worker-2', live: true })
    leases.drop(a)
    expect(leases.ownerOf(session)).toEqual({ owner: 'worker-2', live: false })
    expect(leases.open(session, 'worker-2', a)).toEqual({ kind: 'opened', epoch: 2 })
    leases.close(session, a)
    expect(leases.ownerOf(session)).toBeUndefined()
  })

  it('lists what an owner left without letting go, and not what it holds or gave back', () => {
    const leases = new Leases()
    leases.open('left', 'worker-2', a)
    leases.open('given-back', 'worker-2', a)
    leases.open('of-another', 'worker-3', b)
    leases.close('given-back', a)
    expect(leases.leftBy('worker-2')).toEqual([])
    leases.drop(a)
    leases.drop(b)
    expect(leases.leftBy('worker-2')).toEqual(['left'])
    leases.open('left', 'worker-2', a)
    expect(leases.leftBy('worker-2')).toEqual([])
  })

  it('drops only what the holder that went away held', () => {
    const leases = new Leases()
    leases.open('of-a', 'worker-2', a)
    leases.open('of-b', 'worker-3', b)
    leases.drop(a)
    expect(leases.held('of-a')).toBeUndefined()
    expect(leases.held('of-b')).toEqual({ epoch: 1, owner: 'worker-3' })
  })

  it('gives a domain that moves to another owner once its owner does not hold it: the next epoch, and whose it was', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    expect(leases.open(session, 'worker-3', b, true)).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
    leases.drop(a)
    expect(leases.open(session, 'worker-3', b, true)).toEqual({
      kind: 'opened',
      epoch: 2,
      took: 'worker-2',
    })
    expect(leases.held(session)).toEqual({ epoch: 2, owner: 'worker-3' })
    expect(leases.ownerOf(session)).toEqual({ owner: 'worker-3', live: true })
    expect(leases.admits(session, a, 1)).toBe(false)
    expect(leases.admits(session, b, 2)).toBe(true)
  })

  it('says it took a domain from nobody when its owner let it go, opened it first, or asks again itself', () => {
    const leases = new Leases()
    expect(leases.open(session, 'worker-2', a, true)).toEqual({ kind: 'opened', epoch: 1 })
    leases.drop(a)
    expect(leases.open(session, 'worker-2', a, true)).toEqual({ kind: 'opened', epoch: 2 })
    leases.close(session, a)
    expect(leases.open(session, 'worker-3', b, true)).toEqual({ kind: 'opened', epoch: 3 })
  })

  it('writes a domain it gave to another owner down under the new owner before it gives it', () => {
    const written: unknown[] = []
    const leases = new Leases({
      book: {
        read: () => new Map([[session, { epoch: 4, owner: 'worker-2' }]]),
        write: (domain, kept) => {
          written.push([domain, kept])
          if (written.length === 2) throw new Error('disk full')
        },
      },
    })
    leases.open('elsewhere', 'worker-2', a)
    written.length = 0
    expect(leases.open(session, 'worker-3', b, true)).toMatchObject({ kind: 'opened', epoch: 5 })
    expect(written).toEqual([[session, { epoch: 5, owner: 'worker-3' }]])
    leases.drop(b)
    expect(leases.open(session, 'worker-2', a, true)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the owner of the domain could not be written down: disk full',
    })
    expect(leases.ownerOf(session)).toEqual({ owner: 'worker-3', live: false })
  })

  it('remembers every owner a domain was given to, by name, and forgets none when it is let go', () => {
    const leases = new Leases()
    expect(leases.holders(session)).toEqual([])
    leases.open(session, 'worker-3', b)
    leases.open(session, 'worker-2', a)
    expect(leases.holders(session)).toEqual(['worker-3'])
    leases.drop(b)
    leases.open(session, 'worker-2', a, true)
    expect(leases.holders(session)).toEqual(['worker-2', 'worker-3'])
    leases.close(session, a)
    leases.open(session, 'worker-2', a)
    expect(leases.holders(session)).toEqual(['worker-2', 'worker-3'])
    expect(leases.holders('another')).toEqual([])
  })

  it('knows the owners a domain had before this service: what the book kept, and whose it is now', () => {
    const leases = new Leases({
      book: {
        read: () =>
          new Map([
            [session, { epoch: 4, owner: 'worker-2' }],
            ['let-go', { epoch: 2, owner: null }],
          ]),
        write: () => undefined,
        holders: () =>
          new Map([
            [session, ['worker-4']],
            ['let-go', ['worker-3']],
          ]),
      },
    })
    expect(leases.holders(session)).toEqual(['worker-2', 'worker-4'])
    expect(leases.holders('let-go')).toEqual(['worker-3'])
  })

  it('gives a domain back to a name when its holder says so: that owner keeps it, and the holder holds it no more', () => {
    const written: unknown[] = []
    const leases = new Leases({
      book: { read: () => new Map(), write: (domain, kept) => written.push([domain, kept]) },
    })
    leases.open(session, 'worker-2', a)
    leases.drop(a)
    leases.open(session, 'worker-3', b, true)
    expect(leases.close(session, a, 'worker-2')).toBe(false)
    expect(leases.close(session, b, 'worker-2')).toBe(true)
    expect(written.at(-1)).toEqual([session, { epoch: 2, owner: 'worker-2' }])
    expect(leases.ownerOf(session)).toEqual({ owner: 'worker-2', live: false })
    expect(leases.open(session, 'worker-4', {})).toEqual({
      kind: 'held',
      epoch: 2,
      owner: 'worker-2',
    })
    expect(leases.open(session, 'worker-2', a)).toEqual({ kind: 'opened', epoch: 3 })
  })

  it('names a lease by its tenant, or by the system scope, and its domain', () => {
    expect(leaseKeyOf({ kind: 'tenant', tenant: 'tenant-1' }, 'session/s1')).toBe(
      'tenant-1/session/s1',
    )
    expect(leaseKeyOf({ kind: 'system' }, 'identity')).toBe('system/identity')
  })

  it('stands: the holder itself is told it holds, another is told who does, a free domain is claimed', () => {
    const leases = new Leases()
    expect(leases.stand(session, 'worker-2', a)).toEqual({ kind: 'opened', epoch: 1 })
    expect(leases.stand(session, 'worker-2', a)).toEqual({ kind: 'opened', epoch: 1 })
    expect(leases.stand(session, 'worker-3', b)).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
    expect(leases.stand(session, 'worker-3', b, true)).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
  })

  it('stands on a domain kept for an owner that went away: held, unless it may move, then the next epoch', () => {
    const leases = new Leases()
    leases.stand(session, 'worker-2', a)
    leases.drop(a)
    expect(leases.stand(session, 'worker-3', b)).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
    expect(leases.stand(session, 'worker-3', b, true)).toMatchObject({ kind: 'opened', epoch: 2 })
    const back = { worker: 'worker-2' }
    expect(leases.stand(session, 'worker-2', back, true)).toEqual({
      kind: 'held',
      epoch: 2,
      owner: 'worker-3',
    })
    expect(leases.admits(session, b, 2)).toBe(true)
    expect(leases.admits(session, back, 1)).toBe(false)
  })
})

describe('a domain moved from an owner that left', () => {
  const kept = {
    read: () => new Map([[session, { epoch: 2, owner: 'worker-2' }]]),
    write: () => undefined,
  }

  it('stays with an owner that has not come to this service since it started, and moves once it came and went', () => {
    const leases = new Leases({ book: kept })
    expect(leases.open(session, 'worker-3', b, true)).toEqual({
      kind: 'held',
      epoch: 2,
      owner: 'worker-2',
    })
    leases.open('elsewhere', 'worker-2', a)
    leases.drop(a)
    expect(leases.open(session, 'worker-3', b, true)).toEqual({
      kind: 'opened',
      epoch: 3,
      took: 'worker-2',
    })
  })
})

describe('a domain that is only a lock, after the service started again', () => {
  const lock = 'tenant-a/unit/tenant'
  const kept = (owner: string) => ({
    read: () => new Map([[lock, { epoch: 3, owner }]]),
    write: () => undefined,
  })

  it('is taken by the first that asks while its owner has not come since the start, and kept while it has', () => {
    const fresh = new Leases({ book: kept('worker-3'), lock: domain => domain === lock })
    expect(fresh.open(lock, 'worker-1', a)).toEqual({ kind: 'opened', epoch: 4 })
    const back = new Leases({ book: kept('worker-3'), lock: domain => domain === lock })
    back.open('tenant-a/slot/local-3', 'worker-3', b)
    expect(back.open(lock, 'worker-1', a)).toEqual({ kind: 'held', epoch: 3, owner: 'worker-3' })
  })

  it('is no lock for a domain the rule does not name: an owner that has not come keeps it', () => {
    const leases = new Leases({ book: kept('worker-3'), lock: () => false })
    expect(leases.open(lock, 'worker-1', a)).toEqual({ kind: 'held', epoch: 3, owner: 'worker-3' })
  })
})

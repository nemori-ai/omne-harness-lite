// The decisions of a worker's unit storage, over a service and a local provider that only answer and record.
import type {
  CommitOptions,
  DomainRef,
  HoldAnswer,
  SqlStorage,
  StorageNotices,
} from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { leaseKeyOf } from '../src/leases.ts'
import { tick } from './gate.ts'
import { attachNotices, noticesOf } from '../src/notices.ts'
import type { ServiceStorage } from '../src/service.ts'
import { unitStorage, UNIT_HELD_ELSEWHERE, type LocalUnits } from '../src/unit-storage.ts'

const TENANT = { kind: 'tenant', tenant: 'tenant-a' } as const
const SYSTEM = { kind: 'system' } as const
const UNIT: DomainRef = { scope: TENANT, transactionDomain: 'session/tenant-a/one' }
const SHARED: DomainRef = { scope: TENANT, transactionDomain: 'tenant/tenant-a' }
const OF_SYSTEM: DomainRef = { scope: SYSTEM, transactionDomain: 'session/tenant-a/one' }
const KEY = leaseKeyOf(UNIT.scope, UNIT.transactionDomain)
const OPENED: HoldAnswer = { kind: 'opened', epoch: 4 }
const ELSEWHERE: HoldAnswer = { kind: 'held', epoch: 4, owner: 'worker-2' }
const AWAY: HoldAnswer = { kind: 'unavailable', diagnostic: 'storage_service_gone' }

type Script = {
  hold: HoldAnswer | Promise<HoldAnswer>
  holding: number | undefined
  locked: boolean
  opened: Readonly<{ kind: string; diagnostic?: string }>
  synced: Readonly<{ kind: string; diagnostic?: string }>
}

function world(script: Partial<Script> = {}) {
  const now: Script = {
    hold: OPENED,
    holding: undefined,
    locked: false,
    opened: { kind: 'ready' },
    synced: { kind: 'synced' },
    ...script,
  }
  const calls: string[] = []
  const seen: unknown[] = []
  const answering = (where: string) =>
    ({
      database: {},
      registerCombination: (input: unknown) => (
        calls.push(`${where}.register`),
        seen.push(input),
        `${where}.registered`
      ),
      commit: (input: unknown, options: unknown) => (
        calls.push(`${where}.commit`),
        seen.push(options),
        `${where}.committed`
      ),
      query: () => (calls.push(`${where}.query`), `${where}.queried`),
      read: () => (calls.push(`${where}.read`), `${where}.read`),
    }) as unknown as SqlStorage
  const service = {
    ...answering('service'),
    hold: (key: string) => (calls.push(`hold:${key}`), Promise.resolve(now.hold)),
    holding: () => now.holding,
    ownerOf: () => (calls.push('ownerOf'), Promise.resolve(null)),
    release: (key: string) => (calls.push(`release:${key}`), Promise.resolve(true)),
  } as unknown as ServiceStorage
  const local = {
    storage: answering('local'),
    sync: () => (calls.push('sync'), Promise.resolve(now.synced)),
    locked: () => now.locked,
    open: (domain: string) => (calls.push(`open:${domain}`), Promise.resolve(now.opened)),
    release: () => Promise.resolve(true),
    fileOf: () => undefined,
  } as unknown as LocalUnits
  return {
    now,
    calls,
    seen,
    service,
    local,
    storage: unitStorage({ local, service, peer: () => undefined }),
  }
}

const identityOf = (domain: DomainRef) =>
  ({ ...domain, operation: 'op', protocolVersion: '1', operationKey: 'k' }) as never
const commitTo = (domain: DomainRef) => ({ identity: identityOf(domain) }) as never
const registerIn = (domain: DomainRef) => ({ ...domain, combinationVersion: 'v' }) as never

describe('claiming a unit', () => {
  it('takes the lease from the service, then opens the domain here, and answers the lease', async () => {
    const w = world()
    expect(await w.storage.holdDomain(UNIT)).toEqual(OPENED)
    expect(w.calls).toEqual([`hold:${KEY}`, `open:${UNIT.transactionDomain}`])
    const fresh = world({ opened: { kind: 'absent' } })
    expect(await fresh.storage.holdDomain(UNIT)).toEqual(OPENED)
  })

  it('opens nothing here when the service does not give the lease, and answers what the service said', async () => {
    for (const refused of [ELSEWHERE, AWAY]) {
      const w = world({ hold: refused })
      expect(await w.storage.holdDomain(UNIT)).toEqual(refused)
      expect(w.calls).toEqual([`hold:${KEY}`])
    }
  })

  it('says the unit is unavailable when its domain does not open here, by the reason or the kind of the refusal', async () => {
    const named = world({ opened: { kind: 'refused', diagnostic: 'locked by another' } })
    expect(await named.storage.holdDomain(UNIT)).toEqual({
      kind: 'unavailable',
      diagnostic: 'locked by another',
    })
    const bare = world({ opened: { kind: 'quarantined' } })
    expect(await bare.storage.holdDomain(UNIT)).toEqual({
      kind: 'unavailable',
      diagnostic: 'unit_quarantined',
    })
  })

  it('gives back the lease it just took when the domain does not open here, and keeps one it already had', async () => {
    const refused = { kind: 'refused', diagnostic: 'worker_unavailable' }
    const taken = world({ opened: refused })
    await taken.storage.holdDomain(UNIT)
    expect(taken.calls).toContain(`release:${KEY}`)
    const kept = world()
    await kept.storage.holdDomain(UNIT)
    kept.now.opened = refused
    await kept.storage.holdDomain(UNIT)
    expect(kept.calls).not.toContain(`release:${KEY}`)
  })

  it('answers a read of the unit while it is asked whether it may go, and lets it go on that answer', async () => {
    const { service, local, calls } = world({ holding: 4, locked: true })
    const left = { value: false }
    let idled: (domain: string, scope: DomainRef['scope']) => void = () => undefined
    const storage = unitStorage({
      local: {
        ...local,
        locked: () => !left.value,
        idle: listener => void (idled = listener),
        rest: async () => (left.value = true),
      },
      service,
      peer: () => undefined,
    })
    const gone: DomainRef[] = []
    storage.letGo({
      may: async domain => {
        const ask = { domain, requestKey: 'r' } as never
        const answers = [await storage.read(ask), await storage.read(ask)]
        return answers.every(answer => (answer as unknown) === 'local.read')
      },
      gone: domain => void gone.push(domain),
    })
    idled(UNIT.transactionDomain, UNIT.scope)
    await tick()
    expect(calls).toEqual(['local.read', 'local.read', `release:${KEY}`])
    expect(gone).toEqual([UNIT])
  })

  it('claims nothing for a read that comes while the unit leaves: it waits, then says nobody holds it', async () => {
    const { now, service, local, calls } = world({ holding: 4, locked: true })
    let finish!: (rested: boolean) => void
    let idled: (domain: string, scope: DomainRef['scope']) => void = () => undefined
    const storage = unitStorage({
      local: {
        ...local,
        idle: listener => void (idled = listener),
        rest: () => new Promise<boolean>(resolve => (finish = resolve)),
      },
      service: {
        ...service,
        release: async key => (calls.push(`release:${key}`), (now.holding = undefined), true),
      } as ServiceStorage,
      peer: () => undefined,
    })
    storage.letGo({ may: async () => true, gone: () => undefined })
    idled(UNIT.transactionDomain, UNIT.scope)
    await tick()
    const read = storage.read({ domain: UNIT, requestKey: 'r' } as never)
    await tick()
    expect(calls).toEqual([])
    now.locked = false
    finish(true)
    expect(await read).toMatchObject({ kind: 'unavailable', diagnostic: 'unit_not_held' })
    expect(calls).toEqual([`release:${KEY}`, 'ownerOf'])
  })

  it('still holds a unit it meant to let go when the ledger could not take it back', async () => {
    const { now, service, local, calls } = world()
    let idled: (domain: string, scope: DomainRef['scope']) => void = () => undefined
    const storage = unitStorage({
      local: { ...local, idle: listener => void (idled = listener), rest: async () => true },
      service: {
        ...service,
        release: async () => ((now.holding = undefined), false),
      } as ServiceStorage,
      peer: () => undefined,
    })
    const gone: DomainRef[] = []
    storage.letGo({ may: async () => true, gone: domain => void gone.push(domain) })
    await storage.holdDomain(UNIT)
    now.holding = 4
    idled(UNIT.transactionDomain, UNIT.scope)
    await tick()
    expect([gone, now.holding]).toEqual([[], undefined])
    expect(await storage.read({ domain: UNIT, requestKey: 'r' } as never)).toBe('local.read')
    expect(calls).not.toContain('ownerOf')
  })

  it('answers at once, asking nobody, only while it has both the lock and the lease', async () => {
    const both = world({ locked: true, holding: 7 })
    expect(await both.storage.holdDomain(UNIT)).toEqual({ kind: 'opened', epoch: 7 })
    expect(both.calls).toEqual([])
    for (const half of [{ locked: true }, { holding: 7 }]) {
      const w = world(half)
      expect(await w.storage.holdDomain(UNIT)).toEqual(OPENED)
      expect(w.calls).toEqual([`hold:${KEY}`, `open:${UNIT.transactionDomain}`])
    }
  })

  it('asks the service once for callers that come while a claim is under way, and again after it settled', async () => {
    const gate = Promise.withResolvers<HoldAnswer>()
    const w = world({ hold: gate.promise })
    const first = w.storage.holdDomain(UNIT)
    const second = w.storage.holdDomain(UNIT)
    gate.resolve(OPENED)
    expect(await Promise.all([first, second])).toEqual([OPENED, OPENED])
    expect(w.calls.filter(call => call.startsWith('hold:'))).toHaveLength(1)
    await w.storage.holdDomain(UNIT)
    expect(w.calls.filter(call => call.startsWith('hold:'))).toHaveLength(2)
  })

  it('leaves a domain that is no unit to the service: one others read, or one of the system', async () => {
    for (const domain of [SHARED, OF_SYSTEM]) {
      const w = world({ locked: true, holding: 7 })
      expect(await w.storage.holdDomain(domain)).toEqual(OPENED)
      expect(w.calls).toEqual([`hold:${leaseKeyOf(domain.scope, domain.transactionDomain)}`])
    }
  })
})

describe('where each operation of a worker goes', () => {
  it('sends the four operations of a unit it holds to its own provider, and the epoch stays behind', async () => {
    const w = world({ locked: true, holding: 7 })
    const options = { epoch: 7, deadlineMs: 5 } as unknown as CommitOptions
    expect(await w.storage.registerCombination(registerIn(UNIT))).toBe('local.registered')
    expect(await w.storage.commit(commitTo(UNIT), options)).toBe('local.committed')
    expect(await w.storage.commit(commitTo(UNIT))).toBe('local.committed')
    const plain = { deadlineMs: 5 } as unknown as CommitOptions
    expect(await w.storage.commit(commitTo(UNIT), plain)).toBe('local.committed')
    expect(await w.storage.query(identityOf(UNIT))).toBe('local.queried')
    expect(await w.storage.read({ domain: UNIT, requestKey: 'r' } as never)).toBe('local.read')
    expect(w.calls).toEqual([
      'local.register',
      'local.commit',
      'local.commit',
      'local.commit',
      'local.query',
      'local.read',
    ])
    expect(w.seen.slice(1)).toEqual([{ deadlineMs: 5 }, undefined, plain])
    expect(w.seen[3]).toBe(plain)
  })

  it('answers unknown, by why the unit is not its own, to a write or a query of a unit it does not get', async () => {
    for (const [refused, why] of [
      [ELSEWHERE, UNIT_HELD_ELSEWHERE],
      [AWAY, 'storage_service_gone'],
    ] as const) {
      const w = world({ hold: refused })
      expect(await w.storage.commit(commitTo(UNIT))).toEqual({
        kind: 'unknown',
        identity: identityOf(UNIT),
        diagnostic: why,
      })
      expect(await w.storage.query(identityOf(UNIT))).toMatchObject({
        kind: 'unknown',
        diagnostic: why,
      })
      expect(await w.storage.registerCombination(registerIn(UNIT))).toMatchObject({
        kind: 'unknown',
        diagnostic: why,
      })
      expect(w.calls.filter(call => call.startsWith('local.'))).toEqual([])
    }
  })

  it('sends the four operations of a domain that is no unit to the service', async () => {
    const w = world({ locked: true, holding: 7 })
    expect(await w.storage.registerCombination(registerIn(SHARED))).toBe('service.registered')
    expect(await w.storage.commit(commitTo(SHARED))).toBe('service.committed')
    expect(await w.storage.query(identityOf(SHARED))).toBe('service.queried')
    expect(await w.storage.read({ domain: SHARED, requestKey: 'r' } as never)).toBe('service.read')
    expect(w.calls).toEqual(['service.register', 'service.commit', 'service.query', 'service.read'])
  })

  it('reads a unit here while this process has it or its lock, not one another took since, and asks who holds it otherwise', async () => {
    const taken = world()
    await taken.storage.holdDomain(UNIT)
    const read = () => taken.storage.read({ domain: UNIT, requestKey: 'r' } as never)
    expect(await read()).toBe('local.read')
    taken.now.hold = ELSEWHERE
    expect([await read(), await read()]).toMatchObject([
      { diagnostic: 'unit_not_held' },
      { diagnostic: 'unit_not_held' },
    ])
    expect(taken.calls.filter(call => call.startsWith('hold:'))).toHaveLength(3)
    const locked = world({ locked: true })
    expect(await locked.storage.read({ domain: UNIT, requestKey: 'r' } as never)).toBe('local.read')
    const neither = world()
    expect(await neither.storage.read({ domain: UNIT, requestKey: 'r' } as never)).toEqual({
      kind: 'unavailable',
      requestKey: 'r',
      reason: 'domain_unavailable',
      diagnostic: 'unit_not_held',
    })
    expect(neither.calls).toEqual(['ownerOf'])
  })
})

describe('a write that leaves for a system domain', () => {
  it('waits until what this worker keeps is on disk, and goes to the service then', async () => {
    const w = world()
    expect(await w.storage.commit(commitTo(OF_SYSTEM))).toBe('service.committed')
    expect(await w.storage.registerCombination(registerIn(OF_SYSTEM))).toBe('service.registered')
    expect(w.calls).toEqual(['sync', 'service.commit', 'sync', 'service.register'])
  })

  it('does not leave, and answers unknown with the reason, when that is not on disk', async () => {
    const w = world({ synced: { kind: 'unavailable', diagnostic: 'disk full' } })
    expect(await w.storage.commit(commitTo(OF_SYSTEM))).toEqual({
      kind: 'unknown',
      identity: identityOf(OF_SYSTEM),
      diagnostic: 'disk full',
    })
    expect(await w.storage.registerCombination(registerIn(OF_SYSTEM))).toMatchObject({
      kind: 'unknown',
      diagnostic: 'disk full',
    })
    expect(w.calls).toEqual(['sync', 'sync'])
  })

  it('does not wait for a write to a domain of a tenant', async () => {
    const w = world({ synced: { kind: 'unavailable', diagnostic: 'disk full' } })
    expect(await w.storage.commit(commitTo(SHARED))).toBe('service.committed')
    expect(w.calls).toEqual(['service.commit'])
  })
})

describe('what a worker passes on', () => {
  it('lets a unit go through the service, with the answer of the service', async () => {
    const w = world()
    expect(await w.storage.release(KEY)).toBe(true)
    expect(w.calls).toEqual([`release:${KEY}`])
  })

  it('tells a subscriber from whichever side has notices, and from neither without failing', () => {
    const subscribed: string[] = []
    const noticesAs = (name: string): StorageNotices => ({
      subscribe: () => {
        subscribed.push(name)
        return () => void subscribed.push(`${name} left`)
      },
    })
    const bare = world()
    const none = noticesOf(bare.storage)?.subscribe(() => undefined)
    expect(() => none?.()).not.toThrow()
    for (const side of ['local', 'service'] as const) {
      const w = world()
      attachNotices(side === 'local' ? w.local.storage : w.service, noticesAs(side))
      const leave = noticesOf(
        unitStorage({ local: w.local, service: w.service, peer: () => undefined }),
      )?.subscribe(() => undefined)
      leave?.()
    }
    expect(subscribed).toEqual(['local', 'local left', 'service', 'service left'])
  })
})

describe('a session unit whose writer idled out', () => {
  function idling(script: Partial<Script> = {}) {
    const made = world({ holding: 4, ...script })
    let idle: ((domain: string, scope: DomainRef['scope']) => void) | undefined
    const rested: string[] = []
    const local = {
      ...made.local,
      idle: (listener: typeof idle) => {
        idle = listener
      },
      rest: async (domain: string) => (rested.push(domain), true),
    } as unknown as LocalUnits
    const storage = unitStorage({ local, service: made.service, peer: () => undefined })
    const told: string[] = []
    const goer = (may: boolean) =>
      storage.letGo({
        may: async domain => (told.push(`may ${domain.transactionDomain}`), may),
        gone: domain => void told.push(`gone ${domain.transactionDomain}`),
      })
    const fire = (domain: DomainRef) => idle?.(domain.transactionDomain, domain.scope)
    return { ...made, storage, told, rested, goer, fire }
  }
  const settle = () => tick(5)

  it('is let go once its holder says it may: the writer leaves, then the lease, then the holder hears it went', async () => {
    const w = idling()
    w.goer(true)
    w.fire(UNIT)
    await settle()
    expect([w.told, w.rested, w.calls.filter(call => call.startsWith('release'))]).toEqual([
      [`may ${UNIT.transactionDomain}`, `gone ${UNIT.transactionDomain}`],
      [UNIT.transactionDomain],
      [`release:${KEY}`],
    ])
  })

  it('keeps its lease when its holder says it may not, and only its writer leaves', async () => {
    const w = idling()
    w.goer(false)
    w.fire(UNIT)
    await settle()
    expect([w.told, w.rested, w.calls.filter(call => call.startsWith('release'))]).toEqual([
      [`may ${UNIT.transactionDomain}`],
      [UNIT.transactionDomain],
      [],
    ])
  })

  it('asks once while it is being let go, makes a claim wait until it went, and asks nobody who left', async () => {
    const w = idling()
    const leave = w.goer(true)
    w.fire(UNIT)
    w.fire(UNIT)
    const claimed = w.storage.holdDomain(UNIT)
    await settle()
    expect(await claimed).toEqual(OPENED)
    expect(w.told).toEqual([`may ${UNIT.transactionDomain}`, `gone ${UNIT.transactionDomain}`])
    expect(w.calls).toEqual([`release:${KEY}`, `hold:${KEY}`, `open:${UNIT.transactionDomain}`])
    leave()
    w.fire(UNIT)
    await settle()
    expect(w.told).toHaveLength(2)
  })

  it('claims nothing again for a read of a unit it let go', async () => {
    const w = idling()
    await w.storage.holdDomain(UNIT)
    w.goer(true)
    w.fire(UNIT)
    await settle()
    w.calls.length = 0
    expect(await w.storage.read({ domain: UNIT, requestKey: 'r' } as never)).toMatchObject({
      diagnostic: 'unit_not_held',
    })
    expect(w.calls).toEqual(['ownerOf'])
  })

  it('only rests the writer of a domain that is no session, or when nobody registered to let units go', async () => {
    const slot: DomainRef = { scope: TENANT, transactionDomain: 'slot/tenant-a/local' }
    const w = idling()
    w.fire(UNIT)
    w.goer(true)
    w.fire(slot)
    await settle()
    expect([w.told, w.rested, w.calls.filter(call => call.startsWith('release'))]).toEqual([
      [],
      [UNIT.transactionDomain, slot.transactionDomain],
      [],
    ])
  })
})

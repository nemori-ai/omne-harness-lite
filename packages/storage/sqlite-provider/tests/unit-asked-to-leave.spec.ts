// A unit asked to leave now, before it idles out: the answers of the holder in each state it can be asked in.
import type { DomainRef, HoldAnswer, SqlStorage } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import type { ServiceStorage } from '../src/service.ts'
import { unitClaims, type LocalUnits, type UnitClaims } from '../src/unit-claims.ts'
import { tick } from './gate.ts'

const UNIT: DomainRef = {
  scope: { kind: 'tenant', tenant: 'tenant-a' },
  transactionDomain: 'session/tenant-a/one',
}

function holder(
  over: Readonly<{
    may?: (claims: UnitClaims) => Promise<boolean>
    stays?: boolean
    rests?: () => Promise<boolean>
    releases?: boolean
    /** How often the domain opens before it does not. */
    opens?: number
  }> = {},
) {
  const calls: string[] = []
  let epoch: number | undefined
  let locked = false
  let opened = 0
  let idled: (domain: string, scope: DomainRef['scope']) => void = () => undefined
  const service = {
    hold: async (): Promise<HoldAnswer> => {
      calls.push('claim')
      epoch = (epoch ?? 0) + 1
      return { kind: 'opened', epoch }
    },
    holding: () => epoch,
    release: async () => {
      calls.push('release')
      if (over.releases === false) return false
      epoch = undefined
      return true
    },
  } as unknown as ServiceStorage
  const local = {
    storage: {} as SqlStorage,
    locked: () => locked,
    open: async () => {
      calls.push('open')
      opened += 1
      if (opened > (over.opens ?? Infinity)) return { kind: 'quarantined' }
      locked = true
      return { kind: 'ready' }
    },
    idle: (listener: typeof idled) => void (idled = listener),
    rest: async () => {
      calls.push('rest')
      const rested = await (over.rests?.() ?? Promise.resolve(true))
      if (rested) locked = false
      return rested
    },
  } as unknown as LocalUnits
  const claims = unitClaims(local, service)
  const gone: DomainRef[] = []
  const answerable = () =>
    claims.letGo({
      may: async () => (calls.push('may'), (await over.may?.(claims)) ?? true),
      ...(over.stays === undefined ? {} : { staysWhenIdle: () => over.stays === true }),
      gone: domain => void gone.push(domain),
    })
  return {
    calls,
    gone,
    claims,
    answerable,
    idle: () => idled(UNIT.transactionDomain, UNIT.scope),
    held: () => epoch !== undefined,
  }
}

async function holding(over: Parameters<typeof holder>[0] = {}) {
  const w = holder(over)
  w.answerable()
  await w.claims.hold(UNIT)
  w.calls.length = 0
  return w
}

describe('a unit asked to leave', () => {
  it('leaves at once when its work ended: the writer first, then the lease, and says so', async () => {
    const w = await holding()
    expect(await w.claims.leaveNow(UNIT)).toBe(true)
    expect(w.calls).toEqual(['may', 'rest', 'release'])
    expect([w.gone, w.held()]).toEqual([[UNIT], false])
  })

  it('stays with work under way, and nothing of it is touched, not even its writer', async () => {
    const w = await holding({ may: async () => false })
    expect(await w.claims.leaveNow(UNIT)).toBe(false)
    expect(w.calls).toEqual(['may'])
    expect([w.gone, w.held()]).toEqual([[], true])
  })

  it('stays when whether it has work cannot be told, when its writer is in use, and when the ledger does not take it back', async () => {
    const unread = await holding({ may: () => Promise.reject(new Error('unread')) })
    const busy = await holding({ rests: async () => false })
    const refused = await holding({ releases: false })
    for (const w of [unread, busy, refused]) {
      expect(await w.claims.leaveNow(UNIT)).toBe(false)
      expect(w.gone).toEqual([])
      expect(w.held()).toBe(true)
    }
  })

  it('is read to answer whether it may go, also when its writer had idled out: it is opened for that and rests again', async () => {
    const answers: boolean[] = [false, true]
    const w = await holding({
      may: async claims => (await claims.readsHere(UNIT)) && answers.shift() === true,
    })
    // A unit that stayed when it idled: held, with its writer gone.
    w.idle()
    await tick()
    expect([w.calls, w.held()]).toEqual([['may', 'rest'], true])
    w.calls.length = 0
    expect(await w.claims.leaveNow(UNIT)).toBe(true)
    expect(w.calls).toEqual(['may', 'open', 'rest', 'release'])
  })

  it('stays when it had idled out and does not open again to be read', async () => {
    let asked = 0
    const w = await holding({
      may: async claims => (asked += 1) > 1 && claims.readsHere(UNIT),
      opens: 1,
    })
    w.idle()
    await tick()
    expect(await w.claims.leaveNow(UNIT)).toBe(false)
    expect([asked, w.held()]).toEqual([2, true])
  })

  it('a unit somebody wants kept only rests when it idles, and leaves all the same when it is asked to', async () => {
    const kept = await holding({ stays: true })
    kept.idle()
    await tick()
    expect([kept.calls, kept.held()]).toEqual([['rest'], true])
    expect(await kept.claims.leaveNow(UNIT)).toBe(true)
    expect(kept.held()).toBe(false)

    const free = await holding({ stays: false })
    free.idle()
    await tick()
    expect([free.calls, free.held()]).toEqual([['may', 'rest', 'release'], false])
  })

  it('is gone already where this process does not hold it, and nobody is asked', async () => {
    const w = holder()
    w.answerable()
    expect(await w.claims.leaveNow(UNIT)).toBe(true)
    expect(w.calls).toEqual([])
  })

  it('stays while nobody can say whether its work ended', async () => {
    const w = holder()
    await w.claims.hold(UNIT)
    expect(await w.claims.leaveNow(UNIT)).toBe(false)
    expect(w.held()).toBe(true)
  })

  it('waits for a claim under way, and lets go of what that claim took', async () => {
    const w = holder()
    w.answerable()
    const claimed = w.claims.hold(UNIT)
    expect(await w.claims.leaveNow(UNIT)).toBe(true)
    expect((await claimed).kind).toBe('opened')
    expect(w.held()).toBe(false)
  })

  it('goes once with the idling that is under way: one release, and both are answered', async () => {
    const gate = Promise.withResolvers<boolean>()
    const w = await holding({ rests: () => gate.promise })
    w.idle()
    const asked = w.claims.leaveNow(UNIT)
    await tick()
    gate.resolve(true)
    expect(await asked).toBe(true)
    expect(w.calls).toEqual(['may', 'rest', 'release'])
    expect(w.gone).toEqual([UNIT])
  })

  it('is asked again on its own account when the idling under way ended in staying', async () => {
    let answers = 0
    const w = await holding({ may: async () => (answers += 1) > 1 })
    w.idle()
    expect(await w.claims.leaveNow(UNIT)).toBe(true)
    expect(answers).toBe(2)
  })

  it('is claimed again by the next use here, which waits until it left', async () => {
    const gate = Promise.withResolvers<boolean>()
    const w = await holding({ rests: () => gate.promise })
    const asked = w.claims.leaveNow(UNIT)
    await tick()
    const again = w.claims.hold(UNIT)
    gate.resolve(true)
    expect(await asked).toBe(true)
    expect((await again).kind).toBe('opened')
    expect(w.calls).toEqual(['may', 'rest', 'release', 'claim', 'open'])
  })
})

import type {
  DrbServices,
  IdleSweep,
  Instant,
  SettleSweep,
  TenantId,
} from '@omne-harness/drb-contract'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
import { createDrbMaintenance } from '../../../src/rows/drb/maintenance.ts'

const T1 = 'tenant-1' as TenantId
const T2 = 'tenant-2' as TenantId
const START = Date.parse('2026-12-10T00:00:00.000Z')
const at = (ms: number) => new Date(START + ms).toISOString() as Instant
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 30; turn += 1) await Promise.resolve()
}
const QUIET: IdleSweep = { slept: [], woke: [], released: [], unread: [], due: null, asleep: 0 }
const SETTLED: SettleSweep = { settled: [], left: [] }
const LEFT = { drb: 'd1', member: 'm1', event: 'release', reason: 'its kind did not answer' }

function world(held?: Set<TenantId>) {
  const time = simulatedTime({ wall: START })
  const calls: string[] = []
  const warned: string[] = []
  const answers = {
    idle: (): IdleSweep | 'unavailable' => QUIET,
    retry: (): SettleSweep | 'unavailable' => SETTLED,
    owed: [] as string[],
    select: 'done',
    during: (): void => undefined,
  }
  let loaded = true
  const services = {
    outbox: {
      pending: async () => ({
        kind: 'read',
        value: [{ kind: 'subscriptions' }, ...answers.owed.map(id => ({ id, kind: 'select' }))],
      }),
      async settle(_tenant: TenantId, { id }: { id: string }) {
        calls.push(`select ${id}`)
        return { kind: answers.select }
      },
    },
    close: {
      async idle({ tenant }: { tenant: TenantId }, by: { component: string }) {
        calls.push(`idle ${tenant} by ${by.component}`)
        const value = answers.idle()
        return value === 'unavailable'
          ? { kind: 'basis-unavailable', reason: 'off' }
          : { kind: 'done', value }
      },
      async retry({ tenant }: { tenant: TenantId }, by: { component: string }) {
        calls.push(`retry ${tenant} by ${by.component}`)
        answers.during()
        const value = answers.retry()
        return value === 'unavailable'
          ? { kind: 'basis-unavailable', reason: 'off' }
          : { kind: 'done', value }
      },
    },
  } as unknown as DrbServices
  const maintenance = createDrbMaintenance(time.source, {
    services: () => (loaded ? services : undefined),
    holds: tenant => held === undefined || held.has(tenant),
    retryMs: 1_000,
    retryCapMs: 4_000,
    warn: message => warned.push(message),
  })
  const taken = () => calls.splice(0)
  return { time, maintenance, answers, taken, warned, unload: () => (loaded = false) }
}

describe('the maintenance of DRB', () => {
  it('passes a tenant once at the start, both loops, and leaves no wait when nothing is left', async () => {
    const w = world()
    w.maintenance.open(T1)
    await settle()
    expect(w.taken().sort()).toEqual([
      'idle tenant-1 by drb.idle-check',
      'retry tenant-1 by drb.settle',
    ])
    expect(w.time.pending()).toBe(0)
    w.time.advance(86_400_000)
    await settle()
    expect(w.taken()).toEqual([])
  })

  it('comes for the idle table at the instant the pass named, and for what it could not read after the wait', async () => {
    const w = world()
    w.answers.idle = () => ({ ...QUIET, due: at(90_000) })
    w.maintenance.open(T1)
    await settle()
    w.taken()
    w.time.advance(89_999)
    await settle()
    expect(w.taken()).toEqual([])
    w.answers.idle = () => ({
      ...QUIET,
      unread: [{ drb: 'd1' as never, reason: 'off' }],
      due: at(0),
    })
    w.time.advance(1)
    await settle()
    expect(w.taken()).toEqual(['idle tenant-1 by drb.idle-check'])
    w.answers.idle = () => QUIET
    w.time.advance(999)
    await settle()
    expect(w.taken()).toEqual([])
    w.time.advance(1)
    await settle()
    expect(w.taken()).toEqual(['idle tenant-1 by drb.idle-check'])
    expect(w.time.pending()).toBe(0)
    expect(w.warned).toEqual(['the DRB idle pass of tenant-1 left as they were d1 (off)'])
  })

  it('asks again, before the table, for what a session is still to select, until each says', async () => {
    const w = world()
    w.answers.owed = ['one', 'two']
    w.answers.select = 'unknown'
    w.maintenance.open(T1)
    await settle()
    const asked = ['select one', 'select two', 'idle tenant-1 by drb.idle-check']
    expect(w.taken().filter(call => !call.startsWith('retry'))).toEqual(asked)
    w.answers.select = 'done'
    w.time.advance(1_000)
    await settle()
    expect([w.taken(), w.time.pending()]).toEqual([asked, 0])
  })

  it.each(['create', 'adjust', 'sleep', 'close'] as const)(
    'passes the idle table one wait after a %s was written, once however often, for that tenant only',
    async write => {
      const w = world()
      w.maintenance.written(T1, write)
      w.maintenance.written(T1, write)
      await settle()
      expect([w.taken(), w.time.pending()]).toEqual([[], 1])
      w.time.advance(999)
      await settle()
      expect(w.taken()).toEqual([])
      w.time.advance(1)
      await settle()
      expect([w.taken(), w.time.pending()]).toEqual([['idle tenant-1 by drb.idle-check'], 0])
    },
  )

  it('takes a write whose kind is not told as any kind: both loops one wait later', async () => {
    const w = world()
    w.maintenance.written(T1)
    await settle()
    expect([w.taken(), w.time.pending()]).toEqual([[], 2])
    w.time.advance(1_000)
    await settle()
    expect(w.taken().sort()).toEqual([
      'idle tenant-1 by drb.idle-check',
      'retry tenant-1 by drb.settle',
    ])
  })

  it('comes again each wait for a pass that does not say when the next step is due, and counts it as one that may sleep', async () => {
    const w = world()
    w.answers.idle = () => ({ slept: [], woke: [], released: [], unread: [] })
    w.maintenance.open(T1)
    await settle()
    expect([w.taken().length, w.time.pending()]).toEqual([2, 1])
    w.time.advance(1_000)
    await settle()
    expect([w.taken(), w.time.pending()]).toEqual([['idle tenant-1 by drb.idle-check'], 1])
    w.maintenance.users(T1, 'busy')
    expect(w.time.pending()).toBe(2)
    w.maintenance.stop()
  })

  it.each(['operation', 'note', 'dropOutbox'] as const)(
    'passes nothing after a %s was written: it only moves the instant later',
    async write => {
      const w = world()
      w.maintenance.written(T1, write)
      await settle()
      expect(w.taken()).toEqual([])
      expect(w.time.pending()).toBe(0)
    },
  )

  it('passes the idle table one wait after the users moved; after one turned busy only while a DRB of the tenant sleeps', async () => {
    const w = world()
    w.maintenance.users(T1, 'busy')
    await settle()
    expect([w.taken(), w.time.pending()]).toEqual([[], 0])
    w.maintenance.users(T1, 'moved')
    await settle()
    expect([w.taken(), w.time.pending()]).toEqual([[], 1])
    w.answers.idle = () => ({ ...QUIET, asleep: 1 })
    w.time.advance(1_000)
    await settle()
    expect(w.taken()).toEqual(['idle tenant-1 by drb.idle-check'])
    w.maintenance.users(T2, 'busy')
    w.maintenance.users(T1, 'busy')
    w.maintenance.users(T1, 'busy')
    await settle()
    expect([w.taken(), w.time.pending()]).toEqual([[], 1])
    w.answers.idle = () => QUIET
    w.time.advance(1_000)
    await settle()
    expect(w.taken()).toEqual(['idle tenant-1 by drb.idle-check'])
    w.maintenance.users(T1, 'busy')
    await settle()
    expect([w.taken(), w.time.pending()]).toEqual([[], 0])
  })

  it('retries a pending settle after the wait, not at once, then each wait while something is left, and rests when all settled', async () => {
    const w = world()
    w.answers.retry = () => ({ settled: [], left: [LEFT as never] })
    w.maintenance.written(T1, 'pending')
    w.maintenance.written(T1, 'pending')
    await settle()
    expect(w.taken()).toEqual([])
    w.time.advance(1_000)
    await settle()
    expect(w.taken()).toEqual(['retry tenant-1 by drb.settle'])
    w.time.advance(1_000)
    await settle()
    expect(w.taken()).toEqual(['retry tenant-1 by drb.settle'])
    w.answers.retry = () => SETTLED
    w.time.advance(1_000)
    await settle()
    expect(w.taken()).toEqual(['retry tenant-1 by drb.settle'])
    expect(w.time.pending()).toBe(0)
  })

  it('comes again after the wait, not at once, for a pending row written while its retry runs', async () => {
    const w = world()
    w.answers.during = () => w.maintenance.written(T1, 'pending')
    w.maintenance.open(T1)
    await settle()
    expect(w.taken().sort()).toEqual([
      'idle tenant-1 by drb.idle-check',
      'retry tenant-1 by drb.settle',
    ])
    w.answers.during = () => undefined
    w.time.advance(999)
    await settle()
    expect(w.taken()).toEqual([])
    w.time.advance(1)
    await settle()
    expect(w.taken()).toEqual(['retry tenant-1 by drb.settle'])
    expect(w.time.pending()).toBe(0)
  })

  it('tries a pass that did not answer again after waits that double up to the cap, and says so each time', async () => {
    const w = world()
    w.answers.idle = () => 'unavailable'
    w.maintenance.open(T1)
    const waits: number[] = []
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await settle()
      const before = w.time.source.elapsed()
      w.time.next()
      waits.push(w.time.source.elapsed() - before)
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 4_000])
    expect(w.warned[0]).toBe(
      'the DRB idle pass of tenant-1 did not finish: Error: basis-unavailable',
    )
    w.maintenance.stop()
    expect(w.time.pending()).toBe(0)
  })

  it('waits and tries again while DRB is not loaded', async () => {
    const w = world()
    w.unload()
    w.maintenance.open(T1)
    await settle()
    expect(w.taken()).toEqual([])
    expect(w.time.pending()).toBe(2)
    w.maintenance.stop()
    expect(w.time.pending()).toBe(0)
  })
})

describe('the maintenance of DRB in a process that does not hold every tenant', () => {
  const DUE: IdleSweep = { ...QUIET, due: at(5_000), asleep: 1 }

  it('passes nothing for a tenant it does not hold: not on a write, not when its users moved', async () => {
    const w = world(new Set([T2]))
    w.maintenance.written(T1)
    w.maintenance.written(T1, 'pending')
    w.maintenance.users(T1, 'moved')
    w.time.advance(1_000)
    await settle()
    expect(w.taken()).toEqual([])
    expect(w.time.pending()).toBe(0)
  })

  it('passes the idle table once, one wait after a user of a tenant it does not hold turned busy, and does not come for what the pass named', async () => {
    const w = world(new Set())
    w.answers.idle = () => DUE
    w.maintenance.users(T1, 'busy')
    w.maintenance.users(T1, 'busy')
    await settle()
    expect(w.taken()).toEqual([])
    w.time.advance(1_000)
    await settle()
    expect(w.taken()).toEqual(['idle tenant-1 by drb.idle-check'])
    expect(w.time.pending()).toBe(0)
    w.time.advance(86_400_000)
    await settle()
    expect(w.taken()).toEqual([])
  })

  it('says so when that one pass did not answer, and leaves the rest to the holder', async () => {
    const w = world(new Set())
    w.answers.idle = () => 'unavailable'
    w.maintenance.users(T1, 'busy')
    w.time.advance(1_000)
    await settle()
    expect(w.taken()).toEqual(['idle tenant-1 by drb.idle-check'])
    expect(w.warned).toEqual([
      'the DRB idle pass of tenant-1 did not finish: Error: basis-unavailable',
    ])
    w.time.advance(86_400_000)
    await settle()
    expect(w.taken()).toEqual([])
  })

  it('passes nothing at the instant a pass named once the hold has ended, and waits for nothing more', async () => {
    const held = new Set([T1])
    const w = world(held)
    w.answers.idle = () => DUE
    w.maintenance.open(T1)
    await settle()
    expect(w.taken().sort()).toEqual([
      'idle tenant-1 by drb.idle-check',
      'retry tenant-1 by drb.settle',
    ])
    held.delete(T1)
    w.time.advance(5_000)
    await settle()
    expect(w.taken()).toEqual([])
    expect(w.time.pending()).toBe(0)
  })

  it('retries nothing once the hold has ended', async () => {
    const held = new Set([T1])
    const w = world(held)
    w.answers.retry = () => ({ settled: [], left: [LEFT] }) as unknown as SettleSweep
    w.maintenance.open(T1)
    await settle()
    w.taken()
    held.delete(T1)
    w.time.advance(1_000)
    await settle()
    expect(w.taken()).toEqual([])
    expect(w.time.pending()).toBe(0)
  })
})

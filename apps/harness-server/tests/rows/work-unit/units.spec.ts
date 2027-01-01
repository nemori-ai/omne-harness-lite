// What the work-unit row answers to rows through Locality: views, jobs, signals, and tenant standing.
import { Context } from '@deepseek-ai/cordis'
import type { CommitNotice, StandAnswer } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import {
  createLocality,
  LocalityService,
  localityKey,
  localityUnavailable,
} from '../../../src/locality/index.ts'
import { NOTICED_AFTER_MS } from '../../../src/rows/work-unit/held-outbox.ts'
import type { TenantJob } from '../../../src/rows/work-unit/tenant-jobs.ts'

const A = JSON.stringify({
  organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
  account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
})

function units(
  unit: (tenant: string) => Promise<boolean>,
  alone = false,
  tenants: () => Promise<readonly string[]> = async () => [],
  stand?: (tenant: string, ownerGone: boolean) => Promise<StandAnswer>,
) {
  const jobs: TenantJob[] = []
  const hears = new Set<(notice: CommitNotice) => void>()
  const waits: { ms: number; run: () => void }[] = []
  const root = new Context()
  const runtime = createLocality({
    jobs: {
      contribute: job => {
        jobs.push(job)
        return () => undefined
      },
    },
    unit,
    system: async () => false,
    tenants,
    stand:
      stand ??
      (async () => ({
        kind: 'opened' as const,
        epoch: 1,
        committed: { generation: 1, seq: 0 },
        lastByOthers: 0,
      })),
    notices: alone
      ? { subscribe: () => () => undefined }
      : {
          subscribe: (hear: (notice: CommitNotice) => void) => {
            hears.add(hear)
            return () => void hears.delete(hear)
          },
        },
    peers: () => ({
      self: 'alone',
      answer: () => () => undefined,
      ask: async () => ({ kind: 'unknown' as const, diagnostic: 'unit_holder_unreachable' }),
      holderOf: async () => ({ owner: 'alone', live: true }),
    }),
    after: (ms, run) => {
      waits.push({ ms, run })
      return () => undefined
    },
  })
  new LocalityService(root, runtime)
  const tell = (notice: unknown) => hears.forEach(hear => hear(notice as CommitNotice))
  return {
    service: root.get(localityKey) as LocalityService,
    runtime,
    jobs,
    hears,
    waits,
    tell,
  }
}

describe('what a row asks about the tenant unit without holding the storage', () => {
  it('answers whose a tenant is from the unit at that moment, and no when the unit cannot be asked', async () => {
    const asked: string[] = []
    const w = units(async tenant => {
      asked.push(tenant)
      if (tenant === 'away') throw new Error('the storage service is away')
      return tenant === A
    })
    expect([
      await w.service.ownsTenant(A),
      await w.service.ownsTenant('b'),
      await w.service.ownsTenant('away'),
    ]).toEqual([true, false, false])
    expect(asked).toEqual([A, 'b', 'away'])
  })

  it('tells of a tenant that committed in any process once for a burst, of no other scope, and says when it cannot know who did', async () => {
    const w = units(
      async () => false,
      false,
      async () => ['lost'],
    )
    const told: string[] = []
    const signal = w.service.signal('test.noticed', { participants: ['heeded'] })
    const stop = signal.subscribe(tenant => void told.push(tenant))
    const commit = (seq: number) =>
      w.tell({
        domain: { scope: { kind: 'tenant', tenant: A }, transactionDomain: 'd' },
        generation: 1,
        seq,
      })
    commit(1)
    commit(2)
    w.tell({ domain: { scope: { kind: 'system' }, transactionDomain: 's' }, generation: 1, seq: 1 })
    expect(w.waits.map(wait => wait.ms)).toEqual([NOTICED_AFTER_MS])
    w.waits.splice(0).forEach(wait => wait.run())
    expect(told).toEqual([A])
    w.tell({ kind: 'resubscribed' })
    await new Promise(done => setTimeout(done, 0))
    expect(told).toEqual([A, 'lost'])
    stop()
    signal.withdraw()
    expect(w.hears.size).toBe(0)
  })

  it('keeps a view of a tenant up with the commits of other processes, and with all of it when the notices broke off', async () => {
    const w = units(async () => false)
    const seen: string[] = []
    w.service.view('test.view', {
      tenant: async tenant => void seen.push(tenant),
      all: async () => void seen.push('all'),
    })
    w.tell({
      domain: { scope: { kind: 'tenant', tenant: A }, transactionDomain: 'd' },
      generation: 1,
      seq: 1,
    })
    w.waits.splice(0).forEach(wait => wait.run())
    w.tell({ kind: 'resubscribed' })
    await new Promise(done => setTimeout(done, 0))
    expect(seen).toEqual([A, 'all'])
  })

  it('tells a subscriber of each tenant another process committed in, and of every registered tenant when the notices broke off', async () => {
    const B = JSON.stringify({
      organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
      account: 'acc_7c1p2kq9w8m4z3x6v5b0n9r8t7',
    })
    const w = units(
      async () => false,
      false,
      async () => [A, B],
    )
    const told: string[] = []
    const signal = w.service.signal('test.elsewhere', { participants: ['heeded'] })
    const stop = signal.subscribe(tenant => void told.push(tenant))
    w.tell({
      domain: { scope: { kind: 'tenant', tenant: A }, transactionDomain: 'd' },
      generation: 1,
      seq: 1,
    })
    w.waits.splice(0).forEach(wait => wait.run())
    expect(told).toEqual([A])
    w.tell({ kind: 'resubscribed' })
    await new Promise(done => setTimeout(done, 0))
    expect(told).toEqual([A, A, B])
    stop()
    signal.withdraw()
    expect(w.hears.size).toBe(0)
  })

  it('tells a subscriber only of commits in which one it heeds wrote, and of one that does not say who wrote', () => {
    const w = units(async () => false)
    const told: string[] = []
    w.service
      .signal('test.heeded', { participants: ['heeded', 'too'] })
      .subscribe(tenant => void told.push(tenant))
    const heard = (writers?: readonly string[]) => {
      told.length = 0
      w.tell({
        domain: { scope: { kind: 'tenant', tenant: A }, transactionDomain: 'd' },
        generation: 1,
        seq: 1,
        ...(writers === undefined ? {} : { writers }),
      })
      w.waits.splice(0).forEach(wait => wait.run())
      return told.length
    }
    expect([
      heard(['other']),
      heard([]),
      heard(['other', 'too']),
      heard(['heeded']),
      heard(undefined),
    ]).toEqual([0, 0, 1, 1, 1])
  })

  it('tells a subscriber nothing in a process that is alone: every commit is its own', () => {
    const w = units(
      async () => false,
      true,
      async () => [A],
    )
    const told: string[] = []
    w.service
      .signal('test.alone', { participants: ['heeded'] })
      .subscribe(tenant => void told.push(tenant))
    expect([told, w.hears.size]).toEqual([[], 0])
  })

  it('brings every view of a tenant up to date before it answers where something adopts what is current', async () => {
    const w = units(async () => false)
    const order: string[] = []
    let release: () => void = () => {}
    w.service.view('v1', {
      tenant: tenant =>
        new Promise<void>(done => {
          order.push(`view ${tenant}`)
          release = () => {
            order.push('view done')
            done()
          }
        }),
      all: async () => undefined,
    })
    w.service.view('v2', {
      tenant: async () => {
        throw new Error('a view that cannot be read now')
      },
      all: async () => undefined,
    })
    const caught = w.service.caughtUp(A).then(() => order.push('caught up'))
    await new Promise(done => setTimeout(done, 0))
    expect(order).toEqual([`view ${A}`])
    release()
    await caught
    expect(order).toEqual([`view ${A}`, 'view done', 'caught up'])
  })

  it('rereads every registered view when caughtUp is asked', async () => {
    const w = units(async () => true, true)
    const seen: string[] = []
    w.service.view('v', {
      tenant: async tenant => void seen.push(tenant),
      all: async () => undefined,
    })
    await w.service.caughtUp(A)
    expect(seen).toEqual([A])
  })

  it('gives a row its tenant jobs under the keys the row names', () => {
    const w = units(async () => true)
    const gained: unknown[] = []
    const drained: string[] = []
    w.service.job('mcp-events', tenant => void gained.push(tenant))
    w.service.job('drb-outbox', tenant => void drained.push(tenant))
    expect(w.jobs.map(job => job.key)).toEqual(['mcp-events', 'drb-outbox'])
  })
})

describe('where a call of a tenant that names no session is answered', () => {
  const opened = (committed: number, lastByOthers: number, generation = 1): StandAnswer => ({
    kind: 'opened',
    epoch: 1,
    committed: { generation, seq: committed },
    lastByOthers,
  })
  const HELD = { kind: 'held' }
  const settled = (): Promise<void> => new Promise(done => setTimeout(done, 0))

  function standing(answers: () => StandAnswer) {
    const asked: unknown[] = []
    const w = units(
      async () => false,
      false,
      async () => [],
      async (tenant, ownerGone) => {
        asked.push([tenant, ownerGone])
        return answers()
      },
    )
    const reads: string[] = []
    w.service.view('standing.view', {
      tenant: async tenant => void reads.push(tenant),
      all: async () => void reads.push('all'),
    })
    return { ...w, asked, reads }
  }

  it('reads views once on first stand of a new generation when the standalone ledger reports lastByOthers 0, and skips rereads after', async () => {
    const w = units(async () => false)
    const reads: string[] = []
    w.service.view('v', {
      tenant: async tenant => void reads.push(tenant),
      all: async () => undefined,
    })
    expect(await w.runtime.standFor(A, false)).toEqual(HELD)
    expect(await w.runtime.standFor(A, false)).toEqual(HELD)
    expect(reads).toEqual([A])
  })

  it('is another process’s when the ledger says so, and cannot be told when the ledger cannot: no view is read', async () => {
    const committed = { generation: 1, seq: 4 }
    const elsewhere: StandAnswer = {
      kind: 'held',
      epoch: 2,
      owner: 'worker-2',
      committed,
      lastByOthers: 4,
    }
    const away: StandAnswer = { kind: 'unavailable', diagnostic: 'storage_service_gone' }
    let answer: StandAnswer = elsewhere
    const w = standing(() => answer)
    expect(await w.runtime.standFor(A, false)).toEqual({ kind: 'elsewhere', owner: 'worker-2' })
    answer = away
    expect(await w.runtime.standFor(A, true)).toEqual(away)
    expect(w.asked).toEqual([
      [A, false],
      [A, true],
    ])
    expect(w.reads).toEqual([])
  })

  it('is answered here only once every view read what other connections committed', async () => {
    const w = units(
      async () => false,
      false,
      async () => [],
      async () => opened(3, 3),
    )
    const order: string[] = []
    let release: () => void = () => {}
    w.service.view('v', {
      tenant: tenant =>
        new Promise<void>(done => {
          order.push(`view ${tenant}`)
          release = done
        }),
      all: async () => undefined,
    })
    const answered = w.runtime.standFor(A, false).then(answer => {
      order.push('answered')
      return answer
    })
    await settled()
    expect(order).toEqual([`view ${A}`])
    release()
    expect(await answered).toEqual(HELD)
    expect(order).toEqual([`view ${A}`, 'answered'])
  })

  it('asks the ledger once for each call, and reads the views again only after a commit of another connection or on another generation of the storage', async () => {
    let answer = opened(4, 2)
    const w = standing(() => answer)
    for (let call = 0; call < 10; call += 1)
      expect(await w.runtime.standFor(A, false)).toEqual(HELD)
    expect(w.asked).toHaveLength(10)
    expect(w.reads).toEqual([A])
    answer = opened(9, 2)
    await w.runtime.standFor(A, false)
    expect(w.reads).toEqual([A])
    answer = opened(10, 10)
    await w.runtime.standFor(A, false)
    expect(w.reads).toEqual([A, A])
    answer = opened(1, 0, 2)
    await w.runtime.standFor(A, false)
    expect(w.reads).toEqual([A, A, A])
    expect(w.asked).toHaveLength(13)
  })

  it('cannot be answered while a view cannot read, and the views are read again at the next call', async () => {
    const w = units(
      async () => false,
      false,
      async () => [],
      async () => opened(2, 2),
    )
    let reads = 0
    w.service.view('v', {
      tenant: async () => {
        reads += 1
        if (reads === 1) throw new Error('a view that cannot be read now')
      },
      all: async () => undefined,
    })
    expect(await w.runtime.standFor(A, false)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the views of the tenant could not be read',
    })
    expect(await w.runtime.standFor(A, false)).toEqual(HELD)
    expect(await w.runtime.standFor(A, false)).toEqual(HELD)
    expect(reads).toBe(2)
  })

  it('finds the views already read after the reread a notice of another process brought; its own commits move nothing', async () => {
    let answer = opened(3, 3)
    const w = standing(() => answer)
    const told = (scopeSeq: number, own?: true): void =>
      w.tell({
        domain: { scope: { kind: 'tenant', tenant: A }, transactionDomain: 'd' },
        generation: 1,
        seq: scopeSeq,
        scopeSeq,
        ...(own === undefined ? {} : { own }),
      })
    told(2)
    told(3)
    w.waits.splice(0).forEach(wait => wait.run())
    await settled()
    expect(w.reads).toEqual([A])
    expect(await w.runtime.standFor(A, false)).toEqual(HELD)
    expect(w.reads).toEqual([A])
    told(7, true)
    expect(w.waits).toEqual([])
    answer = opened(8, 6)
    await w.runtime.standFor(A, false)
    expect(w.reads).toEqual([A, A])
    w.tell({
      domain: { scope: { kind: 'tenant', tenant: A }, transactionDomain: 'd' },
      generation: 1,
      seq: 9,
    })
    w.waits.splice(0).forEach(wait => wait.run())
    await settled()
    expect(w.reads).toEqual([A, A, A])
  })

  it('knows nothing of what the views read once notices were missed: all is read again, and the next call reads the tenant again', async () => {
    const w = standing(() => opened(5, 5))
    await w.runtime.standFor(A, false)
    await w.runtime.standFor(A, false)
    expect(w.reads).toEqual([A])
    w.tell({ kind: 'resubscribed' })
    await w.runtime.standFor(A, false)
    expect(w.reads).toEqual([A, 'all', A])
  })
})

describe('the entry of the service while no generation of the row serves', () => {
  it("says no tenant is this process's, runs nothing and tells of nothing", async () => {
    const none = localityUnavailable
    const ran: string[] = []
    const held = none.job('k', () => ran.push('gained'))
    await held.wake(A)
    const signal = none.signal('s', { participants: ['heeded'] })
    const unsub = signal.subscribe(() => ran.push('noticed'))
    expect([await none.ownsTenant(A), await none.ownsSystem(), await held.owns(A)]).toEqual([
      false,
      false,
      false,
    ])
    expect(held.tenants()).toEqual([])
    held.withdraw()
    unsub()
    signal.withdraw()
    expect(ran).toEqual([])
  })
})

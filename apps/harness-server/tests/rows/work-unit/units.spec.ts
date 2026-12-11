// What the work-unit row answers to rows that do not hold the storage: whose a tenant is, and when it committed.
import { Context } from '@deepseek-ai/cordis'
import type { CommitNotice } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { NOTICED_AFTER_MS } from '../../../src/rows/work-unit/held-outbox.ts'
import type { TenantJob } from '../../../src/rows/work-unit/tenant-jobs.ts'
import {
  TenantUnitsService,
  tenantUnitsKey,
  tenantUnitsUnavailable,
} from '../../../src/rows/work-unit/units.ts'

const A = JSON.stringify({
  organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
  account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
})

function units(
  unit: (tenant: string) => Promise<boolean>,
  alone = false,
  tenants: () => Promise<readonly string[]> = async () => [],
) {
  const jobs: TenantJob[] = []
  const hears = new Set<(notice: CommitNotice) => void>()
  const waits: { ms: number; run: () => void }[] = []
  const root = new Context()
  new TenantUnitsService(root, {
    jobs: {
      contribute: job => {
        jobs.push(job)
        return () => undefined
      },
    },
    unit,
    tenants,
    notices: alone
      ? undefined
      : {
          subscribe: (hear: (notice: CommitNotice) => void) => {
            hears.add(hear)
            return () => void hears.delete(hear)
          },
        },
    after: (ms, run) => {
      waits.push({ ms, run })
      return () => undefined
    },
  })
  const tell = (notice: unknown) => hears.forEach(hear => hear(notice as CommitNotice))
  return { service: root.get(tenantUnitsKey) as TenantUnitsService, jobs, hears, waits, tell }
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
      await w.service.owns(A),
      await w.service.owns('b'),
      await w.service.owns('away'),
    ]).toEqual([true, false, false])
    expect(asked).toEqual([A, 'b', 'away'])
  })

  it('tells of a tenant that committed in any process once for a burst, of no other scope, and says when it cannot know who did', () => {
    const w = units(async () => false)
    const told: string[] = []
    const stop = w.service.noticed(
      tenant => void told.push(tenant),
      () => void told.push('lost'),
    )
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
    expect(told).toEqual([A, 'lost'])
    stop()
    expect(w.hears.size).toBe(0)
  })

  it('keeps a view of a tenant up with the commits of other processes, and with all of it when the notices broke off', () => {
    const w = units(async () => false)
    const seen: string[] = []
    w.service.follow(
      async tenant => void seen.push(tenant),
      async () => void seen.push('all'),
    )
    w.tell({
      domain: { scope: { kind: 'tenant', tenant: A }, transactionDomain: 'd' },
      generation: 1,
      seq: 1,
    })
    w.waits.splice(0).forEach(wait => wait.run())
    w.tell({ kind: 'resubscribed' })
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
    const stop = w.service.elsewhere(tenant => void told.push(tenant))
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
    expect(w.hears.size).toBe(0)
  })

  it('tells a subscriber nothing in a process that is alone: every commit is its own', () => {
    const w = units(
      async () => false,
      true,
      async () => [A],
    )
    const told: string[] = []
    w.service.elsewhere(tenant => void told.push(tenant))
    expect([told, w.hears.size]).toEqual([[], 0])
  })

  it('brings every view of a tenant up to date before it answers where something adopts what is current', async () => {
    const w = units(async () => false)
    const order: string[] = []
    let release: () => void = () => {}
    w.service.follow(
      tenant =>
        new Promise<void>(done => {
          order.push(`view ${tenant}`)
          release = () => {
            order.push('view done')
            done()
          }
        }),
      async () => undefined,
    )
    w.service.follow(
      async () => {
        throw new Error('a view that cannot be read now')
      },
      async () => undefined,
    )
    const caught = w.service.caughtUp(A).then(() => order.push('caught up'))
    await new Promise(done => setTimeout(done, 0))
    expect(order).toEqual([`view ${A}`])
    release()
    await caught
    expect(order).toEqual([`view ${A}`, 'view done', 'caught up'])
  })

  it('has nothing to catch up with in a process that is alone: its own commits keep its views', async () => {
    const w = units(async () => true, true)
    const seen: string[] = []
    w.service.follow(
      async tenant => void seen.push(tenant),
      async () => undefined,
    )
    await w.service.caughtUp(A)
    expect(seen).toEqual([])
  })

  it('gives a row its tenant job and its outbox under the key the row names', () => {
    const w = units(async () => true)
    const gained: unknown[] = []
    const drained: string[] = []
    w.service.held('mcp-events', tenant => void gained.push(tenant))
    w.service.outbox('drb-outbox', tenant => void drained.push(tenant))
    expect(w.jobs.map(job => job.key)).toEqual(['mcp-events', 'drb-outbox'])
  })
})

describe('the entry of the service while no generation of the row serves', () => {
  it("says no tenant is this process's, runs nothing and tells of nothing", async () => {
    const none = tenantUnitsUnavailable
    const ran: string[] = []
    const held = none.held('k', () => ran.push('gained'))
    const outbox = none.outbox('k', () => ran.push('drained'))
    await outbox.committed(A)
    const unnoticed = none.noticed(
      () => ran.push('noticed'),
      () => ran.push('lost'),
    )
    expect([await none.owns(A), await held.owns(A), await outbox.owns(A)]).toEqual([
      false,
      false,
      false,
    ])
    expect(held.tenants()).toEqual([])
    held.withdraw()
    outbox.withdraw()
    unnoticed()
    expect(ran).toEqual([])
  })
})

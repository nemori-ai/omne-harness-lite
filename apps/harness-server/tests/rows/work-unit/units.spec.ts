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

function units(unit: (tenant: string) => Promise<boolean>) {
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
    notices: {
      subscribe: hear => {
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

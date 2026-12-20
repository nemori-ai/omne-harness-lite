import { describe, expect, it } from 'vitest'
import type { CommitNotice } from '@omne-harness/sql-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { readTenantText } from '@omne-harness/public-contract'
import { createLocality } from '../../../src/locality/index.ts'
import { NOTICED_AFTER_MS } from '../../../src/rows/work-unit/held-outbox.ts'
import type { TenantJob } from '../../../src/rows/work-unit/tenant-jobs.ts'

const text = (account: string) =>
  JSON.stringify({ organization: 'org_1agv4vfym4e07zx6k6nt7md0nr', account })
const A = text('acc_znvan1y6t8hz4rr91pmkan1cx4')
const B = text('acc_1agv4vfym4e07zx6k6nt7md0nr')
const idOf = (tenant: string) => readTenantText(tenant) as TenantId

function world(unit: (tenant: string) => boolean | Promise<boolean> = () => false) {
  const jobs: TenantJob[] = []
  const drained: string[] = []
  const hears = new Set<(notice: CommitNotice) => void>()
  const waits: { ms: number; run: () => void; cancelled: boolean }[] = []
  let withdrawn = 0
  const runtime = createLocality({
    jobs: {
      contribute: job => {
        jobs.push(job)
        return () => void (withdrawn += 1)
      },
    },
    unit: async tenant => unit(tenant),
    system: async () => false,
    stand: async () => ({
      kind: 'opened' as const,
      epoch: 1,
      committed: { generation: 1, seq: 0 },
      lastByOthers: 0,
    }),
    tenants: async () => [],
    notices: {
      subscribe: hear => {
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
      const wait = { ms, run, cancelled: false }
      waits.push(wait)
      return () => void (wait.cancelled = true)
    },
  })
  const job = runtime.job('drb-outbox', tenant => void drained.push(tenant))
  const outbox = {
    owns: (tenant: string) => job.owns(tenant),
    committed: (tenant: string) => job.wake(tenant),
    withdraw: () => job.withdraw(),
  }
  const commit = (tenant: string, seq: number) =>
    hears.forEach(hear =>
      hear({
        domain: { scope: { kind: 'tenant', tenant }, transactionDomain: 'tenant.main' },
        generation: 1,
        seq,
      } as CommitNotice),
    )
  const elapse = () => {
    for (const wait of waits.splice(0)) if (!wait.cancelled) wait.run()
  }
  return {
    outbox,
    jobs,
    drained,
    hears,
    waits,
    commit,
    elapse,
    withdrawn: () => withdrawn,
    hold: (tenant: string) => jobs[0]?.start(idOf(tenant)),
  }
}

describe('what a tenant keeps to hand on, handed on by the one process that does the tenant’s work', () => {
  it('is left where it is at a commit made in a process the tenant is not held by', async () => {
    const w = world(() => false)
    expect(w.jobs.map(job => job.key)).toEqual(['drb-outbox'])
    await w.outbox.committed(A)
    expect(w.drained).toEqual([])
  })

  it('is handed on at once at a commit made in the process the tenant unit says is the one, before any beat', async () => {
    const asked: string[] = []
    const w = world(tenant => {
      asked.push(tenant)
      return tenant === A
    })
    await w.outbox.committed(A)
    await w.outbox.committed(B)
    expect(w.drained).toEqual([A])
    expect(asked).toEqual([A, B])
  })

  it('is handed on by the process that comes to hold the tenant, and at its own commits after that without asking the unit', async () => {
    const w = world(() => {
      throw new Error('the storage service is away')
    })
    w.hold(A)
    expect(w.drained).toEqual([A])
    await w.outbox.committed(A)
    await w.outbox.committed(B)
    expect(w.drained).toEqual([A, A])
  })

  it('is handed on by the holder after a commit of the tenant made in another process: once for a burst, and never for a tenant held elsewhere', () => {
    const w = world()
    w.hold(A)
    w.drained.length = 0
    w.commit(A, 1)
    w.commit(A, 2)
    w.commit(B, 1)
    expect(w.drained).toEqual([])
    expect(w.waits.map(wait => wait.ms)).toEqual([NOTICED_AFTER_MS, NOTICED_AFTER_MS])
    w.elapse()
    expect(w.drained).toEqual([A])
    w.commit(A, 3)
    w.elapse()
    expect(w.drained).toEqual([A, A])
  })

  it('hears nothing of a commit in the domain of one owner of the tenant: a session of it or a slot of it commits at every step', () => {
    const w = world()
    w.hold(A)
    w.drained.length = 0
    for (const transactionDomain of [`session/${A}/ses_1`, `slot/${A}/local`, `slot/${A}/local-2`])
      w.hears.forEach(hear =>
        hear({
          domain: { scope: { kind: 'tenant', tenant: A }, transactionDomain },
          generation: 1,
          seq: 1,
        } as CommitNotice),
      )
    expect(w.waits).toEqual([])
    w.commit(A, 2)
    expect(w.waits).toHaveLength(1)
  })

  it('hears nothing of a commit this process made itself: its own writer tells that one', () => {
    const w = world()
    w.hold(A)
    w.drained.length = 0
    w.hears.forEach(hear =>
      hear({
        domain: { scope: { kind: 'tenant', tenant: A }, transactionDomain: 'tenant.main' },
        generation: 1,
        seq: 1,
        own: true,
      }),
    )
    expect(w.waits).toEqual([])
    w.commit(A, 2)
    expect(w.waits).toHaveLength(1)
  })

  it('is handed on for every tenant it holds when the system scope commits, and after the notices were lost for a while', () => {
    const w = world()
    w.hold(A)
    w.hold(B)
    w.drained.length = 0
    w.hears.forEach(hear =>
      hear({
        domain: { scope: { kind: 'system' }, transactionDomain: 'system.schedule' },
        generation: 1,
        seq: 1,
      } as CommitNotice),
    )
    expect(w.waits).toHaveLength(1)
    w.elapse()
    expect(w.drained.sort()).toEqual([A, B].sort())
    w.drained.length = 0
    w.hears.forEach(hear => hear({ kind: 'resubscribed' } as CommitNotice))
    expect(w.drained.sort()).toEqual([A, B].sort())
  })

  it('a tenant unit that cannot be asked is not this process’s, and a commit of what is not a tenant waits for nothing', async () => {
    const w = world(() => {
      throw new Error('the storage service is away')
    })
    expect(await w.outbox.owns(A)).toBe(false)
    w.commit('not a tenant', 1)
    expect(w.waits).toEqual([])
  })

  it('where the storage tells of no commits it hands on at its own commits, and is withdrawn without a word', async () => {
    const drained: string[] = []
    const runtime = createLocality({
      jobs: { contribute: () => () => undefined },
      unit: async () => true,
      system: async () => false,
      stand: async () => ({
        kind: 'opened' as const,
        epoch: 1,
        committed: { generation: 1, seq: 0 },
        lastByOthers: 0,
      }),
      tenants: async () => [],
      notices: { subscribe: () => () => undefined },
      peers: () => ({
        self: 'alone',
        answer: () => () => undefined,
        ask: async () => ({ kind: 'unknown' as const, diagnostic: 'unit_holder_unreachable' }),
        holderOf: async () => ({ owner: 'alone', live: true }),
      }),
      after: () => () => undefined,
    })
    const outbox = runtime.job('drb-outbox', tenant => void drained.push(tenant))
    await outbox.wake(A)
    outbox.withdraw()
    expect(drained).toEqual([A])
  })

  it('stops with the hold: a tenant no longer held is not handed on for, and a withdrawn outbox hears nothing and waits for nothing', async () => {
    const w = world()
    const stop = w.hold(A)
    await stop?.()
    w.drained.length = 0
    w.commit(A, 1)
    w.elapse()
    await w.outbox.committed(A)
    expect(w.drained).toEqual([])

    w.hold(B)
    w.commit(B, 1)
    w.outbox.withdraw()
    expect(w.withdrawn()).toBe(1)
    expect(w.hears.size).toBe(0)
    expect(w.waits.every(wait => wait.cancelled)).toBe(true)
  })
})

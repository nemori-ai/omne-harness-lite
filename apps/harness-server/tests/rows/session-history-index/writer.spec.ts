import { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { readTenantText } from '@omne-harness/public-contract'
import { describe, expect, it } from 'vitest'
import { createLocality, LocalityService } from '../../../src/locality/index.ts'
import { indexingOnDisk, tenantWriter } from '../../../src/rows/session-history-index/index.ts'
import type { TenantJob } from '../../../src/rows/work-unit/tenant-jobs.ts'

const text = (account: string) =>
  JSON.stringify({ organization: 'org_1agv4vfym4e07zx6k6nt7md0nr', account })
const A = readTenantText(text('acc_znvan1y6t8hz4rr91pmkan1cx4')) as TenantId
const B = readTenantText(text('acc_1agv4vfym4e07zx6k6nt7md0nr')) as TenantId

/** The units service of a process, with the tenant jobs it was given kept for the test to start. */
async function withUnits(ctx: Context) {
  const jobs: TenantJob[] = []
  let withdrawn = 0
  const scope = await ctx.plugin({
    name: 'units',
    apply: child =>
      void new LocalityService(
        child,
        createLocality({
          jobs: {
            contribute: job => {
              jobs.push(job)
              return () => void (withdrawn += 1)
            },
          },
          unit: async () => false,
          system: async () => false,
          tenants: async () => [],
          stand: async () => ({
            kind: 'opened' as const,
            epoch: 1,
            committed: { generation: 1, seq: 0 },
            lastByOthers: 0,
          }),
          notices: { subscribe: () => () => undefined },
          peers: () => ({
            self: 'alone',
            answer: () => () => undefined,
            ask: async () => ({ kind: 'unknown' as const, diagnostic: 'unit_holder_unreachable' }),
            holderOf: async () => ({ owner: 'alone', live: true }),
          }),
          after: () => () => undefined,
        }),
      ),
  })
  return { jobs, scope, withdrawn: () => withdrawn }
}

describe('the index the row gives', () => {
  it('carries who writes it when it is told, and says nothing of a writer when it is not', () => {
    const index = {} as Parameters<typeof indexingOnDisk>[0]
    const writer = tenantWriter(new Context())
    expect(indexingOnDisk(index, async () => undefined, writer).writer).toBe(writer)
    expect('writer' in indexingOnDisk(index, async () => undefined)).toBe(false)
  })
})

describe('who follows the logs of a tenant into the history index', () => {
  it('this process, where nothing tells whose the work of a tenant is', async () => {
    const writer = tenantWriter(new Context())
    expect(await writer.here(A)).toBe(true)
  })

  it('the process the tenant job runs in: not before it starts, told the moment it does, and not after the units go', async () => {
    const ctx = new Context()
    const writer = tenantWriter(ctx)
    const gained: TenantId[] = []
    const end = writer.gained(tenant => gained.push(tenant))
    const units = await withUnits(ctx)
    expect(units.jobs.map(job => job.key)).toEqual(['history-index'])
    expect([await writer.here(A), gained]).toEqual([false, []])

    const stop = units.jobs[0]?.start(A)
    expect([await writer.here(A), await writer.here(B), gained]).toEqual([true, false, [A]])
    stop?.()
    expect(await writer.here(A)).toBe(false)

    end()
    units.jobs[0]?.start(B)
    expect(gained).toEqual([A])
    await units.scope.dispose()
    expect([units.withdrawn(), await writer.here(A), await writer.here(B)]).toEqual([1, true, true])
  })
})

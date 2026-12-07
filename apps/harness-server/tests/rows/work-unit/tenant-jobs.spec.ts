// S-W2-05: 一个租户的作业只在该进程持有租户单元时跑一份。
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import {
  beatTenantJobs,
  type TenantJob,
  type TenantJobBeat,
  type TenantJobPorts,
} from '../../../src/rows/work-unit/tenant-jobs.ts'

const tenantText = (digit: string) =>
  JSON.stringify({ organization: `org_${digit.repeat(26)}`, account: `acc_${digit.repeat(26)}` })
const tenantOf = (value: string): TenantId => {
  const parsed = tenantCodec.parse(value)
  if (!parsed.ok) throw new Error('not a tenant')
  return parsed.value
}
const A = tenantOf(tenantText('1'))
const B = tenantOf(tenantText('2'))

const job = (
  key: string,
  intervalMs: number,
  run: (tenant: TenantId) => Promise<void> = () => Promise.resolve(),
): TenantJob => ({ key, intervalMs, run })

function ports(given: {
  jobs?: readonly TenantJob[]
  tenants?: readonly TenantId[]
  holds?: (tenant: TenantId) => 'held' | 'elsewhere' | 'unavailable'
  clock?: () => number
}) {
  const ran = new Map<string, number>()
  const lines: string[] = []
  const warned: string[] = []
  const beat = (): Promise<TenantJobBeat> => {
    const source: TenantJobPorts = {
      jobs: () => given.jobs ?? [job('media-sweep', 60_000)],
      tenants: () => Promise.resolve(given.tenants ?? [A, B]),
      hold: tenant => Promise.resolve((given.holds ?? (() => 'held'))(tenant)),
      now: given.clock ?? (() => 0),
      ran,
      log: line => void lines.push(line),
      warn: line => void warned.push(line),
    }
    return beatTenantJobs(source)
  }
  return { beat, ran, lines, warned }
}

describe('the beat of the tenant jobs', () => {
  it('runs a due job only for the tenants whose unit this process holds', async () => {
    const runs: TenantId[] = []
    const held = ports({
      jobs: [job('media-sweep', 60_000, tenant => Promise.resolve(void runs.push(tenant)))],
      holds: tenant => (tenant === A ? 'held' : 'elsewhere'),
    })
    const written = await held.beat()
    expect(runs).toEqual([A])
    expect(written).toEqual({ ran: 1, failed: 0, tenants: 2, held: 1 })
    expect(held.lines).toEqual([`tenant job ran: job=media-sweep tenant=${tenantText('1')}`])
    expect(held.warned).toEqual([])
  })

  it('runs a job again only once its interval has passed', async () => {
    let now = 0
    const runs: TenantId[] = []
    const held = ports({
      jobs: [job('media-sweep', 60_000, tenant => Promise.resolve(void runs.push(tenant)))],
      tenants: [A],
      clock: () => now,
    })
    await held.beat()
    now = 30_000
    await held.beat()
    expect(runs).toEqual([A])
    now = 60_000
    await held.beat()
    expect(runs).toEqual([A, A])
  })

  it('reports a job that throws and still runs the others', async () => {
    const runs: TenantId[] = []
    const held = ports({
      jobs: [
        job('broken', 1_000, () => Promise.reject(new Error('gone'))),
        job('media-sweep', 1_000, tenant => Promise.resolve(void runs.push(tenant))),
      ],
      tenants: [A],
    })
    const written = await held.beat()
    expect(runs).toEqual([A])
    expect(written).toMatchObject({ ran: 1, failed: 1 })
    expect(held.warned).toEqual([`tenant job failed: job=broken tenant=${tenantText('1')}`])
  })

  it('runs nothing while the unit gate cannot answer where the unit is', async () => {
    const runs: TenantId[] = []
    const held = ports({
      jobs: [job('media-sweep', 1_000, tenant => Promise.resolve(void runs.push(tenant)))],
      tenants: [A],
      holds: () => 'unavailable',
    })
    const written = await held.beat()
    expect(runs).toEqual([])
    expect(written).toMatchObject({ ran: 0, held: 0 })
  })
})

// S-W2-05: 一个租户的作业只在该进程持有租户单元时跑一份，放手就停。
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import {
  beatTenantJobs,
  type TenantJob,
  type TenantJobBeat,
  type TenantJobPorts,
  textOf,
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
const C = tenantOf(tenantText('3'))

/** A job that records the tenants it starts for. */
const recordStart = (starts: TenantId[]) => (tenant: TenantId) => {
  starts.push(tenant)
  return () => undefined
}

const job = (
  key: string,
  start: (tenant: TenantId) => () => void = () => () => undefined,
): TenantJob => ({ key, start })

function ports(given: {
  jobs?: readonly TenantJob[]
  tenants?: readonly TenantId[] | undefined
  holds?: (tenant: TenantId) => 'held' | 'elsewhere' | 'unavailable'
}) {
  const running = new Map<string, { tenant: TenantId; stop: () => void | Promise<void> }>()
  const lines: string[] = []
  const warned: string[] = []
  let current = 'tenants' in given ? given.tenants : [A, B]
  const beat = (): Promise<TenantJobBeat> => {
    const source: TenantJobPorts = {
      jobs: () => given.jobs ?? [job('media-sweep')],
      tenants: () => Promise.resolve(current),
      hold: tenant => Promise.resolve((given.holds ?? (() => 'held'))(tenant)),
      running,
      log: line => void lines.push(line),
      warn: line => void warned.push(line),
    }
    return beatTenantJobs(source)
  }
  return {
    beat,
    running,
    lines,
    warned,
    tenants(next: readonly TenantId[] | undefined) {
      current = next
    },
  }
}

describe('the beat of the tenant jobs', () => {
  it('stops all that must stop at once, so one slow to stop keeps no other running', async () => {
    const slow = Promise.withResolvers<void>()
    const stopping: TenantId[] = []
    let where: 'held' | 'elsewhere' = 'held'
    const held = ports({
      jobs: [
        job('file-writes', tenant => () => {
          stopping.push(tenant)
          return tenant === A ? slow.promise : undefined
        }),
      ],
      tenants: [A, B],
      holds: () => where,
    })
    await held.beat()
    where = 'elsewhere'
    const beating = held.beat()
    await new Promise(resolve => setImmediate(resolve))
    expect([stopping, held.running.size]).toEqual([[A, B], 1])
    slow.resolve()
    expect(await beating).toMatchObject({ stopped: 2 })
  })

  it('starts a job only for the tenants whose unit this process holds', async () => {
    const starts: TenantId[] = []
    const held = ports({
      jobs: [job('media-sweep', recordStart(starts))],
      holds: tenant => (tenant === A ? 'held' : 'elsewhere'),
    })
    const written = await held.beat()
    expect(starts).toEqual([A])
    expect(written).toEqual({ started: 1, stopped: 0, failed: 0, tenants: 2, held: 1 })
    expect(held.lines).toEqual([`tenant job started: job=media-sweep tenant=${tenantText('1')}`])
    expect(held.warned).toEqual([])
  })

  it('starts a job for a held tenant once, however many beats pass', async () => {
    const starts: TenantId[] = []
    const held = ports({
      jobs: [job('media-sweep', recordStart(starts))],
      tenants: [A],
    })
    await held.beat()
    await held.beat()
    await held.beat()
    expect(starts).toEqual([A])
  })

  it('stops the jobs of a tenant once the hold ends, and starts them again when it comes back', async () => {
    const stops: TenantId[] = []
    const starts: TenantId[] = []
    let where: 'held' | 'elsewhere' = 'held'
    const held = ports({
      jobs: [
        job('media-sweep', tenant => (void starts.push(tenant), () => void stops.push(tenant))),
      ],
      tenants: [A],
      holds: () => where,
    })
    await held.beat()
    where = 'elsewhere'
    const lost = await held.beat()
    expect(stops).toEqual([A])
    expect(lost).toMatchObject({ started: 0, stopped: 1, held: 0 })
    expect(held.lines.at(-1)).toBe(`tenant job stopped: tenant=${tenantText('1')}`)
    where = 'held'
    await held.beat()
    expect(starts).toEqual([A, A])
  })

  it('stops the jobs of a tenant that leaves the directory', async () => {
    const stops: TenantId[] = []
    const held = ports({
      jobs: [job('media-sweep', tenant => () => void stops.push(tenant))],
      tenants: [A, B],
    })
    await held.beat()
    held.tenants([A])
    await held.beat()
    expect(stops).toEqual([B])
  })

  it('reports a start that throws and still starts the others', async () => {
    const starts: TenantId[] = []
    const held = ports({
      jobs: [
        job('broken', () => {
          throw new Error('gone')
        }),
        job('media-sweep', tenant => {
          starts.push(tenant)
          return () => undefined
        }),
      ],
      tenants: [A],
    })
    const written = await held.beat()
    expect(starts).toEqual([A])
    expect(written).toMatchObject({ started: 1, failed: 1 })
    expect(held.warned).toEqual([`tenant job failed: job=broken tenant=${tenantText('1')}`])
  })

  it('keeps a job whose stop failed, says so, and stops it once the stop works', async () => {
    let fails = true
    const stops: TenantId[] = []
    let where: 'held' | 'elsewhere' = 'held'
    const held = ports({
      jobs: [
        job('media-sweep', tenant => () => {
          if (fails) throw new Error('still busy')
          stops.push(tenant)
        }),
      ],
      tenants: [A],
      holds: () => where,
    })
    await held.beat()
    where = 'elsewhere'
    const first = await held.beat()
    expect(stops).toEqual([])
    expect(first).toMatchObject({ stopped: 0 })
    expect(held.warned).toEqual([`tenant job stop failed: tenant=${tenantText('1')}`])
    expect(held.lines.filter(line => line.startsWith('tenant job stopped'))).toEqual([])
    fails = false
    const second = await held.beat()
    expect(stops).toEqual([A])
    expect(second).toMatchObject({ stopped: 1 })
  })

  it('starts nothing while the unit gate cannot answer where the unit is', async () => {
    const starts: TenantId[] = []
    const held = ports({
      jobs: [job('media-sweep', recordStart(starts))],
      tenants: [A],
      holds: () => 'unavailable',
    })
    const written = await held.beat()
    expect(starts).toEqual([])
    expect(written).toMatchObject({ started: 0, held: 0 })
  })

  it('keeps every job as it is in a beat whose directory cannot be read, and the jobs of a tenant whose hold cannot be told', async () => {
    const HOLDS = ['held', 'elsewhere', 'unavailable'] as const
    const TENANTS = [A, B, C]
    const JOBS = ['media-sweep', 'notification']
    let seed = 0x2333
    const next = (n: number): number => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0
      return (seed >>> 16) % n
    }
    const seen = new Set<string>()
    for (let draw = 0; draw < 200; draw += 1) {
      const beats = Array.from({ length: 6 }, () => ({
        listed: next(5) === 0 ? undefined : TENANTS.filter(() => next(4) !== 0),
        holds: TENANTS.map(() => HOLDS[next(3)]!),
      }))
      seen.add(JSON.stringify(beats.map(b => [b.listed?.map(textOf), b.holds])))
      const now = { beat: 0 }
      const held = ports({
        jobs: JOBS.map(key => job(key)),
        tenants: beats[0]!.listed,
        holds: tenant => beats[now.beat]!.holds[TENANTS.indexOf(tenant)]!,
      })
      const expected = new Set<string>()
      for (const [at, beat] of beats.entries()) {
        now.beat = at
        held.tenants(beat.listed)
        await held.beat()
        if (beat.listed !== undefined)
          for (const [index, tenant] of TENANTS.entries())
            for (const key of JOBS) {
              const mark = `${key}\u0000${textOf(tenant)}`
              const hold = beat.holds[index]
              if (!beat.listed.includes(tenant) || hold === 'elsewhere') expected.delete(mark)
              else if (hold === 'held') expected.add(mark)
            }
        expect([...held.running.keys()].sort(), `draw ${String(draw)} beat ${String(at)}`).toEqual(
          [...expected].sort(),
        )
      }
    }
    console.log(`the beat: 200 draws, ${String(seen.size)} distinct`)
    expect(seen.size).toBeGreaterThan(190)
  })
})

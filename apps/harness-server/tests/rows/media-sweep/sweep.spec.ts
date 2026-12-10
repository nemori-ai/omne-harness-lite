import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
import {
  heldSweeps,
  sweepTenant,
  tenantKey,
  type MediaSweepPorts,
} from '../../../src/rows/media-sweep/sweep.ts'

const text = (digit: string) =>
  JSON.stringify({ organization: `org_${digit.repeat(26)}`, account: `acc_${digit.repeat(26)}` })
const encoded = (tenant: TenantId) => {
  const made = tenantCodec.encode(tenant)
  return made.ok ? made.value : ''
}

type Swept = Readonly<{ removed: number; more: boolean; next: string | null }>

function world(answer: Swept | 'fail' | 'throw') {
  const swept: { tenant: string; limit: number }[] = []
  const ports: MediaSweepPorts = {
    custody: () => ({
      async sweep({ tenant, limit }) {
        swept.push({ tenant: encoded(tenant), limit })
        if (answer === 'throw') throw new Error('the custody broke')
        if (answer === 'fail') return { failure: { kind: 'unavailable', dependency: 'index' } }
        return { ok: answer }
      },
    }),
    limit: 7,
    againMs: 60_000,
  }
  return { ports, swept }
}

describe('one round of the media sweep for a tenant', () => {
  it('sweeps the tenant with the limit of the row, and rests when nothing can expire', async () => {
    const { ports, swept } = world({ removed: 2, more: false, next: null })
    expect(await sweepTenant(ports, text('1'))).toBe('rest')
    expect(swept).toEqual([{ tenant: text('1'), limit: 7 }])
  })

  it('comes at the instant the first row expires', async () => {
    const { ports } = world({ removed: 0, more: false, next: '2026-10-19T00:10:00.000Z' })
    expect(await sweepTenant(ports, text('1'))).toEqual({
      at: Date.parse('2026-10-19T00:10:00.000Z'),
    })
  })

  it('comes again after the wait of the row while something to delete is left, whatever expires later', async () => {
    const { ports } = world({ removed: 7, more: true, next: '2026-10-19T00:10:00.000Z' })
    expect(await sweepTenant(ports, text('1'))).toEqual({ after: 60_000 })
  })

  it.each(['fail', 'throw'] as const)(
    'throws when the sweep answers no result (%s): the round stays owed',
    async answer => {
      const { ports } = world(answer)
      await expect(sweepTenant(ports, text('1'))).rejects.toThrow()
    },
  )

  it('throws while media is not loaded', async () => {
    const { ports } = world({ removed: 0, more: false, next: null })
    await expect(sweepTenant({ ...ports, custody: () => undefined }, text('1'))).rejects.toThrow(
      'media is not there now',
    )
  })

  it('rests for a text that is no tenant, and sweeps nothing', async () => {
    const { ports, swept } = world({ removed: 0, more: false, next: null })
    expect(await sweepTenant(ports, 'not a tenant')).toBe('rest')
    expect(swept).toEqual([])
  })
})

describe('the key of a tenant', () => {
  it('keys a tenant the same however its text is written', () => {
    const one = text('1')
    const other = JSON.stringify({
      account: `acc_${'1'.repeat(26)}`,
      organization: `org_${'1'.repeat(26)}`,
    })
    expect(tenantKey(other)).toBe(tenantKey(one))
    expect(tenantKey('not a tenant')).toBeNull()
  })
})

describe('the rounds of the tenants this process holds', () => {
  const RETRY = { retryMs: 60_000, retryCapMs: 480_000 }
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve()
  }
  function rounds(answer: Swept | 'fail') {
    const time = simulatedTime({ wall: Date.parse('2026-10-19T00:00:00.000Z') })
    const { ports, swept } = world(answer)
    const held = new Set<string>()
    const warned: unknown[] = []
    const sweeps = heldSweeps(time.source, ports, () => [...held], {
      ...RETRY,
      warn: error => warned.push(error),
    })
    return { time, swept, held, warned, sweeps }
  }

  it('sweeps a tenant at a wake only while the tenant is held', async () => {
    const { swept, held, sweeps } = rounds({ removed: 0, more: false, next: null })
    sweeps.wake(text('1'))
    await settle()
    expect(swept).toEqual([])
    held.add(text('1'))
    sweeps.wake(text('1'))
    sweeps.wake(text('2'))
    await settle()
    expect(swept).toEqual([{ tenant: text('1'), limit: 7 }])
  })

  it('comes back at the first expiry while the tenant is held', async () => {
    const { time, swept, held, sweeps } = rounds({
      removed: 0,
      more: false,
      next: '2026-10-19T00:10:00.000Z',
    })
    held.add(text('1'))
    sweeps.wake(text('1'))
    await settle()
    time.advance(10 * 60_000)
    await settle()
    expect(swept).toHaveLength(2)
  })

  it('sweeps nothing at an expiry that comes after the hold ended, and waits for nothing more', async () => {
    const { time, swept, held, sweeps } = rounds({
      removed: 0,
      more: false,
      next: '2026-10-19T00:10:00.000Z',
    })
    held.add(text('1'))
    sweeps.wake(text('1'))
    await settle()
    held.delete(text('1'))
    time.advance(10 * 60_000)
    await settle()
    expect(swept).toHaveLength(1)
    expect(time.pending()).toBe(0)
  })

  it('warns of a sweep that did not answer and tries again after the wait of the row', async () => {
    const { time, swept, held, warned, sweeps } = rounds('fail')
    held.add(text('1'))
    sweeps.wake(text('1'))
    await settle()
    expect(warned).toHaveLength(1)
    time.advance(59_999)
    await settle()
    expect(swept).toHaveLength(1)
    time.advance(1)
    await settle()
    expect(swept).toHaveLength(2)
  })
})

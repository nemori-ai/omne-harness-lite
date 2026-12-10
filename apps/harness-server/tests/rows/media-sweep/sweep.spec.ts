import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { TenantDomainListing } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import {
  sweepTenant,
  tenantKey,
  tenantsToSweep,
  type MediaSweepPorts,
} from '../../../src/rows/media-sweep/sweep.ts'

const text = (digit: string) =>
  JSON.stringify({ organization: `org_${digit.repeat(26)}`, account: `acc_${digit.repeat(26)}` })
const entry = (tenant: string, kind: 'tenant' | 'system' = 'tenant') =>
  ({
    tenant,
    domain: {
      scope: kind === 'tenant' ? { kind, tenant } : { kind },
      transactionDomain: `d/${tenant}`,
    },
  }) as never
const ready = (...entries: never[]): TenantDomainListing => ({
  kind: 'ready',
  revision: '1',
  entries,
})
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

describe('the tenants the start sweeps', () => {
  it('are those that have a storage domain of their own, each by its one key', async () => {
    const listing = async () =>
      ready(entry(text('1')), entry(text('3'), 'system'), entry('not a tenant'), entry(text('2')))
    expect(await tenantsToSweep(listing)).toEqual([text('1'), text('2')])
  })

  it.each([
    ['is denied', async (): Promise<TenantDomainListing> => ({ kind: 'denied' })],
    [
      'is unavailable',
      async (): Promise<TenantDomainListing> => ({ kind: 'unavailable', diagnostic: 'off' }),
    ],
    ['breaks', async (): Promise<TenantDomainListing> => Promise.reject(new Error('off'))],
  ])('are not known when the listing %s: the start throws', async (_, listing) => {
    await expect(tenantsToSweep(listing)).rejects.toThrow()
  })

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

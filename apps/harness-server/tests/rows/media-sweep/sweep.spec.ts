import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import { sweepTenant, type MediaSweepPorts } from '../../../src/rows/media-sweep/sweep.ts'

const text = (digit: string) =>
  JSON.stringify({ organization: `org_${digit.repeat(26)}`, account: `acc_${digit.repeat(26)}` })
const tenantOf = (value: string): TenantId => {
  const parsed = tenantCodec.parse(value)
  if (!parsed.ok) throw new Error('not a tenant')
  return parsed.value
}

describe('one run of the media sweep for one tenant', () => {
  it('sweeps that tenant once, up to the limit of the row', async () => {
    const swept: { tenant: TenantId; limit: number }[] = []
    const ports: MediaSweepPorts = {
      custody: () => ({
        async sweep({ tenant, limit }) {
          swept.push({ tenant, limit })
          return { ok: { removed: 1, more: false } }
        },
      }),
      limit: 7,
    }
    await sweepTenant(ports, tenantOf(text('1')))
    expect(swept).toEqual([{ tenant: tenantOf(text('1')), limit: 7 }])
  })

  it('sweeps nobody while media is not loaded', async () => {
    let asked = 0
    const ports: MediaSweepPorts = {
      custody: () => {
        asked += 1
        return undefined
      },
      limit: 7,
    }
    await sweepTenant(ports, tenantOf(text('1')))
    expect(asked).toBe(1)
  })

  it('passes the custody failure to the caller', async () => {
    const ports: MediaSweepPorts = {
      custody: () => ({
        async sweep() {
          throw new Error('the custody broke')
        },
      }),
      limit: 7,
    }
    await expect(sweepTenant(ports, tenantOf(text('1')))).rejects.toThrow('the custody broke')
  })
})

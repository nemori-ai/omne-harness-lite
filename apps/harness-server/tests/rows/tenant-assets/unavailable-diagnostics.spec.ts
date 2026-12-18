import { describe, expect, it, vi } from 'vitest'
import type { AssetsLocal } from '@omne-harness/assets-local'
import { tenantCodec } from '@omne-harness/legal-identity'
import { publishActing } from '../../../src/rows/tenant-assets/acting.ts'
import { TenantAssetsHost } from '../../../src/rows/tenant-assets/host.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const encoded = tenantCodec.encode(TENANT)
if (!encoded.ok) throw new Error('fixture tenant')
const tenantText = encoded.value
const work = {
  kind: 'acting-for-tenant',
  actor: { kind: 'system', component: 'sessionWorkPrincipals' },
  tenant: TENANT,
  work: { owner: 'session', work: 'session-1' },
}

describe('an asset read that the admission cannot answer', () => {
  it('is unavailable, with a warning that says why', async () => {
    const warn = vi.fn()
    const acting = publishActing({
      verifier: { verify: async principal => ({ kind: 'verified', principal }) as never },
      standing: { read: async () => ({ kind: 'unavailable', diagnostic: 'standing store down' }) },
      warn,
    })
    expect(await acting.admit({ principal: work, tenant: tenantText })).toBe('unavailable')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toBe(
      'the admission of an asset access answered unavailable: standing store down',
    )
  })

  it('is unavailable, with a warning that the check threw', async () => {
    const warn = vi.fn()
    const acting = publishActing({
      verifier: { verify: async principal => ({ kind: 'verified', principal }) as never },
      standing: {
        read: () => {
          throw new RangeError('no standing')
        },
      },
      warn,
    })
    expect(await acting.admit({ principal: work, tenant: tenantText })).toBe('unavailable')
    expect(warn.mock.calls[0]?.[0]).toContain(
      'the admission of an asset access answered unavailable',
    )
  })
})

describe('the assets of a tenant that cannot be opened', () => {
  const opened = { close: async () => {} } as unknown as AssetsLocal

  it('are none, with a warning that names the tenant and the lookup it read', async () => {
    const warn = vi.fn()
    const host = new TenantAssetsHost({
      domains: { lookup: async () => ({ kind: 'unavailable', diagnostic: 'directory down' }) },
      open: async () => opened,
      warn,
    })
    expect(await host.open('alpha')).toBeUndefined()
    expect(warn.mock.calls).toEqual([
      ['the assets of tenant alpha were not opened: its domain lookup: directory down'],
    ])
  })

  it('are none, with a warning, when opening throws', async () => {
    const warn = vi.fn()
    const host = new TenantAssetsHost({
      domains: {
        lookup: async ({ tenant }) => ({
          kind: 'ready',
          domain: { scope: { kind: 'tenant', tenant }, transactionDomain: tenant },
        }),
      },
      open: async () => {
        throw new Error('the database broke')
      },
      warn,
    })
    expect(await host.open('alpha')).toBeUndefined()
    expect(warn.mock.calls).toEqual([
      ['the assets of tenant alpha were not opened: opening threw (Error)'],
    ])
  })

  it('are none, with a warning, once the host is closed', async () => {
    const warn = vi.fn()
    const host = new TenantAssetsHost({
      domains: { lookup: async () => ({ kind: 'unregistered' }) },
      open: async () => opened,
      warn,
    })
    await host.close()
    expect(await host.open('alpha')).toBeUndefined()
    expect(warn.mock.calls).toEqual([
      ['the assets of tenant alpha were not opened: the host is closed'],
    ])
  })

  it('are none, without a warning, for a tenant that never registered', async () => {
    const warn = vi.fn()
    const host = new TenantAssetsHost({
      domains: { lookup: async () => ({ kind: 'unregistered' }) },
      open: async () => opened,
      warn,
    })
    expect(await host.open('alpha')).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
  })
})

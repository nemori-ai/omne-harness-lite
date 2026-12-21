import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { BrowserCookie } from '@omne-harness/browser'
import { UNPROTECTED, createSecretVault } from '@omne-harness/settings-local/secrets'
import { keptTenantIdentity, STORAGE_PURPOSE } from '../../../src/rows/browser/tenant-identity.ts'
import { fixtureTenant } from '../../entry/support.ts'

const alice = fixtureTenant('a')
const bob = fixtureTenant('b')
const cookie = (name: string, domain: string, value = 'v'): BrowserCookie => ({
  name,
  value,
  domain,
  hostOnly: true,
  path: '/',
  secure: true,
  httpOnly: true,
  sameSite: 'lax',
  expires: null,
})

function vault() {
  const path = join(realpathSync(mkdtempSync(join(tmpdir(), 'identity-'))), 'vault.json')
  const created = createSecretVault({ keys: UNPROTECTED, path })
  if (created.kind !== 'open') throw new Error(`vault: ${created.kind}`)
  return created.vault
}

describe('the login state a tenant’s sessions share, in the secret custody', () => {
  it('keeps one entry per domain, reads them back whole, removes one and clears them all', async () => {
    const custody = vault()
    const log: string[] = []
    const kept = keptTenantIdentity(
      () => custody,
      alice,
      line => log.push(line),
    )
    await kept.put('a.test', [cookie('sid', 'a.test'), cookie('csrf', 'a.test')])
    await kept.put('b.test', [cookie('sid', 'b.test')])
    expect(await kept.load()).toEqual(
      new Map([
        ['a.test', [cookie('sid', 'a.test'), cookie('csrf', 'a.test')]],
        ['b.test', [cookie('sid', 'b.test')]],
      ]),
    )
    expect(
      await keptTenantIdentity(
        () => custody,
        bob,
        () => undefined,
      ).load(),
    ).toEqual(new Map())
    await kept.remove('b.test')
    expect([...((await kept.load()) as Map<string, unknown>).keys()]).toEqual(['a.test'])
    expect(await kept.clear()).toBe('cleared')
    expect(await kept.load()).toEqual(new Map())
    expect(log).toEqual([])
  })

  it('does not keep a domain whose cookies are larger than one entry, and says so', async () => {
    const log: string[] = []
    const kept = keptTenantIdentity(
      () => vault(),
      alice,
      line => log.push(line),
    )
    await kept.put('big.test', [cookie('sid', 'big.test', 'x'.repeat(70_000))])
    expect(log).toEqual(['the login state of big.test is not kept: too-long'])
  })

  it('cannot be read, cleared or written while the custody is away', async () => {
    const kept = keptTenantIdentity(
      () => undefined,
      alice,
      () => undefined,
    )
    expect(await kept.load()).toBe('unavailable')
    expect(await kept.clear()).toBe('unavailable')
    await expect(kept.put('a.test', [cookie('sid', 'a.test')])).rejects.toThrow()
    await expect(kept.remove('a.test')).rejects.toThrow()
  })

  it('keeps one bounded local-storage snapshot per origin under browser-tenant-storage', async () => {
    const custody = vault()
    const kept = keptTenantIdentity(
      () => custody,
      alice,
      () => undefined,
    )
    await kept.putStorage('https://a.test', { jwt: 'token-a' })
    await kept.putStorage('https://b.test', { deviceId: 'dev-b' })
    expect(await kept.loadStorage()).toEqual(
      new Map([
        ['https://a.test', { jwt: 'token-a' }],
        ['https://b.test', { deviceId: 'dev-b' }],
      ]),
    )
    const listed = custody.list({ layer: 'tenant', tenant: alice }, null, 200)
    if (typeof listed !== 'object' || !('entries' in listed))
      throw new Error('the custody refused the listing')
    expect(listed.entries.some(entry => entry.purpose === STORAGE_PURPOSE)).toBe(true)
    expect(listed.entries.filter(entry => entry.purpose === STORAGE_PURPOSE)).toHaveLength(2)
    expect(
      await keptTenantIdentity(
        () => custody,
        bob,
        () => undefined,
      ).loadStorage(),
    ).toEqual(new Map())
    await kept.removeStorage('https://a.test')
    expect([...((await kept.loadStorage()) as Map<string, unknown>).keys()]).toEqual([
      'https://b.test',
    ])
    expect(await kept.clear()).toBe('cleared')
    expect(await kept.loadStorage()).toEqual(new Map())
    expect(await kept.load()).toEqual(new Map())
  })
})

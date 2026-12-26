import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseInstant } from '@omne-harness/utc-instant'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserCookie } from '@omne-harness/browser'
import type {
  SecretBindingKey,
  SecretListEntry,
  SecretListPage,
  SecretRemoveResult,
  SecretUseOutcome,
} from '@omne-harness/settings'
import { UNPROTECTED, createSecretVault } from '@omne-harness/settings-local/secrets'
import {
  IDENTITY_PURPOSE,
  keptTenantIdentity,
  STORAGE_PURPOSE,
} from '../../../src/rows/browser/tenant-identity.ts'
import { REMEMBERED_OWNER } from '../../../src/rows/browser/remembered-secrets.ts'
import { custodyTextOf, type TrustedCustody } from '../../../src/rows/secret-custody/trusted.ts'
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

const identityKey = (domain: string, tenant = alice): SecretBindingKey => ({
  scope: { layer: 'tenant', tenant },
  target: { owner: REMEMBERED_OWNER, key: domain },
  purpose: IDENTITY_PURPOSE,
})
const storageKey = (origin: string, tenant = alice): SecretBindingKey => ({
  scope: { layer: 'tenant', tenant },
  target: { owner: REMEMBERED_OWNER, key: origin },
  purpose: STORAGE_PURPOSE,
})
const listed = (key: SecretBindingKey): SecretListEntry => ({
  target: key.target,
  purpose: key.purpose,
  presence: { kind: 'bound', life: 'active', configuredAt: null },
})
const storedText = (text: string) => {
  const made = custodyTextOf(text)
  if (!made.ok) throw new Error(`fixture text refused: ${made.reason}`)
  return made.value
}
const seed = (target: ReturnType<typeof vault>, key: SecretBindingKey, text: string) => {
  if (target.bind(key, storedText(text), null) !== 'written') throw new Error('seed refused')
}

function fakeCustody(input: {
  list?: (call: number) => SecretListPage | 'unavailable'
  use?: (key: SecretBindingKey) => SecretUseOutcome
  unbind?: (key: SecretBindingKey) => SecretRemoveResult
}) {
  const calls = { list: 0, use: [] as SecretBindingKey[], unbind: [] as SecretBindingKey[] }
  const custody: TrustedCustody = {
    bind() {
      return 'written'
    },
    list() {
      calls.list += 1
      return input.list?.(calls.list) ?? { entries: [], next: null }
    },
    use(key) {
      calls.use.push(key)
      return input.use?.(key) ?? 'missing'
    },
    unbind(key) {
      calls.unbind.push(key)
      return input.unbind?.(key) ?? 'removed'
    },
  }
  return { custody, calls }
}

afterEach(() => vi.restoreAllMocks())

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

  it('tells the sites it keeps something for and when somebody was last on one, opening no value, and forgets them with a clear', async () => {
    const custody = vault()
    const at = parseInstant('2026-12-23T00:00:00Z')
    if (!at.ok) throw new Error('the instant of the case')
    const kept = keptTenantIdentity(
      () => custody,
      alice,
      () => undefined,
      () => at.value,
    )
    await kept.put('.x.com', [cookie('sid', '.x.com')])
    await kept.put('ads.test', [cookie('id', 'ads.test')])
    await kept.putStorage('https://www.news.test', { a: 'b' })
    await kept.markUsed('x.com')
    const use = vi.spyOn(custody, 'use')
    expect(await kept.sites()).toEqual([
      { site: 'ads.test', how: 'other', usedAt: null },
      { site: 'news.test', how: 'opened', usedAt: null },
      { site: 'x.com', how: 'used', usedAt: at.value },
    ])
    expect(use).not.toHaveBeenCalled()
    expect([...((await kept.load()) as Map<string, unknown>).keys()].sort()).toEqual([
      '.x.com',
      'ads.test',
    ])
    await kept.unmarkUsed('x.com')
    expect(await kept.sites()).toContainEqual({ site: 'x.com', how: 'other', usedAt: null })
    await kept.markUsed('x.com')
    expect(await kept.clear()).toBe('cleared')
    expect(await kept.sites()).toEqual([])
    expect(custody.list({ layer: 'tenant', tenant: alice }, null, 10)).toMatchObject({
      entries: [],
    })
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
    expect(await kept.sites()).toBe('unavailable')
    await expect(kept.markUsed('a.test')).rejects.toThrow()
    await expect(kept.unmarkUsed('a.test')).rejects.toThrow()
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

  it('refuses cookie and storage payloads that are not the whole shape, and says so', async () => {
    const badCookies = ['{}', '[null]', '[42]', '[{"name":"sid"},{}]']
    for (const [index, payload] of badCookies.entries()) {
      const custody = vault()
      const log: string[] = []
      const kept = keptTenantIdentity(
        () => custody,
        alice,
        line => log.push(line),
      )
      const domain = `bad-${String(index)}.test`
      seed(custody, identityKey(domain), payload)
      expect(await kept.load()).toEqual(new Map())
      expect(log).toEqual([`the kept login state of ${domain} cannot be read`])
    }
    const badStorage = ['[]', '42', '"ab"', '{"a":1}', '{"a":null}']
    for (const [index, payload] of badStorage.entries()) {
      const custody = vault()
      const log: string[] = []
      const kept = keptTenantIdentity(
        () => custody,
        alice,
        line => log.push(line),
      )
      const origin = `https://bad-${String(index)}.test`
      seed(custody, storageKey(origin), payload)
      expect(await kept.loadStorage()).toEqual(new Map())
      expect(log).toEqual([`the kept site storage of ${origin} cannot be read`])
    }
  })

  it('keeps an empty cookie list and a storage snapshot of string values', async () => {
    const custody = vault()
    const log: string[] = []
    const kept = keptTenantIdentity(
      () => custody,
      alice,
      line => log.push(line),
    )
    await kept.put('empty.test', [])
    seed(custody, storageKey('https://ok.test'), '{"a":"b"}')
    expect(await kept.load()).toEqual(new Map([['empty.test', []]]))
    expect(await kept.loadStorage()).toEqual(new Map([['https://ok.test', { a: 'b' }]]))
    expect(log).toEqual([])
  })

  it('reads only this owner and purpose from the custody listing', async () => {
    const custody = vault()
    const log: string[] = []
    const kept = keptTenantIdentity(
      () => custody,
      alice,
      line => log.push(line),
    )
    await kept.put('a.test', [cookie('sid', 'a.test')])
    const foreignOwner: SecretBindingKey = {
      scope: { layer: 'tenant', tenant: alice },
      target: { owner: 'someone-else', key: 'foreign.test' },
      purpose: IDENTITY_PURPOSE,
    }
    const otherPurpose: SecretBindingKey = {
      scope: { layer: 'tenant', tenant: alice },
      target: { owner: REMEMBERED_OWNER, key: 'other.test' },
      purpose: 'another-purpose',
    }
    seed(custody, foreignOwner, JSON.stringify([cookie('sid', 'foreign.test')]))
    seed(custody, otherPurpose, JSON.stringify([cookie('sid', 'other.test')]))
    expect(await kept.load()).toEqual(new Map([['a.test', [cookie('sid', 'a.test')]]]))
    expect(log).toEqual([])
  })

  it('reads every domain across pages of the custody listing', async () => {
    const path = join(realpathSync(mkdtempSync(join(tmpdir(), 'identity-page-'))), 'vault.json')
    const seedEntries = Array.from({ length: 201 }, (_, index) => {
      const domain = `d${String(index).padStart(3, '0')}.test`
      return {
        key: identityKey(domain),
        secret: storedText(JSON.stringify([cookie('sid', domain)])),
        configuredAt: null,
      }
    })
    const created = createSecretVault({ keys: UNPROTECTED, path, seed: seedEntries })
    if (created.kind !== 'open') throw new Error(`vault: ${created.kind}`)
    const log: string[] = []
    const kept = keptTenantIdentity(
      () => created.vault,
      alice,
      line => log.push(line),
    )
    const loaded = await kept.load()
    expect(loaded).toBeInstanceOf(Map)
    const map = loaded as Map<string, unknown>
    expect(map.size).toBe(201)
    expect(map.get('d200.test')).toEqual([cookie('sid', 'd200.test')])
    expect(log).toEqual([])
  })

  it('answers unavailable when the custody cannot list, without feeling through entries', async () => {
    for (const operation of ['load', 'loadStorage', 'clear'] as const) {
      const fake = fakeCustody({
        list: call => (call === 1 ? 'unavailable' : { entries: [], next: null }),
      })
      const kept = keptTenantIdentity(
        () => fake.custody,
        alice,
        () => undefined,
      )
      expect(await kept[operation]()).toBe('unavailable')
      expect(fake.calls.use).toEqual([])
      expect(fake.calls.unbind).toEqual([])
    }
  })

  it('answers unavailable when reading a kept entry is unavailable', async () => {
    const identity = fakeCustody({
      list: () => ({ entries: [listed(identityKey('a.test'))], next: null }),
      use: () => 'unavailable',
    })
    expect(
      await keptTenantIdentity(
        () => identity.custody,
        alice,
        () => undefined,
      ).load(),
    ).toBe('unavailable')
    const storage = fakeCustody({
      list: () => ({ entries: [listed(storageKey('https://a.test'))], next: null }),
      use: () => 'unavailable',
    })
    expect(
      await keptTenantIdentity(
        () => storage.custody,
        alice,
        () => undefined,
      ).loadStorage(),
    ).toBe('unavailable')
  })

  it('answers unavailable when the custody cannot list origins while clearing', async () => {
    const fake = fakeCustody({
      list: call => (call === 1 ? { entries: [], next: null } : 'unavailable'),
    })
    const kept = keptTenantIdentity(
      () => fake.custody,
      alice,
      () => undefined,
    )
    expect(await kept.clear()).toBe('unavailable')
  })

  it('does not keep site storage larger than one entry, and says so', async () => {
    const custody = vault()
    const log: string[] = []
    const kept = keptTenantIdentity(
      () => custody,
      alice,
      line => log.push(line),
    )
    await kept.putStorage('https://big.test', { jwt: 'x'.repeat(70_000) })
    expect(log).toEqual(['the site storage of https://big.test is not kept: too-long'])
    expect(await kept.loadStorage()).toEqual(new Map())
  })

  it('says why a write or removal fails while the custody is away', async () => {
    const kept = keptTenantIdentity(
      () => undefined,
      alice,
      () => undefined,
    )
    await expect(kept.put('a.test', [cookie('sid', 'a.test')])).rejects.toThrow(
      'the login state of a.test: away',
    )
    await expect(kept.remove('a.test')).rejects.toThrow('the login state of a.test stays: away')
    await expect(kept.putStorage('https://a.test', { jwt: 'x' })).rejects.toThrow(
      'the site storage of https://a.test: away',
    )
    await expect(kept.removeStorage('https://a.test')).rejects.toThrow(
      'the site storage of https://a.test stays: away',
    )
  })

  it('accepts removing a domain or origin that is already absent', async () => {
    const kept = keptTenantIdentity(
      () => vault(),
      alice,
      () => undefined,
    )
    await expect(kept.remove('never.test')).resolves.toBeUndefined()
    await expect(kept.removeStorage('https://never.test')).resolves.toBeUndefined()
  })

  it('reports unavailable when a domain or origin cannot be removed, and clears when entries are already absent', async () => {
    const make = async () => {
      const custody = vault()
      const kept = keptTenantIdentity(
        () => custody,
        alice,
        () => undefined,
      )
      await kept.put('a.test', [cookie('sid', 'a.test')])
      await kept.putStorage('https://a.test', { jwt: 'token-a' })
      return custody
    }
    const domainFail = await make()
    vi.spyOn(domainFail, 'unbind').mockImplementation(key =>
      key.purpose === IDENTITY_PURPOSE ? 'not-written' : 'removed',
    )
    expect(
      await keptTenantIdentity(
        () => domainFail,
        alice,
        () => undefined,
      ).clear(),
    ).toBe('unavailable')
    const originFail = await make()
    vi.spyOn(originFail, 'unbind').mockImplementation(key =>
      key.purpose === STORAGE_PURPOSE ? 'not-written' : 'removed',
    )
    expect(
      await keptTenantIdentity(
        () => originFail,
        alice,
        () => undefined,
      ).clear(),
    ).toBe('unavailable')
    const absent = await make()
    vi.spyOn(absent, 'unbind').mockReturnValue('absent')
    expect(
      await keptTenantIdentity(
        () => absent,
        alice,
        () => undefined,
      ).clear(),
    ).toBe('cleared')
  })

  it('logs when the kept login state is lost', () => {
    const log: string[] = []
    const kept = keptTenantIdentity(
      () => undefined,
      alice,
      line => log.push(line),
    )
    kept.lost('the vault was replaced')
    expect(log).toEqual([
      'the login state changed since it was last kept is lost: the vault was replaced',
    ])
  })
})

it('gives back a page storage whole, a key named __proto__ too, and none that holds more than text', async () => {
  const custody = vault()
  const kept = keptTenantIdentity(
    () => custody,
    alice,
    () => undefined,
  )
  const text = '{"__proto__":"x","a":"b"}'
  await kept.putStorage('https://a.test', JSON.parse(text) as Record<string, string>)
  seed(custody, storageKey('https://b.test'), '{"a":1}')
  const read = (await kept.loadStorage()) as Map<string, unknown>
  expect(JSON.stringify(read.get('https://a.test'))).toBe(text)
  expect(read.has('https://b.test')).toBe(false)
})

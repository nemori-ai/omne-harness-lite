import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { parseSecretText, type SecretBindingKey, type SecretText } from '@omne-harness/settings'
import { UNPROTECTED, createSecretVault } from '@omne-harness/settings-local/secrets'
import { afterEach, describe, expect, it } from 'vitest'
import { localOperatorLayer } from '../../../src/local/operator-defaults.ts'
import { resolveLocations } from '../../../src/local/locations.ts'
import { providerCredentialKey, releaseProvider } from '../../../src/assets/model-providers.ts'
import { serveProfile } from '../../../src/profile.ts'
import { defineRow, rowDeclarationOf } from '../../../src/row.ts'
import {
  SettingsSecretCustodyService,
  secretCustodyConfig,
  secretCustodyRow,
  settingsSecretCustodyKey,
} from '../../../src/rows/secret-custody/index.ts'
import type { RowId } from '../../../src/types.ts'
import { serveOnce } from '../../fixtures/serve/harness.ts'
import { TENANT } from '../model/support.ts'

const OFFICIAL = 'synth-official-sentinel-3b1c'
const TENANT_SECRET = 'synth-tenant-sentinel-8e2d'
const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function vaultPath(): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'secret-custody-row-')))
  directories.push(directory)
  return join(directory, 'model-vault.json')
}

function apiKey(scope: SecretBindingKey['scope']): SecretBindingKey {
  const provider = releaseProvider('openrouter')
  if (provider === undefined) throw new Error('the release holds no openrouter provider')
  return providerCredentialKey(provider, scope, 'apiKey')
}
const officialKey = (): SecretBindingKey => apiKey({ layer: 'official' })
const tenantKey = (): SecretBindingKey => apiKey({ layer: 'tenant', tenant: TENANT })

function writeVault(path: string): void {
  const created = createSecretVault({
    keys: UNPROTECTED,
    path,
    seed: [
      { key: officialKey(), secret: text(OFFICIAL), configuredAt: null },
      { key: tenantKey(), secret: text(TENANT_SECRET), configuredAt: null },
    ],
  })
  if (created.kind !== 'open') throw new Error(`test vault: ${created.kind}`)
  created.vault.close()
}

function text(raw: string): SecretText {
  const parsed = parseSecretText(raw)
  if (!parsed.ok) throw new Error(`fixture secret ${parsed.reason}`)
  return parsed.value
}

const PROBE = 'secret-probe' as RowId
const plugins = { secretCustodyRow }

function probeRow(capture: (ctx: Context) => void) {
  return defineRow({
    row: PROBE,
    implementation: 'real',
    manifest: { provides: [], injects: [settingsSecretCustodyKey], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin: {
      name: 'secret-probe',
      inject: [settingsSecretCustodyKey],
      apply(ctx: Context) {
        capture(ctx)
      },
    },
  })
}

async function withRow<T>(
  path: string,
  visibility: ReadonlyMap<RowId, readonly string[]>,
  use: (service: SettingsSecretCustodyService) => T,
  keys: 'platform' | 'none' = 'none',
) {
  const stop = new AbortController()
  let ready: (ctx: Context) => void = () => {}
  const captured = new Promise<Context>(resolve => {
    ready = resolve
  })
  const running = serveOnce({
    distribution: {
      rows: [
        { id: 'secret-custody', plugin: 'secretCustodyRow', config: { path, keys } },
        { id: PROBE, plugin: 'probe', config: {} },
      ],
    },
    plugins: { ...plugins, probe: probeRow(ready) },
    visibility,
    stopAfterStartup: false,
    stop: stop.signal,
    readinessTimeoutMs: 30_000,
    shutdownDeadlineMs: 10_000,
  })
  try {
    const ctx = await Promise.race([
      captured,
      running.then(run => {
        throw new Error(`the tree ended before the probe ran: ${JSON.stringify(run.stderr)}`)
      }),
    ])
    const service = ctx.get(settingsSecretCustodyKey) as SettingsSecretCustodyService
    const value = use(service)
    stop.abort('test done')
    return { value, run: await running }
  } catch (error) {
    stop.abort('test failed')
    await running.catch(() => undefined)
    throw error
  }
}

const RELEASE_TABLE = serveProfile().visibility
const SEES_KEY: ReadonlyMap<RowId, readonly string[]> = new Map([
  ...RELEASE_TABLE,
  ['secret-custody' as RowId, [settingsSecretCustodyKey]],
  [PROBE, [settingsSecretCustodyKey]],
])

describe('the secret-custody row', () => {
  it('declares the trusted key, no inject and no shutdown phase', () => {
    expect(rowDeclarationOf(secretCustodyRow)).toEqual({
      row: 'secret-custody',
      implementation: 'real',
      swap: {
        way: 'restart',
        why: 'it opens the vault file under its lock, one holder per process',
      },
      manifest: {
        provides: ['settingsSecretCustody'],
        injects: [],
        phase: null,
        sameProviderGroup: null,
      },
      lifecycle: { kind: 'none' },
    })
  })

  it('serves a vault file: the official and the tenant secret of a provider item, with no value on the read faces', async () => {
    const path = vaultPath()
    writeVault(path)
    const { value, run } = await withRow(path, SEES_KEY, service => {
      expect(service).toBeInstanceOf(SettingsSecretCustodyService)
      return {
        official: service.describe(officialKey()),
        officialValue: service.use(officialKey()),
        tenant: service.describe(tenantKey()),
        tenantValue: service.use(tenantKey()),
        listed: service.list({ layer: 'tenant', tenant: TENANT }, null, 10),
        other: service.use({ ...tenantKey(), purpose: 'model-send' }),
      }
    })
    expect(run.state('secret-custody')).toMatchObject({ state: 'ACTIVE', missing: [] })
    expect(value.official).toMatchObject({ kind: 'bound', life: 'active', configuredAt: null })
    expect(value.officialValue).toEqual({ kind: 'secret', value: OFFICIAL })
    expect(value.tenant).toMatchObject({ kind: 'bound', life: 'active' })
    expect(value.tenantValue).toEqual({ kind: 'secret', value: TENANT_SECRET })
    expect(value.other).toBe('missing')
    const shown = inspect([value.official, value.tenant, value.listed], { depth: null })
    expect(shown).not.toContain(OFFICIAL)
    expect(shown).not.toContain(TENANT_SECRET)
    expect(run.result.exitCode).toBe(0)
  })

  it('writes through the management face into the same file the model credential row reads', async () => {
    const path = vaultPath()
    writeVault(path)
    const key: SecretBindingKey = {
      scope: { layer: 'tenant', tenant: TENANT },
      target: { owner: 'tool', key: 'Web/exa.apiKey' },
      purpose: 'setting',
    }
    const { value } = await withRow(path, SEES_KEY, service => ({
      written: service.bind(key, text('synth-setting-sentinel-5f0a'), null),
      shown: service.describe(key),
      removed: service.unbind(key),
      after: service.describe(key),
    }))
    expect(value).toEqual({
      written: 'written',
      shown: { kind: 'bound', life: 'active', configuredAt: null },
      removed: 'removed',
      after: { kind: 'unbound' },
    })
    const stored = JSON.parse(readFileSync(path, 'utf8')) as {
      version: number
      bindings: unknown[]
    }
    expect(stored.version).toBe(3)
    expect(stored.bindings).toHaveLength(2)
  })

  it('keeps the key trusted: a row the table does not list cannot inject it', async () => {
    const path = vaultPath()
    writeVault(path)
    const onlyProvider: ReadonlyMap<RowId, readonly string[]> = new Map([
      ...RELEASE_TABLE,
      ['secret-custody' as RowId, [settingsSecretCustodyKey]],
    ])
    await expect(withRow(path, onlyProvider, () => 0)).rejects.toThrow(
      /injects trusted name .{1,2}settingsSecretCustody.{1,2}, which it cannot see/,
    )
  })

  it('on a file that cannot be read it loads, reads unavailable, writes not-written, and leaves the bytes', async () => {
    const path = vaultPath()
    writeFileSync(path, '{not json')
    const { value, run } = await withRow(path, SEES_KEY, service => ({
      described: service.describe(officialKey()),
      used: service.use(officialKey()),
      written: service.bind(officialKey(), text('synth-new-sentinel-9c4b'), null),
    }))
    expect(run.state('secret-custody')).toMatchObject({ state: 'ACTIVE' })
    expect(value).toEqual({ described: 'unavailable', used: 'unavailable', written: 'not-written' })
    expect(readFileSync(path, 'utf8')).toBe('{not json')
  })

  it.runIf(process.platform === 'darwin')(
    'with the keys of a platform that has a key store, a vault without protection is unavailable and stays as it was',
    async () => {
      const path = vaultPath()
      writeVault(path)
      const before = readFileSync(path, 'utf8')
      const { value, run } = await withRow(
        path,
        SEES_KEY,
        service => ({
          used: service.use(officialKey()),
          written: service.bind(officialKey(), text('synth-new-sentinel-9c4b'), null),
        }),
        'platform',
      )
      expect(run.state('secret-custody')).toMatchObject({ state: 'ACTIVE' })
      expect(value).toEqual({ used: 'unavailable', written: 'not-written' })
      expect(readFileSync(path, 'utf8')).toBe(before)
    },
  )

  it('refuses a configuration without a path, without its keys, with an unknown key, or with a lock wait that is not a count', () => {
    const validate = (value: unknown) => secretCustodyConfig['~standard'].validate(value)
    expect(validate({ keys: 'none' })).toMatchObject({ issues: [{ path: ['path'] }] })
    expect(validate({ path: '', keys: 'none' })).toMatchObject({ issues: [{ path: ['path'] }] })
    expect(validate({ path: '/v' })).toMatchObject({ issues: [{ path: ['keys'] }] })
    expect(validate({ path: '/v', keys: 'keychain' })).toMatchObject({
      issues: [{ path: ['keys'] }],
    })
    expect(validate({ path: '/v', keys: 'none', lockWaitMs: -1 })).toMatchObject({
      issues: [{ path: ['lockWaitMs'] }],
    })
    expect(validate({ path: '/v', keys: 'none', lockWaitMs: 1.5 })).toMatchObject({
      issues: [{ path: ['lockWaitMs'] }],
    })
    expect(validate({ path: '/v', keys: 'none', other: 1 })).toHaveProperty('issues')
    expect(validate({ path: '/v', keys: 'platform', lockWaitMs: 2000 })).toStrictEqual({
      value: { path: '/v', keys: 'platform', lockWaitMs: 2000 },
    })
    expect(validate({ path: '/v', keys: 'none' })).toStrictEqual({
      value: { path: '/v', keys: 'none' },
    })
  })
})

describe('the operator layer of the local profile', () => {
  const memberDir = fileURLToPath(new URL('../../..', import.meta.url))
  const distribution = JSON.parse(
    readFileSync(join(memberDir, 'config', 'serve.distribution.json'), 'utf8'),
  ) as { rows: { id: string; plugin: string; config?: Record<string, unknown> }[] }

  function layerOver(rows: typeof distribution.rows) {
    const located = resolveLocations({
      platform: 'linux',
      env: { OMNE_SERVER_HOME: '/h' },
      home: '/u',
    })
    if (located.kind !== 'located') throw new Error('fixture')
    return localOperatorLayer({
      distribution: { ...distribution, rows },
      locations: located.locations,
      settings: {
        version: 1,
        port: 8965,
        workspace: '/h/ws',
        shell: '/bin/bash',
        shellEnvironment: {},
      },
      shutdownDeadlineMs: 10_000,
      platform: 'linux',
    })
  }

  it('names the vault path from the location resolution for the row, once the release lists it', () => {
    const withRow = layerOver([
      ...distribution.rows,
      { id: 'secret-custody', plugin: 'secretCustodyRow', config: {} },
    ])
    expect(withRow.ops.find(op => op.id === 'secret-custody')?.config).toEqual({
      path: '/h/state/model-vault.json',
      keys: 'platform',
    })
    expect(withRow.ops.find(op => op.id === 'model-credential')).toBeUndefined()
  })

  it('leaves the row out while the release does not list it, so the layer replaces no unknown row', () => {
    const without = layerOver(distribution.rows.filter(r => r.id !== 'secret-custody'))
    expect(without.ops.find(op => op.id === 'secret-custody')).toBeUndefined()
  })
})

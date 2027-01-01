import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { Context } from '@deepseek-ai/cordis'
import { referenceAdmissionCheck } from '@omne-harness/authorization'
import {
  inProcessPrincipalAuthority,
  type ActingForTenantPrincipal,
  type TenantStandingReading,
  type TenantStandingSource,
} from '@omne-harness/identity'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SecretSettings } from '../../../src/rows/settings/ports.ts'
import {
  createSettingsSecretItems,
  parseSecretText,
  type SettingsHolding,
} from '@omne-harness/settings'
import {
  UNPROTECTED,
  createSecretVault,
  type SecretVault,
} from '@omne-harness/settings-local/secrets'
import { canonicalDigest } from '@omne-harness/tool'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import { deriveDefinition, judgeToolDefinition } from '@omne-harness/tool-contract/provider'
import { afterEach, describe, expect, it } from 'vitest'
import { systemTime } from '@omne-harness/time-source'
import { readInstant } from '../../../src/entry/time.ts'
import {
  ReleaseToolContributionAuthority,
  loadProductionRelease,
  releaseOf,
  rememberReleaseDefinition,
} from '../../../src/entry/tool-release.ts'
import { governanceOf, type ToolReleaseSnapshot } from '../../../src/entry/tool-release-manifest.ts'
import { serveProfile } from '../../../src/profile.ts'
import { defineRow, rowDeclarationOf } from '../../../src/row.ts'
import { createSettingsGuard } from '../../../src/rows/authorization/settings-access.ts'
import { secretCustodyRow } from '../../../src/rows/secret-custody/index.ts'
import { createSecretSettings } from '../../../src/rows/settings/secret-settings.ts'
import { releaseSearchConfigurations } from '../../../src/rows/web-search/category.ts'
import { boundCustody } from '../../../src/rows/settings/bound-keys.ts'
import { SEARCH_KEYS, searchCredentialKey } from '../../../src/rows/web-search/credentials.ts'
import { releaseProvider } from '../../../src/assets/model-providers.ts'
import { holdingKey, officialHolding, toolAsset } from '../../../src/assets/official-holdings.ts'
import {
  SettingsSecretItemsService,
  createReleaseSettingsRegistry,
  settingsRow,
  settingsSecretItemsKey,
} from '../../../src/rows/settings/index.ts'
import type { RowId } from '../../../src/types.ts'
import { fixtureTenant, okOf } from '../../entry/support.ts'
import { serveOnce } from '../../fixtures/serve/harness.ts'
import { TEST_CONSTRUCTION, releaseFixture, tree } from '../tool-host/support.ts'

function toolHolding(definition: ToolDefinition): SettingsHolding | null {
  const held = officialHolding(toolAsset(definition))
  return held.kind === 'declared' ? held.ref.holding : null
}

const SENTINEL = 'exa-sentinel-row-7f31c2'
const A = fixtureTenant('a')
const B = fixtureTenant('b')
const WEB = { category: 'web-search', name: 'Exa' }
const SEARCH = releaseSearchConfigurations()[0]!
const SEARCH_HOLDING = 'harness.preinstalled.web-search.Exa'
const searchKey = (scope: Parameters<typeof holdingKey>[0]) =>
  searchCredentialKey(
    holdingKey(scope, SEARCH.holding.ref.holding, ITEM),
    { target: 'https://api.exa.ai/search' },
    SEARCH_HOLDING,
  )
const ITEM = 'apiKey'
const FAL = releaseProvider('fal')?.holding?.ref
const JINA = releaseProvider('jina')?.holding?.ref
const OPENROUTER = releaseProvider('openrouter')?.holding?.ref
const OPENAI = releaseProvider('openai')?.holding?.ref
if (FAL === undefined || OPENROUTER === undefined || OPENAI === undefined)
  throw new Error('fixture: the release holds no fal, openrouter or openai provider')

const authority = inProcessPrincipalAuthority()
const system = okOf(authority.issuer.issueSystem({ component: 'server-entry' }), 'system')
function acting(tenant: TenantId, owner = 'identity-login'): ActingForTenantPrincipal {
  return okOf(
    authority.issuer.issueActingForTenant({
      actor: system,
      tenant,
      work: { owner, work: 'lgn_t' },
    }),
    'acting',
  )
}

type StandingMode = 'member' | 'not-member' | 'unavailable'
function readingOf(mode: StandingMode): TenantStandingReading {
  const evidence = { record: 'standing/test', revision: '1' }
  if (mode === 'member')
    return {
      kind: 'member',
      role: { role: 'member', model: { model: 'm', revision: '1' } },
      qualifications: [],
      evidence,
    }
  if (mode === 'not-member') return { kind: 'not-member', evidence }
  return { kind: 'unavailable', diagnostic: 'closed' }
}

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function openVault(): { path: string; vault: SecretVault } {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'settings-row-')))
  directories.push(directory)
  const path = join(directory, 'model-vault.json')
  const created = createSecretVault({ keys: UNPROTECTED, path })
  if (created.kind !== 'open') throw new Error(`fixture vault ${created.kind}`)
  return { path, vault: created.vault }
}

function webDefinition(root: Context): ToolDefinition {
  const release = releaseOf(root)
  if (release.kind !== 'trusted') throw new Error('fixture release')
  const entry = release.manifest.entries.find(candidate => candidate.asset.name === 'Web')
  if (entry === undefined) throw new Error('fixture Web entry')
  const author = okOf(
    release.modules.webToolModule.createAuthor(tree(TEST_CONSTRUCTION.Web)),
    'author',
  )
  return okOf(
    judgeToolDefinition(deriveDefinition(governanceOf(entry), author.facts)),
    'definition',
  )
}

function rememberWeb(root: Context): ToolDefinition {
  const definition = webDefinition(root)
  const release = releaseOf(root)
  if (release.kind !== 'trusted') throw new Error('fixture release')
  if (!rememberReleaseDefinition(root, release.generation, definition))
    throw new Error('fixture: the Web definition was not remembered')
  return definition
}

async function world() {
  const fixture = await releaseFixture()
  const { path, vault } = openVault()
  const flags = { standing: 'member' as StandingMode, admission: true }
  const standing: TenantStandingSource = { read: () => Promise.resolve(readingOf(flags.standing)) }
  const admission = referenceAdmissionCheck({
    verifier: authority.verifier,
    standing,
    permits: null,
  })
  const guard = createSettingsGuard(() => (flags.admission ? admission : undefined))
  const registry = createReleaseSettingsRegistry(fixture.root)
  const items = createSettingsSecretItems({
    declarations: { snapshot: () => registry.snapshot() },
    custody: boundCustody(
      vault,
      () => SEARCH_KEYS,
      [
        {
          owner: { kind: 'asset', ...WEB },
          item: 'target',
          revision: '0',
          declaration: {
            title: 'Target',
            purpose: 'Search target',
            appliesAt: 'next-read',
            clearEffect: 'Default target',
            group: { id: 'search', title: 'Search', description: 'Search' },
          },
          kind: 'ordinary',
          valueSchema: { type: 'string' },
          default: { kind: 'set', value: 'https://api.exa.ai/search' },
          own: { kind: 'unset' },
          effective: {
            value: { kind: 'set', value: 'https://api.exa.ai/search' },
            source: 'default',
          },
          lockedBy: null,
          editable: { kind: 'yes' },
        },
      ],
      [{ ref: SEARCH.holding.ref, holdingRef: SEARCH_HOLDING }],
    ),
    resolve: asset => registry.holdings(asset),
  })
  const port: SecretSettings = createSecretSettings({
    items: async () => items,
    qualify: input => guard.qualify(input),
    now: () => readInstant(systemTime()),
  })
  const close = () => fixture.root.fiber.dispose()
  return { root: fixture.root, path, vault, flags, registry, port, close }
}

type Access = Readonly<{ principal: never; tenant: TenantId }>
const on = (principal: unknown, tenant: TenantId): Access => ({
  principal: principal as never,
  tenant,
})
const at = (access: Access, asset: { category?: string; name: string }, item: string) => ({
  ...access,
  asset,
  item,
})

const webView = (own: string, official: string) => ({
  owner: { kind: 'asset', ...WEB },
  item: ITEM,
  revision: '0',
  declaration: {
    title: 'API 密钥',
    purpose: expect.any(String),
    appliesAt: expect.any(String),
    clearEffect: expect.any(String),
    group: { id: expect.any(String), title: expect.any(String), description: expect.any(String) },
  },
  kind: 'secret',
  own,
  official,
  editable: { kind: 'yes' },
})

describe('the settings row: registry, secret items and governance', () => {
  it('declares search configuration secrets independently of the Web author', async () => {
    const w = await world()
    try {
      const access = on(acting(A), A)
      expect(w.registry.holdings({ category: 'web-search', name: 'Exa' })).toEqual([
        SEARCH.holding.ref,
      ])
      expect(await w.port.list({ ...access, asset: WEB })).toEqual({
        kind: 'listed',
        items: [webView('unset', 'unset')],
      })
      expect(
        await w.port.set({
          ...at(access, { category: 'tool', name: 'Web' }, 'exa.apiKey'),
          secret: SENTINEL,
        }),
      ).toEqual({ kind: 'not-visible' })
      rememberWeb(w.root)
      expect(w.registry.holdings({ category: 'tool', name: 'Web' })).toHaveLength(1)
      expect(await w.port.list({ ...access, asset: { category: 'tool', name: 'Web' } })).toEqual({
        kind: 'listed',
        items: [],
      })
    } finally {
      await w.close()
    }
  })

  it('writes the acting tenant scope under the same key the Web attachment reads, shows and clears it', async () => {
    const w = await world()
    try {
      rememberWeb(w.root)
      const access = on(acting(A), A)
      const written = await w.port.set({ ...at(access, WEB, ITEM), secret: ` ${SENTINEL} ` })
      expect(written).toEqual({ kind: 'written', revision: '0' })
      expect(w.vault.list({ layer: 'official' }, null, 10)).toEqual({ entries: [], next: null })
      const bound = w.vault.list({ layer: 'tenant', tenant: A }, null, 10)
      expect(bound).toMatchObject({
        entries: [{ purpose: 'setting', presence: { kind: 'bound', life: 'active' } }],
      })
      if (typeof bound === 'string') throw new Error(`vault list ${bound}`)
      expect(bound.entries[0]?.presence).not.toMatchObject({ configuredAt: null })
      const shown = await w.port.describe(at(access, WEB, ITEM))
      expect(shown).toEqual({ kind: 'described', item: webView('available', 'unset') })
      const listed = await w.port.list({ ...access, asset: { name: 'Exa' } })
      expect(listed).toEqual({ kind: 'listed', items: [webView('available', 'unset')] })
      expect(inspect({ written, shown, listed }, { depth: null })).not.toContain(SENTINEL)
      expect(await w.port.clear(at(access, WEB, ITEM))).toEqual({ kind: 'written', revision: '0' })
      expect(await w.port.clear(at(access, WEB, ITEM))).toEqual({ kind: 'no-change' })
      expect(await w.port.describe(at(access, WEB, ITEM))).toEqual({
        kind: 'described',
        item: webView('unset', 'unset'),
      })
      expect(readFileSync(w.path, 'utf8')).not.toContain(SENTINEL)
    } finally {
      await w.close()
    }
  })

  it('reads presence from the custody now: a binding removed behind its back shows unbound at once', async () => {
    const w = await world()
    try {
      rememberWeb(w.root)
      const holding = SEARCH.holding.ref.holding
      if (holding === null) throw new Error('fixture holding')
      const access = on(acting(A), A)
      expect((await w.port.set({ ...at(access, WEB, ITEM), secret: SENTINEL })).kind).toBe(
        'written',
      )
      expect(w.vault.unbind(searchKey({ layer: 'tenant', tenant: A }))).toBe('removed')
      expect(await w.port.describe(at(access, WEB, ITEM))).toEqual({
        kind: 'described',
        item: webView('unset', 'unset'),
      })
      expect(await w.port.list({ ...access, asset: { name: 'Exa' } })).toMatchObject({
        items: [{ item: ITEM, own: 'unset' }],
      })
    } finally {
      await w.close()
    }
  })

  it('shows the official layer beside the own one, and a tenant set or clear never touches it', async () => {
    const w = await world()
    try {
      rememberWeb(w.root)
      const holding = SEARCH.holding.ref.holding
      if (holding === null) throw new Error('fixture holding')
      const officialKey = searchKey({ layer: 'official' })
      const secret = parseSecretText('official-test-secret')
      if (!secret.ok) throw new Error('fixture secret')
      expect(w.vault.bind(officialKey, secret.value, null)).toBe('written')
      const officialBefore = w.vault.describe(officialKey)
      const access = on(acting(A), A)
      expect(await w.port.describe(at(access, WEB, ITEM))).toEqual({
        kind: 'described',
        item: webView('unset', 'available'),
      })
      expect(await w.port.list({ ...access, asset: { name: 'Exa' } })).toMatchObject({
        items: [{ item: ITEM, own: 'unset', official: 'available' }],
      })
      expect((await w.port.set({ ...at(access, WEB, ITEM), secret: SENTINEL })).kind).toBe(
        'written',
      )
      expect(w.vault.describe(officialKey)).toEqual(officialBefore)
      expect(await w.port.describe(at(access, WEB, ITEM))).toMatchObject({
        item: { own: 'available', official: 'available' },
      })
      expect(await w.port.clear(at(access, WEB, ITEM))).toEqual({ kind: 'written', revision: '0' })
      expect(await w.port.clear(at(access, WEB, ITEM))).toEqual({ kind: 'no-change' })
      expect(w.vault.describe(officialKey)).toEqual(officialBefore)
      expect(w.vault.use(officialKey)).toEqual({ kind: 'secret', value: secret.value })
    } finally {
      await w.close()
    }
  })

  it('another tenant, a work principal, a system principal and a forged principal are denied before the vault', async () => {
    const w = await world()
    try {
      rememberWeb(w.root)
      expect(await w.port.set({ ...at(on(acting(B), B), WEB, ITEM), secret: 'bob-own' })).toEqual({
        kind: 'written',
        revision: '0',
      })
      const before = readFileSync(w.path, 'utf8')
      const refused = [
        on(acting(A), B),
        on(acting(B, 'session'), B),
        on(system as unknown as ActingForTenantPrincipal, B),
        on({ ...acting(B) }, B),
      ]
      for (const access of refused) {
        expect(await w.port.set({ ...at(access, WEB, ITEM), secret: SENTINEL })).toEqual({
          kind: 'denied',
        })
        expect(await w.port.clear(at(access, WEB, ITEM))).toEqual({ kind: 'denied' })
        expect(await w.port.describe(at(access, WEB, ITEM))).toEqual({ kind: 'denied' })
        expect(await w.port.list(access)).toEqual({ kind: 'denied' })
      }
      expect(readFileSync(w.path, 'utf8')).toBe(before)
      expect(before).not.toContain(SENTINEL)
    } finally {
      await w.close()
    }
  })

  it('a tenant that is not a member is denied; an unknown standing or a missing check is unavailable', async () => {
    const w = await world()
    try {
      rememberWeb(w.root)
      const access = on(acting(A), A)
      const before = readFileSync(w.path, 'utf8')
      w.flags.standing = 'not-member'
      expect(await w.port.set({ ...at(access, WEB, ITEM), secret: SENTINEL })).toEqual({
        kind: 'denied',
      })
      w.flags.standing = 'unavailable'
      expect(await w.port.set({ ...at(access, WEB, ITEM), secret: SENTINEL })).toEqual({
        kind: 'unavailable',
      })
      w.flags.standing = 'member'
      w.flags.admission = false
      expect(await w.port.describe(at(access, WEB, ITEM))).toEqual({ kind: 'unavailable' })
      expect(readFileSync(w.path, 'utf8')).toBe(before)
    } finally {
      await w.close()
    }
  })

  it('follows the release generation: after a reload with a new Web definition, items reflect the new definition', async () => {
    const snapshot = await loadProductionRelease()
    if (snapshot.kind !== 'trusted') throw new Error('fixture release')
    const root = new Context()
    const installAuthority = (release: ToolReleaseSnapshot) =>
      root.plugin({
        name: 'release-authority',
        apply: (ctx: Context) => {
          new ReleaseToolContributionAuthority(ctx, release, () => null)
        },
      })
    const { vault } = openVault()
    const scope = { layer: 'tenant', tenant: A } as const
    try {
      const first = await installAuthority(snapshot)
      const registry = createReleaseSettingsRegistry(root)
      const items = createSettingsSecretItems({
        declarations: { snapshot: () => registry.snapshot() },
        custody: vault,
        resolve: asset => registry.holdings(asset),
      })
      const definition = webDefinition(root)
      expect(rememberReleaseDefinition(root, snapshot.generation, definition)).toBe(true)
      const webItems = () => {
        const listed = items.items({ scope })
        return typeof listed === 'string'
          ? listed
          : listed.filter(
              entry =>
                entry.itemId === ITEM &&
                entry.asset.category === 'web-search' &&
                entry.asset.name === 'Exa',
            )
      }
      expect(webItems()).toMatchObject([{ itemId: ITEM, title: 'API 密钥' }])
      const before = registry.snapshot().definitions.map(entry => entry.version)
      expect(before).toHaveLength(5 + releaseSearchConfigurations().length)

      const next: ToolDefinition = structuredClone(definition)
      ;(next.adoption as { digest: string }).digest = `${definition.adoption.digest}-next`
      const item = next.declarations.settings?.items[0]
      if (item === undefined) throw new Error('fixture: the Web definition declares no item')
      ;(item.presentation as { title: string }).title = 'Search configuration (next)'
      const generation = `${snapshot.generation}-next`
      const reloaded: ToolReleaseSnapshot = {
        ...snapshot,
        generation,
        manifest: {
          ...snapshot.manifest,
          generation,
          entries: snapshot.manifest.entries.map(entry =>
            entry.asset.name === 'Web' ? { ...entry, definition: canonicalDigest(next) } : entry,
          ),
        },
      }
      await first.dispose()
      await installAuthority(reloaded)
      expect(rememberReleaseDefinition(root, generation, next)).toBe(true)
      expect(webItems()).toMatchObject([{ itemId: ITEM, title: 'API 密钥' }])
      const after = registry.snapshot().definitions.map(entry => entry.version)
      expect(after).toHaveLength(5 + releaseSearchConfigurations().length)
      expect(after).not.toEqual(before)
      expect(registry.holdings()).toEqual([
        OPENROUTER,
        OPENAI,
        FAL,
        JINA,
        ...releaseSearchConfigurations().map(item => item.holding.ref),
        {
          asset: { category: 'tool', name: 'Web' },
          holding: toolHolding(next),
        },
      ])
    } finally {
      await root.fiber.dispose()
    }
  })

  it('a text that is not a secret text, an undeclared item and an unknown asset write nothing', async () => {
    const w = await world()
    try {
      rememberWeb(w.root)
      const access = on(acting(A), A)
      const before = readFileSync(w.path, 'utf8')
      expect(await w.port.set({ ...at(access, WEB, ITEM), secret: 'bad\u0007text' })).toEqual({
        kind: 'invalid',
      })
      expect(await w.port.set({ ...at(access, WEB, 'exa.other'), secret: SENTINEL })).toEqual({
        kind: 'not-visible',
      })
      expect(await w.port.set({ ...at(access, { name: 'Nope' }, ITEM), secret: SENTINEL })).toEqual(
        { kind: 'not-visible' },
      )
      expect(await w.port.describe(at(access, WEB, 'exa.other'))).toEqual({ kind: 'not-visible' })
      expect(await w.port.clear(at(access, { name: 'Nope' }, ITEM))).toEqual({
        kind: 'not-visible',
      })
      expect(readFileSync(w.path, 'utf8')).toBe(before)
    } finally {
      await w.close()
    }
  })
})

const PROBE = 'settings-probe' as RowId
function probeRow(capture: (ctx: Context) => void) {
  return defineRow({
    row: PROBE,
    implementation: 'real',
    manifest: { provides: [], injects: [settingsSecretItemsKey], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin: {
      name: 'settings-probe',
      inject: [settingsSecretItemsKey],
      apply(ctx: Context) {
        capture(ctx)
      },
    },
  })
}

describe('the settings row in a serve tree', () => {
  it('declares the trusted key over the custody key, no shutdown phase', () => {
    expect(rowDeclarationOf(settingsRow)).toEqual({
      row: 'settings',
      implementation: 'real',
      swap: 'rerun',
      manifest: {
        provides: ['settingsSecretItems'],
        injects: ['settingsSecretCustody'],
        phase: null,
        sameProviderGroup: null,
      },
      lifecycle: { kind: 'none' },
    })
  })

  it('loads next to the custody row, serves the trusted key, and a principal the tree cannot verify never reaches the vault', async () => {
    const { path } = openVault()
    const stop = new AbortController()
    let ready: (ctx: Context) => void = () => {}
    const captured = new Promise<Context>(resolve => {
      ready = resolve
    })
    const visibility: ReadonlyMap<RowId, readonly string[]> = new Map([
      ...serveProfile().visibility,
      [PROBE, [settingsSecretItemsKey]],
    ])
    const running = serveOnce({
      distribution: {
        rows: [
          { id: 'secret-custody', plugin: 'secretCustodyRow', config: { path, keys: 'none' } },
          { id: 'settings', plugin: 'settingsRow', config: {} },
          { id: PROBE, plugin: 'probe', config: {} },
        ],
      },
      plugins: { secretCustodyRow, settingsRow, probe: probeRow(ready) },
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
      const service = ctx.get(settingsSecretItemsKey)
      expect(service).toBeInstanceOf(SettingsSecretItemsService)
      rememberWeb(ctx.root)
      const before = readFileSync(path, 'utf8')
      const written = await service!.set({ ...at(on(acting(A), A), WEB, ITEM), secret: SENTINEL })
      expect(['denied', 'unavailable']).toContain(written.kind)
      expect(readFileSync(path, 'utf8')).toBe(before)
      expect(before).not.toContain(SENTINEL)
      stop.abort('test done')
      const run = await running
      expect(run.state('settings')).toMatchObject({ state: 'ACTIVE', missing: [] })
      expect(run.result.exitCode).toBe(0)
    } catch (error) {
      stop.abort('test failed')
      await running.catch(() => undefined)
      throw error
    }
  })
})

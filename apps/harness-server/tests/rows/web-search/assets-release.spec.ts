import { currentSearchDestination, destinationOf } from '../../../src/rows/web-search/target.ts'
import { expect, it } from 'vitest'
import { UNPROTECTED, openSecretVault } from '@omne-harness/settings-local/secrets'
import { runOmne, savedTenant, testVaultPath } from '../../r9/support.ts'
import { dirname, join } from 'node:path'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { treeOf } from '../media-intake/support.ts'
const config = {
  engine: 'searxng',
  protocolVersion: 1,
  target: 'https://search.example/search',
  options: { language: 'zh-CN' },
  credentials: [],
}
it(
  'keeps actual tenant holdings, revisions and address credentials separate through replacement',
  { tags: ['slow'], timeout: 240_000 },
  async () => {
    const status = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
      await settledSession(tree, 'hello')
      const tenant = tenantOf(savedTenant(tree.home))
      const assets = tree.clients.assets
      const created = await assets['create-asset']({
        tenant,
        category: 'web-search',
        name: 'SearchA',
        operation: 'search-a',
        body: treeOf(config),
      })
      expect(created.outcome).toBe('succeeded')
      if (created.outcome !== 'succeeded') return
      const listing = await assets['list-assets']({
        tenant,
        category: 'web-search',
        after: null,
        limit: 100,
      })
      expect(listing.outcome).toBe('succeeded')
      if (listing.outcome !== 'succeeded') return
      const row = listing.body.items.find(item => item.name === 'SearchA')
      expect(row?.settingsHolding).toMatchObject({
        providerId: expect.any(String),
        definitionId: 'SearchA',
      })
      const service = tree.scope.get('webSearchConfigurations')
      expect(service).toBeDefined()
      if (!service || !row?.settingsHolding) return
      const selection = {
        tenant: savedTenant(tree.home),
        asset: { category: 'web-search', name: 'SearchA' },
        holding: row.settingsHolding,
        holdingRef: row.holding,
      }
      const owner = { kind: 'asset' as const, category: 'tool', name: 'Web' }
      const setting = await assets['describe-setting']({
        tenant,
        owner,
        item: 'searchConfiguration',
      })
      expect(setting.outcome).toBe('succeeded')
      if (setting.outcome !== 'succeeded') return
      const expectedRevision = setting.body.item.revision
      const write = { tenant, owner, item: 'searchConfiguration', expectedRevision }
      const wrong = await assets['set-setting']({
        ...write,
        operation: 'wrong-search-holding',
        value: {
          kind: 'ordinary',
          value: treeOf({ ...selection, holdingRef: 'another-tenant-holding' }),
        },
      })
      expect(wrong.outcome).toBe('not-visible')
      const chosen = await assets['set-setting']({
        ...write,
        operation: 'select-search-a',
        value: { kind: 'ordinary', value: treeOf(selection) },
      })
      expect(chosen.outcome).toBe('succeeded')
      const stale = await assets['set-setting']({
        ...write,
        operation: 'stale-search-selection',
        value: { kind: 'ordinary', value: treeOf(selection) },
      })
      expect(stale.outcome).toBe('conflict')
      expect(await service.resolve({ tenant, selection })).toMatchObject({
        kind: 'resolved',
        binding: { configuration: config },
      })
      // A disconnected picker can miss a creation. Its next subscription and complete list recover it.
      const prior = new AbortController()
      const stream = assets.observe['observe-assets']({ tenant }, { signal: prior.signal })
      expect((await stream.next()).done).toBe(false)
      prior.abort()
      await stream.return({ kind: 'aborted' })
      const publisher = savedClients(tree.port, tree.home).assets
      expect(
        (
          await publisher['create-asset']({
            tenant,
            category: 'web-search',
            name: 'SearchB',
            operation: 'publish-during-disconnect',
            body: treeOf(config),
          })
        ).outcome,
      ).toBe('succeeded')
      const resumed = new AbortController()
      const again = assets.observe['observe-assets']({ tenant }, { signal: resumed.signal })
      try {
        expect((await again.next()).done).toBe(false)
        const current = await assets['list-assets']({
          tenant,
          category: 'web-search',
          after: null,
          limit: 100,
        })
        if (current.outcome !== 'succeeded') throw new Error('could not reread asset list')
        expect(current.body.completeness).toBe('complete')
        expect(current.body.items.map(item => item.name)).toEqual(
          expect.arrayContaining(['SearchA', 'SearchB']),
        )
        expect(await service.resolve({ tenant })).toMatchObject({
          kind: 'resolved',
          binding: { selection },
        })
      } finally {
        resumed.abort()
        await again.return({ kind: 'aborted' })
      }
      const settings = tree.scope.get('tenantAssetSettings')
      if (settings === undefined) throw new Error('no settings of assets')
      const real = { items: settings.items, declared: settings.declared }
      const query = { query: 'omne', limit: 1 }
      const reads = [
        [{ items: async () => 'unknown' }, 'Web selection settings unavailable'],
        [{ declared: async () => 'unknown' }, 'configuration settings unavailable'],
        [
          {
            items: async (input: Parameters<typeof real.items>[0]) =>
              'category' in input && input.category === 'tool' ? real.items(input) : 'unknown',
          },
          'configuration settings unreadable',
        ],
      ] as const
      for (const [unreadable, reason] of reads) {
        Object.assign(settings, unreadable)
        expect(await currentSearchDestination(tree.scope, tenant, query)).toEqual({
          kind: 'unavailable',
          reason,
          later: true,
        })
        Object.assign(settings, real)
      }
      expect(await currentSearchDestination(tree.scope, tenant, query)).toMatchObject({
        kind: 'destination',
      })
      await assets['set-asset-enabled']({
        tenant,
        holding: created.body.holding,
        operation: 'disable-search-a',
        enabled: false,
      })
      expect(await service.resolve({ tenant, selection })).toEqual({
        kind: 'unavailable',
        reason: expect.any(String),
      })
      expect(
        (
          await assets['remove-asset']({
            tenant,
            holding: created.body.holding,
            operation: 'remove-search-a',
          })
        ).outcome,
      ).toBe('succeeded')
      const replacement = await assets['create-asset']({
        tenant,
        category: 'web-search',
        name: 'SearchA',
        operation: 'search-a-replacement',
        body: treeOf(config),
      })
      if (replacement.outcome !== 'succeeded') throw new Error('replacement not created')
      expect(replacement.body.holding).not.toBe(created.body.holding)
      expect(await service.resolve({ tenant, selection })).toMatchObject({ kind: 'unavailable' })
      expect(await service.resolve({ tenant })).toMatchObject({ kind: 'unavailable' })
      expect(
        await service.resolve({
          tenant,
          selection: { ...selection, holdingRef: replacement.body.holding },
        }),
      ).toMatchObject({ kind: 'resolved' })

      const keyed = {
        engine: 'exa',
        protocolVersion: 1,
        target: 'https://one.example/search',
        options: { type: 'auto' },
        credentials: [{ item: 'apiKey', header: 'x-api-key' }],
      }
      const madeKey = await assets['create-asset']({
        tenant,
        category: 'web-search',
        name: 'Keyed',
        operation: 'keyed-create',
        body: treeOf(keyed),
      })
      if (madeKey.outcome !== 'succeeded') throw new Error('keyed configuration not created')
      const keyRow = await assets['describe-asset']({
        tenant,
        category: 'web-search',
        name: 'Keyed',
      })
      if (keyRow.outcome !== 'succeeded' || keyRow.body.item.settingsHolding === undefined)
        throw new Error('keyed holding not projected')
      const keySelection = {
        tenant: savedTenant(tree.home),
        asset: { category: 'web-search', name: 'Keyed' },
        holding: keyRow.body.item.settingsHolding,
        holdingRef: madeKey.body.holding,
      }
      const keyOwner = { kind: 'asset' as const, category: 'web-search', name: 'Keyed' }
      const secret = await assets['set-setting']({
        tenant,
        owner: keyOwner,
        item: 'apiKey',
        expectedRevision: '0',
        operation: 'set-keyed-secret',
        value: { kind: 'secret', secret: 'private-marker-address-check' },
      })
      expect(secret.outcome).toBe('succeeded')
      const before = await service.resolve({ tenant, selection: keySelection })
      if (before.kind !== 'resolved' || before.binding.credential === null)
        throw new Error('keyed binding missing')
      const opened = openSecretVault({ keys: UNPROTECTED, path: testVaultPath(tree.storageRoot) })
      if (opened.kind !== 'open') throw new Error('custody unavailable')
      const custody = opened.vault
      expect(custody.use(before.binding.credential.key)).toMatchObject({ kind: 'secret' })
      const target = await assets['describe-setting']({ tenant, owner: keyOwner, item: 'target' })
      if (target.outcome !== 'succeeded') throw new Error('target setting unavailable')
      expect(
        (
          await assets['set-setting']({
            tenant,
            owner: keyOwner,
            item: 'target',
            expectedRevision: target.body.item.revision,
            operation: 'move-keyed-target',
            value: { kind: 'ordinary', value: treeOf('https://two.example/search') },
          })
        ).outcome,
      ).toBe('succeeded')
      const after = await service.resolve({ tenant, selection: keySelection })
      if (after.kind !== 'resolved' || after.binding.credential === null)
        throw new Error('moved binding missing')
      expect(after.binding.digest).not.toBe(before.binding.digest)
      expect(after.binding.revision).not.toBe(before.binding.revision)
      const requested = { query: 'same query', limit: 3 }
      expect(destinationOf(after.binding, requested).fingerprint).not.toBe(
        destinationOf(before.binding, requested).fingerprint,
      )
      expect(custody.use(after.binding.credential.key)).toBe('missing')
      custody.close()

      const base = dirname(tree.home)
      const otherHome = join(base, 'search-shadow')
      for (const command of ['register', 'login']) {
        const done = await runOmne({
          args: [command, '--login-identifier', 'search-shadow'],
          home: otherHome,
          server: `http://127.0.0.1:${tree.port}`,
          cwd: base,
          credential: 'search-shadow-test-password',
        })
        expect(done.status, done.stderr).toBe(0)
      }
      const otherTenant = tenantOf(savedTenant(otherHome))
      const otherAssets = savedClients(tree.port, otherHome).assets
      const shadow = await otherAssets['create-asset']({
        tenant: otherTenant,
        category: 'web-search',
        name: 'SearchA',
        operation: 'search-a',
        body: treeOf(config),
      })
      if (shadow.outcome !== 'succeeded') throw new Error('shadow not created')
      expect(shadow.body.holding).toBe(created.body.holding)
      expect(await service.resolve({ tenant: otherTenant, selection })).toMatchObject({
        kind: 'unavailable',
        reason: 'selection belongs to another tenant',
      })
      const otherSetting = await otherAssets['describe-setting']({
        tenant: otherTenant,
        owner,
        item: 'searchConfiguration',
      })
      if (otherSetting.outcome !== 'succeeded') throw new Error('other selector missing')
      expect(
        (
          await otherAssets['set-setting']({
            tenant: otherTenant,
            owner,
            item: 'searchConfiguration',
            expectedRevision: otherSetting.body.item.revision,
            operation: 'cross-tenant-selection',
            value: { kind: 'ordinary', value: treeOf(selection) },
          })
        ).outcome,
      ).toBe('not-visible')
    })
    expect(status).toBe(0)
  },
)

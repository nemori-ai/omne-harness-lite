// @module-tag slow
// Every plugin exemplar on plugin.exemplars publishes as a tenant plugin with all server members in effect,
// and together the exemplars cover every open server point that takes code and every server port (C107, C103).
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { scopeOfLayer } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import type { AssetCategoriesService } from '@omne-harness/assets-cordis-contract/cordis'
import { CATALOG, deployment, list, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { readManifest } from '@omne-harness/plugin-protocol'
import { answerExtensionPoints, attachExtensionSight } from '@omne-harness/plugin-tools'
import { createExtensionSights } from '../../../src/rows/tool-bindings/extension-points.ts'
import { createExtensionsSource } from '../../../src/rows/tool-bindings/extensions.ts'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { answerExtensions, attachExtensionsSource } from '@omne-harness/assets-tools'
import type { PackageReader } from '@omne-harness/assets'
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

type ExemplarItem = Readonly<{
  title: string
  summary: string
  files: Readonly<Record<string, string>>
}>

const LOCKED_BY_DEPLOYMENT = new Set(['session.utterance-resolver'])

it(
  'every exemplar on plugin.exemplars publishes with all server members in effect, covers every open server code point and every server port, and includes picture upload to tool ref (C107, C103)',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const tenantRef = savedTenant(tree.home)
      const tenant = tenantOf(tenantRef)
      const scope = scopeOfLayer('tenant', tenantRef)
      const dynamis = tree.scope.get(dynamisKey) as DynamisService
      const categories = tree.scope.get(assetCategoriesKey) as AssetCategoriesService
      const pluginServer = tree.scope.get(pluginServerKey) as PluginServerService
      const registry = dynamis.registry()

      const exemplarsListing = list<ExemplarItem>(registry, 'plugin.exemplars', null, scope)
      expect(exemplarsListing.kind, 'plugin.exemplars is declared and readable').toBe('read')
      if (exemplarsListing.kind !== 'read') return
      expect(exemplarsListing.items.length, 'exemplars are registered').toBeGreaterThan(5)

      const usedServerPoints = new Set<string>()
      const usedServerPorts = new Set<string>()
      const usedClientPoints = new Set<string>()
      const usedClientPorts = new Set<string>()
      let hasPictureUploadToToolRef = false

      for (const { entry } of exemplarsListing.items) {
        const name = entry.key
        const item = entry.item
        const manifestText = item.files['plugin.json']
        expect(manifestText, `${name} carries plugin.json`).toBeDefined()
        const parsed = readManifest(manifestText ?? '')
        expect(parsed.kind, `${name} manifest parses`).toBe('read')
        if (parsed.kind !== 'read') continue
        expect(parsed.manifest.name, `${name} manifest name matches key`).toBe(name)

        for (const member of parsed.manifest.server?.members ?? [])
          usedServerPoints.add(member.point)
        for (const need of parsed.manifest.server?.needs ?? []) usedServerPorts.add(need)
        for (const member of parsed.manifest.client?.members ?? [])
          usedClientPoints.add(member.point)
        for (const need of parsed.manifest.client?.needs ?? []) usedClientPorts.add(need)

        const allCode = Object.values(item.files).join('\n')
        if (
          (parsed.manifest.client?.needs ?? []).includes('media/v1') &&
          (parsed.manifest.client?.members ?? []).some(m => m.point === 'shell.pages') &&
          (parsed.manifest.server?.members ?? []).some(m => m.point === 'tool.entry-sources') &&
          allCode.includes('commit-upload') &&
          allCode.includes('kind: "image"')
        ) {
          hasPictureUploadToToolRef = true
        }

        const uploaded = await uploadPlugin(tree.clients.assets, tenant, name, item.files)
        expect(uploaded.outcome, `${name} publishes: ${JSON.stringify(uploaded)}`).toBe('succeeded')
      }

      for (const { entry } of exemplarsListing.items) {
        const name = entry.key
        const parsed = readManifest(entry.item.files['plugin.json'] ?? '')
        if (parsed.kind !== 'read') continue
        const serverMembers = parsed.manifest.server?.members ?? []
        if (serverMembers.length === 0) continue

        for (let turn = 0; turn < 40; turn += 1) {
          const state = pluginServer.states(tenantRef)?.get(name)
          if (state?.kind === 'loaded') break
          if (state?.kind === 'failed') {
            throw new Error(`exemplar ${name} failed on server: ${state.reason}`)
          }
          await new Promise(resolve => setTimeout(resolve, 250))
        }
        const finalState = pluginServer.states(tenantRef)?.get(name)
        expect(finalState?.kind, `exemplar ${name} loaded on server`).toBe('loaded')

        const nowRegistry = dynamis.registry()
        for (const member of serverMembers) {
          if (categories.view.atPoint(member.point, tenantRef) !== undefined) continue
          const placed = list(nowRegistry, member.point, member.key || null, scope)
          expect(placed.kind, `${name} -> ${member.point}`).toBe('read')
          if (placed.kind === 'read') {
            const mine = placed.items.filter(each =>
              each.entry.instance.fiber.startsWith(`plugin:${name}`),
            )
            expect(
              mine.length,
              `${name} member at ${member.point} (${member.key}) is in effect`,
            ).toBeGreaterThan(0)
          }
        }
      }

      const catalog = list<Contract>(registry, CATALOG, null, deployment)
      expect(catalog.kind).toBe('read')
      const contracts = catalog.kind === 'read' ? catalog.items.map(each => each.entry.item) : []
      const openServerCodePoints = contracts
        .filter(
          c =>
            (c.scopes === undefined || c.scopes === 'all') &&
            c.binding === 'run' &&
            (c.item.kind === 'pure' || c.item.kind === 'effect') &&
            categories.view.atPoint(c.name, tenantRef) === undefined &&
            !LOCKED_BY_DEPLOYMENT.has(c.name),
        )
        .map(c => c.name)
      const uncoveredPoints = openServerCodePoints.filter(pt => !usedServerPoints.has(pt))
      expect(
        uncoveredPoints,
        'every open server code point is used by at least one exemplar',
      ).toEqual([])

      const portsListing = list(registry, 'plugin.ports', null, deployment)
      expect(portsListing.kind).toBe('read')
      const serverPorts =
        portsListing.kind === 'read' ? portsListing.items.map(each => each.entry.key) : []
      const uncoveredPorts = serverPorts.filter(port => !usedServerPorts.has(port))
      expect(uncoveredPorts, 'every server port is used by at least one exemplar').toEqual([])

      expect(
        hasPictureUploadToToolRef,
        'one exemplar uploads a picture from a page and returns its ref from a tool',
      ).toBe(true)
      expect(
        usedClientPorts.has('observe') && usedClientPorts.has('call'),
        'client ports covered',
      ).toBe(true)
      expect(usedClientPoints.size, 'client open code points covered').toBeGreaterThanOrEqual(33)

      const sights = createExtensionSights({
        registry: () => dynamis.registry(),
        reportsOf: async () => undefined,
        onChanged: () => () => undefined,
        process: 'test',
      })
      const sight = sights.of(tenantRef)
      const controller = new AbortController()
      attachExtensionSight({ context: { signal: controller.signal } } as never, sight)
      const shownPoint = await answerExtensionPoints(
        { command: 'show', params: { name: 'tool.entry-sources' } } as never,
        { signal: controller.signal },
      )
      const shownExemplar = await answerExtensionPoints(
        { command: 'show', params: { name: 'picture-dropbox' } } as never,
        { signal: controller.signal },
      )
      const foundExemplar = await answerExtensionPoints(
        { command: 'find', params: { query: 'picture-dropbox' } } as never,
        { signal: controller.signal },
      )
      sights.close()
      const shownText =
        'ok' in shownPoint
          ? shownPoint.ok
          : callFailureText('OmneExtensionPoints', shownPoint.failure)
      expect(shownText, 'show lists exemplars that use this point').toContain(
        'exemplars using this',
      )
      expect('ok' in shownExemplar && shownExemplar.ok).toContain('plugin exemplar')
      expect('ok' in foundExemplar && foundExemplar.ok).toContain('exemplar:picture-dropbox')

      // Verify OmneExtensions export writes an unheld exemplar to the workspace.
      let placedReader: PackageReader | undefined
      const extController = new AbortController()
      const dropboxItem = exemplarsListing.items.find(i => i.entry.key === 'picture-dropbox')!.entry
        .item
      const extSource = createExtensionsSource(
        {
          faces: () => ({
            categories: categories.view,
            management: {
              files: async () => ({ kind: 'absent' }),
            } as never,
            publishing: {} as never,
          }),
          standing: () => ({ kind: 'free' }),
          workingDirectory: async () => 'absent',
          settings: () => undefined,
          pluginData: () => undefined,
          exemplar: name => {
            if (name !== 'picture-dropbox') return undefined
            const entries = Object.entries(dropboxItem.files).map(([path, text]) => {
              const bytes = new TextEncoder().encode(text)
              return { path, bytes, digest: `sha256:${'0'.repeat(64)}` }
            })
            return {
              manifest: async () => ({
                ok: {
                  entries: entries.map(e => ({
                    path: e.path,
                    bytes: e.bytes.byteLength,
                    digest: e.digest,
                  })),
                },
              }),
              open: async path => {
                const found = entries.find(e => e.path === path)
                return found ? { ok: found.bytes } : { failure: 'entry-not-found' }
              },
            }
          },
          revision: () => 'test.1',
        },
        { tenant: tenantRef, principal: {} },
      )
      const patchedSource = {
        ...extSource,
        place: async (_dir: string, from: PackageReader) => {
          placedReader = from
          const m = await from.manifest()
          const count = 'ok' in m ? m.ok.entries.length : 0
          return { kind: 'written' as const, files: count, bytes: 100 }
        },
      }
      attachExtensionsSource({ context: { signal: extController.signal } } as never, patchedSource)
      const exported = await answerExtensions(
        {
          command: 'export',
          params: { category: 'plugin', name: 'picture-dropbox', dir: 'picture-dropbox' },
        },
        { signal: extController.signal },
      )
      expect('ok' in exported && exported.ok).toContain('exemplar   wrote')
      expect(placedReader).toBeDefined()
    })
    expect(exitCode).toBe(0)
  },
)

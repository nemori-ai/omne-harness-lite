import { Context } from '@deepseek-ai/cordis'
import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import { AccessRegistryService } from '@omne-harness/access-cordis-contract/cordis'
import { createPageBundleAccessPlugin } from '@omne-harness/page-bundle-access/cordis'
import { pageBundlesProtocol, type PageBundlesProtocol } from '@omne-harness/page-bundle-protocol'
import { expect, it } from 'vitest'
import { scratch } from './fixtures/bundles.ts'

const cordisEntry = await import('@omne-harness/page-bundle-access/cordis')

class RecordingRegistry extends AccessRegistryService {
  readonly mounted: AccessContribution<PageBundlesProtocol>[] = []
  readonly unmounted: AccessContribution<PageBundlesProtocol>[] = []
  mount(contribution: never): void {
    this.ctx.effect(() => {
      this.mounted.push(contribution)
      return () => void this.unmounted.push(contribution)
    }, 'test.mount')
  }
}

it('exports the plugin factory only', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createPageBundleAccessPlugin'])
})

it('mounts page-bundles/v1 on the registry of the tree, and takes it down with the plugin', async () => {
  const root = new Context()
  await root.plugin(RecordingRegistry)
  const plugin = await root.plugin(
    createPageBundleAccessPlugin({
      sources: () => ({ shipped: scratch(), named: [] }),
      publisherKeys: () => [],
      warn: () => undefined,
    }),
  )
  const registry = root.get('accessRegistry') as unknown as RecordingRegistry
  expect(registry.mounted.map(contribution => contribution.protocol)).toEqual([pageBundlesProtocol])
  expect(await registry.mounted[0]!.operations.list({} as never, {})).toEqual({
    outcome: 'succeeded',
    body: { versions: [] },
  })
  await plugin.dispose()
  expect(registry.unmounted).toEqual(registry.mounted)
})

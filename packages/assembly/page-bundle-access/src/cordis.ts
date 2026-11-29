import type { Context, Plugin } from '@deepseek-ai/cordis'
import { accessRegistryKey, defineAccessPlugin } from '@omne-harness/access-cordis-contract/cordis'
import { pageBundlesProtocol } from '@omne-harness/page-bundle-protocol'
import { createPageBundleContribution } from './contribution.ts'
import type { PageBundleAccessInput } from './ports.ts'

const PAGE_BUNDLE_ACCESS_PLUGIN = 'page-bundle-access'

/** Mounts page-bundles/v1 on the access registry of the tree. */
export function createPageBundleAccessPlugin(input: PageBundleAccessInput): Plugin.Object {
  return {
    name: PAGE_BUNDLE_ACCESS_PLUGIN,
    inject: [accessRegistryKey],
    apply(ctx: Context) {
      const handlers = createPageBundleContribution(input)
      ctx.plugin(
        defineAccessPlugin({
          name: `${PAGE_BUNDLE_ACCESS_PLUGIN}.contribution`,
          protocol: pageBundlesProtocol,
          handlers: () => handlers,
        }),
      )
    },
  }
}

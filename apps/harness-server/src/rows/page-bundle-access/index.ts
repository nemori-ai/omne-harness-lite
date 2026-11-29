import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { createPageBundleAccessPlugin } from '@omne-harness/page-bundle-access/cordis'
import { z } from 'zod'
import { PUBLISHER_KEYS_KEY } from '../../publisher-keys.ts'
import { defineRow } from '../../row.ts'

/** The directory of page bundles the release ships, beside its `config/`; a release without bundles has none. */
export const SHIPPED_PAGE_BUNDLES = fileURLToPath(new URL('../../../page-bundles', import.meta.url))

export const pageBundleAccessRowConfig = z.strictObject({
  pageBundleDirectories: z
    .array(z.string().refine(path => path.startsWith('/'), 'an absolute path'))
    .default([]),
})

export const pageBundleAccessRow = defineRow({
  row: 'page-bundle-access',
  implementation: 'real',
  manifest: { provides: [], injects: [accessRegistryKey], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  swap: 'implementation',
  plugin: {
    name: 'page-bundle-access.row',
    inject: [accessRegistryKey],
    apply(ctx: Context, raw: unknown) {
      const { pageBundleDirectories } = pageBundleAccessRowConfig.parse(raw ?? {})
      const logger = ctx.logger('page-bundle-access')
      ctx.plugin(
        createPageBundleAccessPlugin({
          sources: () => ({ shipped: SHIPPED_PAGE_BUNDLES, named: pageBundleDirectories }),
          publisherKeys: () => (ctx.get(PUBLISHER_KEYS_KEY) as readonly string[] | undefined) ?? [],
          warn: line => logger.warn(line),
        }),
      )
    },
  },
})

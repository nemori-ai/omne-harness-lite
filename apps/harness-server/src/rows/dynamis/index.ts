import type { Context } from '@deepseek-ai/cordis'
import {
  DeploymentContributionsService,
  DynamisService,
  deploymentContributionsKey,
  dynamisKey,
} from '@omne-harness/dynamis-cordis/cordis'
import { defineRow } from '../../row.ts'

/** The registry of this tree: every row that opens an extension point on it puts through this one. */
export const dynamisRow = defineRow({
  row: 'dynamis',
  implementation: 'real',
  swap: {
    way: 'restart',
    why: 'the registry every swap moves seats on: replacing it takes the whole tree again',
  },
  manifest: {
    provides: [dynamisKey, deploymentContributionsKey],
    injects: [],
    sameProviderGroup: null,
  },
  contracts: { [deploymentContributionsKey]: `${deploymentContributionsKey}/1` },
  forExternalRows: [deploymentContributionsKey],
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'dynamis',
    apply(ctx: Context) {
      ctx.plugin(DynamisService)
      ctx.plugin(DeploymentContributionsService)
    },
  },
})

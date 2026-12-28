// The usage rows: the query service and its source registry, and the adapters that register the
// model and tool sources and give a session's consumer scopes. Taking both away leaves the core as it was.
import type { Context } from '@deepseek-ai/cordis'
import { DEFAULT_COMPACTION_CONSUMER } from '@omne-harness/context-compaction'
import { BROWSER_DECISIONS_CONSUMER } from '@omne-harness/browser-decisions'
import { TRANSCRIPTION_CONSUMER } from '@omne-harness/media-engine-transcribe'
import { MODELS_ASKER_CONSUMER, MODELS_CONSUMER } from '@omne-harness/model-tools'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { createUsageAdaptersPlugin } from '@omne-harness/usage-adapters/cordis'
import {
  UsageSourcesService,
  usageKey,
  usageSessionScopeKey,
  usageSourcesKey,
} from '@omne-harness/usage-cordis-contract/cordis'
import { createUsagePlugin } from '@omne-harness/usage/cordis'
import { officialModelConsumers } from '../../official-declared.ts'
import { defineRow } from '../../row.ts'
import { toolAccountsOnSlots } from '../tool-runtime/slot-reads.ts'

/** The agent's consumer owner; the same text as the owner the agent loop writes into its calls. */
export const USAGE_AGENT_OWNER = '@omne-harness/agent'
export const USAGE_LIMITS = { page: 200, pages: 2000, buckets: 1000 } as const

export const usageRow = defineRow({
  row: 'usage',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [usageKey, usageSourcesKey],
    injects: [dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'usage',
    inject: [dynamisKey],
    apply(ctx: Context) {
      ctx.plugin(UsageSourcesService)
      ctx.plugin(createUsagePlugin({ limits: USAGE_LIMITS }))
    },
  },
})

export const usageAdaptersRow = defineRow({
  row: 'usage-adapters',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [usageSessionScopeKey],
    injects: [usageSourcesKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: createUsageAdaptersPlugin({
    // A tool call is accounted on the slot that ran it: the tenant's calls are read from every slot.
    accounts: toolAccountsOnSlots,
    owners: {
      agent: USAGE_AGENT_OWNER,
      compaction: DEFAULT_COMPACTION_CONSUMER,
      sessionWork: [
        MODELS_CONSUMER,
        MODELS_ASKER_CONSUMER,
        BROWSER_DECISIONS_CONSUMER,
        TRANSCRIPTION_CONSUMER,
        ...officialModelConsumers()
          .filter(({ ofSession }) => ofSession)
          .map(({ owner }) => owner),
      ],
    },
    limits: { model: { page: 200, works: 100 }, tool: { page: 500, works: 64 } },
    pageBytes: 1 << 20,
    maxSessions: 256,
  }),
})

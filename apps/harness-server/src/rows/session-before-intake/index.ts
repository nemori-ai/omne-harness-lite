import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  SessionBeforeIntakeService,
  SessionMentionSourcesService,
  sessionMentionSourcesKey,
  sessionBeforeIntakeKey,
  SessionUtteranceResolverService,
  sessionUtteranceResolverKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { tenantScope } from '../../entry/tenant-scope.ts'
import { defineRow } from '../../row.ts'
import { pointedNotesExemplar, sessionRelayExemplar } from './exemplar.ts'

export const sessionBeforeIntakeRow = defineRow({
  row: 'session-before-intake',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [sessionBeforeIntakeKey, sessionUtteranceResolverKey, sessionMentionSourcesKey],
    injects: [dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'session-before-intake',
    inject: [dynamisKey],
    apply(ctx: Context) {
      new SessionBeforeIntakeService(ctx, tenantScope)
      new SessionUtteranceResolverService(ctx, tenantScope)
      new SessionMentionSourcesService(ctx, tenantScope)
      ;(ctx.get(dynamisKey) as DynamisService).put([pointedNotesExemplar, sessionRelayExemplar])
    },
  },
})

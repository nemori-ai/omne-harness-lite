import type { Context } from '@deepseek-ai/cordis'
import { createDeliveredSource, DELIVERED_MENTION_SOURCE } from '@omne-harness/media-adapters'
import { mediaIntakePlugin } from '@omne-harness/media-adapters/cordis'
import { mediaKey } from '@omne-harness/media-cordis-contract/cordis'
import {
  sessionBeforeIntakeKey,
  sessionMentionSourcesKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import { TOOL_OUTCOMES_SOURCE } from '../tool-outcomes-session/source.ts'
import { deliveredPorts } from './delivered.ts'

/** What media brings to the input of a session: the processor before its intake, and its delivered files as things to point at. Without this row an input that refers to media is not accepted. */
export const mediaIntakeRow = defineRow({
  row: 'media-intake',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [mediaKey, sessionBeforeIntakeKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    ...mediaIntakePlugin,
    apply(ctx: Context) {
      // What a tool gave comes as it is, the way it comes when its own call brings it.
      mediaIntakePlugin.apply(ctx, source => source === TOOL_OUTCOMES_SOURCE)
      ctx.inject([sessionMentionSourcesKey], child =>
        child.sessionMentionSources.register(
          DELIVERED_MENTION_SOURCE,
          createDeliveredSource(deliveredPorts(child)),
        ),
      )
    },
  },
})

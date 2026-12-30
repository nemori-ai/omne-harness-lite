import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { GUEST_FORMS_POINT } from '@omne-harness/plugin-host-local'
import {
  SESSION_INPUT_SOURCES_POINT,
  SessionInputSourcesService,
  sessionInputSourcesKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { tenantScope } from '../../entry/tenant-scope.ts'
import { defineRow } from '../../row.ts'
import { INPUT_SOURCES_EXAMPLE, INPUT_SOURCES_GIVES, inputSourceGuestForm } from './guest-source.ts'
import { workPortOf } from '../session-provider/work-port.ts'
import { sessionContentPortEntry } from './content-port.ts'
import { ownCallsPortEntry } from './own-calls-port.ts'
import { answerSessionIntake, sessionsPortEntry } from './port.ts'

/** The point of input sources, how a plugin's data becomes one, and the port a plugin sends inputs through. */
export const sessionInputSourcesRow = defineRow({
  row: 'session-input-sources',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [sessionInputSourcesKey],
    injects: [dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'session-input-sources',
    inject: [dynamisKey],
    apply(ctx: Context) {
      new SessionInputSourcesService(ctx, tenantScope)
      ;(ctx.get(dynamisKey) as DynamisService).put([
        {
          point: GUEST_FORMS_POINT,
          key: SESSION_INPUT_SOURCES_POINT,
          id: '',
          scope: [],
          rank: 0,
          digest: `${SESSION_INPUT_SOURCES_POINT}@session-input-sources`,
          item: {
            form: inputSourceGuestForm,
            gives: INPUT_SOURCES_GIVES,
            example: INPUT_SOURCES_EXAMPLE,
            trial:
              'Publish it, then what it brings in becomes an input of a session of this tenant.',
          },
        },
        sessionsPortEntry(principal => workPortOf(ctx, principal)),
        sessionContentPortEntry(ctx),
        ownCallsPortEntry(ctx),
      ])
      answerSessionIntake(ctx)
    },
  },
})

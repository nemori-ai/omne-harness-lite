import type { Context } from '@deepseek-ai/cordis'
import { createAgentActionQualification } from '@omne-harness/agent'
import {
  agentAdoptionsKey,
  agentJournalEntriesKey,
  agentLoopJournalKey,
  agentMaterialsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { fail } from '@omne-harness/operation-result'
import { releaseNamedCallsOf } from '../../entry/named-calls.ts'
import { sessionDomainLookupKey } from '@omne-harness/sql-contract/cordis'
import { releaseToolRequestsOf } from '../../entry/tool-requests.ts'
import type { PermissionOrigins } from './permission-basis-read.ts'

const unavailable = () =>
  fail({
    kind: 'unavailable' as const,
    owner: 'harness.permission-origin',
    diagnostic: 'The original Agent source is not assembled.',
  })

export function permissionOriginsOf(ctx: Context): PermissionOrigins {
  return {
    action: {
      async qualify(input) {
        const loops = ctx.get(agentLoopJournalKey)
        const entries = ctx.get(agentJournalEntriesKey)
        const materials = ctx.get(agentMaterialsKey)
        if (!loops || !entries || !materials) return unavailable()
        return createAgentActionQualification({
          loops,
          entries,
          materials,
          toolRequests: releaseToolRequestsOf(ctx),
          namedCalls: releaseNamedCallsOf(ctx),
        }).qualify(input)
      },
    },
    adoptions: {
      async resolve(input) {
        return ctx.get(agentAdoptionsKey)?.resolve(input) ?? unavailable()
      },
    },
    sessionDomains: ctx.get(sessionDomainLookupKey, false) ?? undefined,
  }
}

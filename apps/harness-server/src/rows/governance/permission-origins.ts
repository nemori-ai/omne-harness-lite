import type { Context } from '@deepseek-ai/cordis'
import { createAgentActionQualification, type NestedPositions } from '@omne-harness/agent'
import {
  agentAdoptionsKey,
  agentJournalEntriesKey,
  agentLoopJournalKey,
  agentMaterialsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { selectCommandText } from '@omne-harness/tool-contract'
import type { ProgramTable } from '@omne-harness/tool-contract/provider'
import { invocationSourceIdentities, positionDigestOf } from '@omne-harness/tool-host-local'
import { releaseNamedCallsOf } from '../../entry/named-calls.ts'
import { sessionDomainLookupKey } from '@omne-harness/sql-contract/cordis'
import { releaseToolRequestsOf, sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { superiorsOf } from '../agent-adoptions/lineage.ts'
import type { PermissionOrigins } from './permission-basis-read.ts'

const unavailable = () =>
  fail({
    kind: 'unavailable' as const,
    owner: 'harness.permission-origin',
    diagnostic: 'The original Agent source is not assembled.',
  })

type Asked = Pick<
  Parameters<NestedPositions<unknown>['awaits']>[0],
  'ordinal' | 'definition' | 'effectiveArguments'
>

/** AG-72: the table of an open parent call holds the position registered, with no conclusion, for exactly this call. */
export function positionAwaits(table: ProgramTable, asked: Asked): boolean {
  const { ordinal, definition, effectiveArguments } = asked
  const position = table.positions.find(one => one.ordinal === ordinal)
  if (table.phase === 'closing' || position?.state !== 'registered') return false
  const selected =
    definition.kind === 'commands'
      ? selectCommandText(
          definition.commands.map(command => command.name),
          effectiveArguments,
        )
      : null
  if (selected !== null && 'failure' in selected) return false
  const digest = positionDigestOf({
    definition: definition.adoption,
    command: selected === null ? null : selected.ok,
    arguments: effectiveArguments,
  })
  return position.target.digest === digest
}

/** Reads the position table of the call the Agent made as the consumer of the parent action. */
function nestedPositionsOf(ctx: Context): NestedPositions<unknown> {
  return {
    async awaits({ principal, tenant, parent, ...asked }) {
      const children = toolRuntimeHolder(ctx).bundle?.value.children()
      if (children === undefined) return unavailable()
      const { call } = invocationSourceIdentities(tenant, parent)
      const table = await children.table({ principal, tenant, call })
      if ('ok' in table) return succeed(positionAwaits(table.ok, asked))
      const { kind } = table.failure
      return kind === 'unavailable' || kind === 'commit-unknown' ? unavailable() : succeed(false)
    },
  }
}

async function definitionNow(
  ctx: Context,
  principal: ActingForTenantPrincipal,
  tenant: TenantId,
): ReturnType<PermissionOrigins['running']['of']> {
  const session = sessionWorkOf(principal, tenant)?.session as SessionId | undefined
  if (session === undefined) return unavailable()
  const work = await sessionWorkReaderOf(ctx)({ principal, tenant, session })
  return work !== undefined && 'ok' in work ? succeed(work.ok.definition.adopted) : unavailable()
}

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
          positions: nestedPositionsOf(ctx),
        }).qualify(input)
      },
    },
    running: {
      async of({ principal, tenant, execution }) {
        if (execution === null) return definitionNow(ctx, principal, tenant)
        const read = await ctx.get(agentLoopJournalKey)?.loadLoop({ principal, tenant, execution })
        if (read === undefined) return unavailable()
        return 'ok' in read ? succeed(read.ok.definition) : read
      },
    },
    adoptions: {
      async resolve(input) {
        return ctx.get(agentAdoptionsKey)?.resolve(input) ?? unavailable()
      },
    },
    superiors: access => superiorsOf(ctx, access),
    sessionDomains: ctx.get(sessionDomainLookupKey, false) ?? undefined,
  }
}

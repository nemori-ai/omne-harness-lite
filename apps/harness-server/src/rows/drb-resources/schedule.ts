import type { Context } from '@deepseek-ai/cordis'
import type { Asker } from '@omne-harness/drb-contract'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  ScheduleCallContextSchema,
  ScheduleIdSchema,
  type ScheduleCallContext,
} from '@omne-harness/schedule-contract'
import { scheduleQueriesKey } from '@omne-harness/schedule-cordis-contract/cordis'
import type { ScheduleMemberPorts } from '@omne-harness/schedule-drb'
import { personContext } from '../calendar-access/index.ts'
import { domainCallerOf } from '../tool-bindings/domain-caller.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'

const ASKED = 'drb/schedule'

/** Who asks a DRB about a schedule: a session's agent by its verified work principal, else the person acting for the tenant. */
async function contextOf(ctx: Context, asker: Asker): Promise<ScheduleCallContext | undefined> {
  const tenant = tenantCodec.parse(asker.tenant)
  if (!tenant.ok) return undefined
  const caller = await domainCallerOf(
    toolRuntimeHolder(ctx).verifier(),
    asker.principal,
    tenant.value,
  )
  if (caller !== undefined)
    return ScheduleCallContextSchema.parse({
      principalRef: caller.principalRef,
      owner: { kind: 'tenant', tenantId: caller.tenantId, ownerId: caller.ownerId },
      actor: { kind: 'agent', actorRef: caller.actorRef },
      authContextRef: ASKED,
      requestId: ASKED,
      originatingSessionRef: caller.session,
    })
  try {
    const person = personContext(asker.principal as ActingForTenantPrincipal, asker.tenant, ASKED)
    return ScheduleCallContextSchema.parse({ ...person, authContextRef: ASKED })
  } catch {
    return undefined
  }
}

/** The schedule domain as the DRB kind `schedule` asks it, in the asker's name, at each question. */
export function scheduleMemberPorts(ctx: Context): ScheduleMemberPorts {
  return {
    async view(asker, schedule) {
      const queries = ctx.get(scheduleQueriesKey)
      if (queries === undefined)
        return { kind: 'unavailable', reason: 'the schedule row is not there' }
      const id = ScheduleIdSchema.safeParse(schedule)
      const context = id.success ? await contextOf(ctx, asker) : undefined
      if (!id.success || context === undefined) return { kind: 'read', view: null }
      const answer = await queries.get(context, { scheduleId: id.data })
      if (answer.kind === 'ok') return { kind: 'read', view: answer.value }
      const { code } = answer.error
      if (code === 'not_found' || code === 'forbidden') return { kind: 'read', view: null }
      return { kind: 'unavailable', reason: `the schedule cannot be read now: ${code}` }
    },
  }
}

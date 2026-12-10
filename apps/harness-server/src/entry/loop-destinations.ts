import type { Context } from '@deepseek-ai/cordis'
import type { LoopCallDestinations, LoopData } from '@omne-harness/agent-contract'
import { dispatchIdOf } from '@omne-harness/dispatch'
import { sessionRefSchema, tenantIdSchema } from '@omne-harness/dispatch-contract'
import { sessionOfDispatch } from '@omne-harness/dispatch-session'
import type { PrincipalVerifier } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import { toolRuntimeHolder } from '../rows/tool-runtime/holder.ts'
import { verifySessionWork } from '../rows/tool-runtime/session-work.ts'

/** The calls whose run in the background is a dispatch: a delegated dispatch, and the run of a workflow. */
const DISPATCHING: Readonly<Record<string, string>> = { Agents: 'dispatch', DynamicWorkflow: 'run' }
const OWNER = 'loopDestinations'

const commandOf = (given: LoopData): LoopData | undefined =>
  typeof given === 'object' && given !== null && !Array.isArray(given)
    ? (given as Readonly<Record<string, LoopData>>)['command']
    : undefined

/** Where a call of a loop went in the background: for a dispatch, the dispatch and the session of the agent it went to,
 * named as Dispatch names them from the dispatching session and the call, without reading a store. */
export function createLoopDestinations(
  verifier: () => PrincipalVerifier | undefined,
): LoopCallDestinations<unknown> {
  return {
    async of({ principal, tenant, tool, arguments: given, call }) {
      const command = DISPATCHING[tool]
      if (command === undefined || commandOf(given) !== command) return succeed(null)
      const work = await verifySessionWork(verifier(), principal, tenant)
      if (work.kind === 'unavailable')
        return fail({ kind: 'unavailable', owner: OWNER, diagnostic: work.diagnostic })
      // A principal that is the work of no session of this tenant dispatches nothing.
      if (work.kind === 'denied') return succeed(null)
      const encoded = tenantCodec.encode(tenant)
      if (!encoded.ok) throw new TypeError('the tenant of a verified session work does not encode')
      const tenantId = tenantIdSchema.parse(encoded.value)
      const dispatch = dispatchIdOf(tenantId, sessionRefSchema.parse(work.session), call)
      return succeed({ dispatch, session: sessionOfDispatch(tenantId, dispatch) })
    },
  }
}

export const releaseLoopDestinationsOf = (ctx: Context): LoopCallDestinations<unknown> =>
  createLoopDestinations(() => toolRuntimeHolder(ctx).verifier())

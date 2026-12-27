import type { Context } from '@deepseek-ai/cordis'
import { actionPositionExecution } from '@omne-harness/agent'
import { canonicalDigest } from '@omne-harness/tool'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { operationId } from '@omne-harness/workspace-contract'
import { attachIsolatedCopies } from '@omne-harness/workspace-tools'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { verifySessionWork } from '../tool-runtime/session-work.ts'
import { sessionCopiesKey } from '../workspace-copies/service.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>

/** The copies of the verified session of the call, and of the work it dispatched. */
export function bindReleaseIsolatedCopies(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const { principal, tenant, call, request } = parent
  return attachIsolatedCopies(scope, async asked => {
    const who = await verifySessionWork(toolRuntimeHolder(ctx).verifier(), principal, tenant)
    if (who.kind === 'denied') return { kind: 'not-permitted' }
    const copies = ctx.get(sessionCopiesKey, false)
    if (who.kind === 'unavailable' || copies == null) return { kind: 'unavailable' }
    const asking = {
      principal,
      tenant,
      session: who.session,
      execution: actionPositionExecution(request.consumer),
      operation: operationId(`copies-${canonicalDigest({ call })}`)!,
      signal: scope.context.signal,
    }
    return copies.ask(asking, asked)
  })
}

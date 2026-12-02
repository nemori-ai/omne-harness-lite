import type { Context } from '@deepseek-ai/cordis'
import {
  modelDecisionPreparationKey,
  modelProfilesKey,
  modelRequestPreparationKey,
  modelRuntimeKey,
} from '@omne-harness/model-cordis-contract/cordis'
import { attachModels } from '@omne-harness/model-tools'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { LISTING_REQUIREMENT_SOURCE } from '../model-access/index.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { domainCallerOf } from './domain-caller.ts'
import { holdLiveCall } from './live-calls.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>

// Read as the call's principal and tenant, judged as a person's model list is; each service is taken
// at each use, and the session is the verified session of the call, never a value the model gave.
export function bindReleaseModels(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  return holdLiveCall(
    ctx,
    parent,
    attachModels(scope, {
      principal: parent.principal,
      tenant: parent.tenant,
      call: parent.call,
      byProgram: parent.request.invocation.kind === 'programmatic',
      profiles: () => ctx.get(modelProfilesKey, false),
      requirement: { modalities: ['text'], source: LISTING_REQUIREMENT_SOURCE },
      runtime: () => ctx.get(modelRuntimeKey, false),
      requests: () => ctx.get(modelRequestPreparationKey, false),
      decisions: () => ctx.get(modelDecisionPreparationKey, false),
      async session() {
        const verifier = toolRuntimeHolder(ctx).verifier()
        return (await domainCallerOf(verifier, parent.principal, parent.tenant))?.session
      },
    }),
  )
}

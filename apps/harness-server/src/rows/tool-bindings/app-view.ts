import type { Context } from '@deepseek-ai/cordis'
import { interfaceInspectionsKey } from '@omne-harness/interface-access/cordis'
import { attachAppView } from '@omne-harness/interface-tools'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail } from '@omne-harness/operation-result'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { toolMediaStoreKey } from '@omne-harness/tool-cordis-contract/cordis'
import { TOOL_PRODUCT_OWNER } from '@omne-harness/tool-host-local'
import { slotStandings } from '../../slot-standing.ts'
import { meetingInspect } from '../interface-access/meeting.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { holdLiveCall } from './live-calls.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>

/** A look is asked of a client of the tenant of the call; its picture is kept as a product of the call, held as the tool host holds products. */
export function bindReleaseAppView(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const tenant = tenantCodec.encode(parent.tenant)
  const holder = {
    owner: TOOL_PRODUCT_OWNER,
    work: parent.call,
    position: 'result',
    purpose: 'product',
  } as const
  // A look reaches the clients of the tenant where they observe: the worker the front door pins the tenant to.
  const inspect = (): ReturnType<typeof meetingInspect> | undefined => {
    const inspections = ctx.get(interfaceInspectionsKey)
    if (inspections === undefined) return undefined
    const peers = toolRuntimeHolder(ctx).sql?.peers
    return meetingInspect(
      peers,
      () => slotStandings.running(),
      (...asked) => inspections.inspect(...asked),
    )
  }
  return holdLiveCall(
    ctx,
    parent,
    attachAppView(scope, {
      async look(asked, signal) {
        const inspecting = inspect()
        if (inspecting === undefined || !tenant.ok) return { kind: 'unavailable', why: 'unbound' }
        const answer = await inspecting(tenant.value, asked, signal)
        return answer.kind === 'seen' ? { kind: 'unavailable', why: 'mismatched' } : answer
      },
      async now(asked, signal) {
        const inspecting = inspect()
        if (inspecting === undefined || !tenant.ok) return { kind: 'unavailable', why: 'unbound' }
        const answer = await inspecting(tenant.value, asked, signal)
        if (answer.kind === 'image') return { kind: 'unavailable', why: 'mismatched' }
        if (answer.kind !== 'seen') return answer
        const { seen, met } = answer
        return seen.kind === 'structure'
          ? { kind: 'seen', structure: seen.structure, met }
          : {
              kind: 'seen',
              image: { bytes: seen.bytes, width: seen.width, height: seen.height },
              ...(seen.structure !== undefined && { structure: seen.structure }),
              met,
            }
      },
      media: {
        async put({ mediaType, bytes }) {
          const store = ctx.get(toolMediaStoreKey)
          if (store === undefined)
            return fail({
              kind: 'unavailable',
              operation: 'media.put',
              reason: 'no provider stores products on this host',
            })
          const { principal } = parent
          return store.put({ principal, tenant: parent.tenant, holder, mediaType, bytes })
        },
      },
    }),
  )
}

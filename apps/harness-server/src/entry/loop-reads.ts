import type { Context } from '@deepseek-ai/cordis'
import { createLoopMedia, createResultRepresentations } from '@omne-harness/media-adapters'
import { mediaKey } from '@omne-harness/media-cordis-contract/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  runtimeContextKey,
  runtimeContextReaderEligibilityKey,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import { createLoopContextReads } from '@omne-harness/session-adapters/cordis'
import type { SessionId } from '@omne-harness/session-contract'
import { toolRuntimeHolder } from '../rows/tool-runtime/holder.ts'
import { verifySessionWork } from '../rows/tool-runtime/session-work.ts'
import { sessionWorkReaderOf } from './tool-requests.ts'

const OWNER = 'loopReads'
const down = (diagnostic: string) =>
  fail({ kind: 'unavailable' as const, owner: OWNER, diagnostic })

/** What a `runtime_context` node of a loop reads with: the work of the session the principal works for, and its reader eligibility. */
export function releaseLoopContextReadsOf(ctx: Context) {
  const readWork = sessionWorkReaderOf(ctx)
  const asModel = ctx.intercept(runtimeContextKey, { consumer: 'model' })
  return createLoopContextReads<unknown>({
    async work({ principal, tenant }) {
      const verdict = await verifySessionWork(toolRuntimeHolder(ctx).verifier(), principal, tenant)
      if (verdict.kind === 'unavailable') return down(verdict.diagnostic)
      if (verdict.kind === 'denied')
        return fail({ kind: 'denied' as const, action: 'loop-context-read' })
      const session = verdict.session as SessionId
      const read = await readWork({ principal, tenant, session })
      if (read === undefined) return down('the session work reader is unavailable')
      if ('failure' in read) return down(`the session work: ${read.failure.kind}`)
      return succeed({ session, snapshot: read.ok })
    },
    eligibility: () => ctx.get(runtimeContextReaderEligibilityKey),
    context: () => asModel.get(runtimeContextKey),
  })
}

/** What a `media` node of a loop reads with: the media of this tree, taken at each call. */
export const releaseLoopMediaOf = (ctx: Context) =>
  createLoopMedia<unknown>(() => ctx.get(mediaKey))

/** What a tool result's media is made into before Agent adopts it: the media of this tree, taken at each call. */
export const releaseResultRepresentationsOf = (ctx: Context) =>
  createResultRepresentations<unknown>(() => ctx.get(mediaKey))

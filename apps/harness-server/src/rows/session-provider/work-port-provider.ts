import type { Context } from '@deepseek-ai/cordis'
import {
  createWorkPort,
  type SessionFailure,
  type WorkAt,
  type WorkPort,
  type WorkRead,
} from '@omne-harness/session-contract'
import {
  sessionWorkPrincipalsKey,
  SessionWorkPortService,
} from '@omne-harness/session-cordis-contract/cordis'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'
import {
  decodeToolInvocationRef,
  readToolInvocationRef,
} from '@omne-harness/tool-contract/provider'
import { cancelRunOf, inputFateRead, sessionsPortDeps } from '../session-input-sources/port.ts'

const AWAY: Readonly<{ failure: SessionFailure }> = Object.freeze({
  failure: {
    kind: 'unavailable',
    owner: '@omne-harness/session-provider',
    diagnostic: 'Session is not here now',
  },
})

/** The record of some work as its coordinator reads it, wherever the work is held. */
async function recordOf(ctx: Context, at: WorkAt): Promise<WorkRead> {
  const issued = await coordinatorPrincipalsOf(ctx)(at)
  if ('failure' in issued) return issued.failure.kind === 'denied' ? 'none' : 'unavailable'
  const work = await sessionWorkReaderOf(ctx)({ principal: issued.ok, ...at, opensAtRest: true })
  return work === undefined || 'failure' in work ? 'unavailable' : work.ok
}

/** The id Tool has for the call a reference names. */
function toolCallOf(reference: string): string | null {
  const read = decodeToolInvocationRef(reference)
  return 'ok' in read ? readToolInvocationRef(read.ok).call : null
}

const portOf = (ctx: Context, principal: unknown): WorkPort =>
  createWorkPort({
    callOf: toolCallOf,
    read: at => recordOf(ctx, at),
    accept: async input => sessionsPortDeps(ctx).accept()?.({ principal, ...input }) ?? AWAY,
    fate: async input => inputFateRead(ctx)()?.({ principal, ...input }) ?? AWAY,
    cancelRun: async input => {
      const { tenant, session } = input
      const issued = await ctx
        .get(sessionWorkPrincipalsKey, false)
        ?.forSession({ actor: 'maintainer', tenant, session })
      if (issued === undefined || 'failure' in issued) return AWAY
      return cancelRunOf(ctx)()?.({ principal: issued.ok, ...input }) ?? AWAY
    },
  })

/** The provider of `sessionWorkPort`, over the sessions wherever they are held. */
export class SessionWorkPortProvider extends SessionWorkPortService {
  // Not a method: `this.ctx` of a method is the scope of whoever calls it, and only this one has the principals.
  readonly of = (principal: unknown): WorkPort => portOf(this.ctx, principal)
}

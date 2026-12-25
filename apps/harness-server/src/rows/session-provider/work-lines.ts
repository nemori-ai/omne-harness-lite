import type { Context } from '@deepseek-ai/cordis'
import {
  createWorkLines,
  type SessionFailure,
  type WorkAt,
  type WorkRead,
} from '@omne-harness/session-contract'
import {
  sessionKey,
  sessionWorkPrincipalsKey,
  WorkLinesService,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'
import { inputFateRead, sessionsPortDeps } from '../session-input-sources/port.ts'

const AWAY: Readonly<{ failure: SessionFailure }> = Object.freeze({
  failure: {
    kind: 'unavailable',
    owner: '@omne-harness/session-provider',
    diagnostic: 'Session is not here now',
  },
})

/** The record of a session as its coordinator reads it, wherever the session is held. */
export async function workRecordOf(ctx: Context, at: WorkAt): Promise<WorkRead> {
  if (ctx.get(sessionWorkPrincipalsKey, false) === undefined) return 'unavailable'
  const issued = await coordinatorPrincipalsOf(ctx)(at)
  if ('failure' in issued) return issued.failure.kind === 'denied' ? 'none' : 'unavailable'
  const work = await sessionWorkReaderOf(ctx)({ principal: issued.ok, ...at })
  return work === undefined || 'failure' in work ? 'unavailable' : work.ok
}

/** The provider of `workLines`, over the sessions wherever they are held. */
export class WorkLinesProvider extends WorkLinesService {
  readonly #lines = createWorkLines<unknown>({
    read: at => workRecordOf(this.ctx, at),
    accept: async input => sessionsPortDeps(this.ctx).accept()?.(input) ?? AWAY,
    fate: async input => inputFateRead(this.ctx)()?.(input) ?? AWAY,
    cancelRun: async ({ tenant, session, ...asked }) => {
      const maintainer = this.ctx
        .intercept(sessionKey, { caller: 'maintainer' })
        .get(sessionKey, false) as SessionService | undefined
      const issued = await this.ctx
        .get(sessionWorkPrincipalsKey, false)
        ?.forSession({ actor: 'maintainer', tenant, session })
      if (maintainer === undefined || issued === undefined || 'failure' in issued) return AWAY
      return maintainer.work.cancelRun({ principal: issued.ok, tenant, session, ...asked })
    },
  })
  readonly lineOf = this.#lines.lineOf
  readonly standing = this.#lines.standing
  readonly send = this.#lines.send
  readonly fate = this.#lines.fate
  readonly stop = this.#lines.stop
  readonly voiceOf = this.#lines.voiceOf
  readonly segments = this.#lines.segments
}

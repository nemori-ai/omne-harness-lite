import type { Context } from '@deepseek-ai/cordis'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import type { OpenedWork } from '@omne-harness/session-access'

/** Session lets no member read the work: it is read here as the coordinator reads it, for the login the access plugin admitted. */
export function openedWork(ctx: Context): OpenedWork | undefined {
  const work = ctx.intercept(sessionKey, { caller: 'coordinator' }).get(sessionKey)?.work
  return work && (access => work.readWork({ ...access, opensAtRest: true }))
}

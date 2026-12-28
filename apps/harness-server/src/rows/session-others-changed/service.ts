import { Service, type Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { AskedBefore, BroughtIn } from '@omne-harness/session-adapters'

export const sessionOthersChangedKey = 'sessionOthersChanged'

type BringIn = (
  input: Readonly<{
    principal: unknown
    tenant: TenantId
    signal: AbortSignal
    /** A step, unless it says so: the end of a round does not wait twice for a file no record tells of. */
    before?: AskedBefore
    /** Ends with the time that all asked before the same step have together. */
    within?: AbortSignal
  }>,
) => Promise<BroughtIn>

/**
 * Puts what others changed in the files of a session into it, before a step and before a round ends.
 * @owner apps/harness-server/src/rows/session-others-changed
 */
export class SessionOthersChanged extends Service {
  readonly bringIn: BringIn

  constructor(ctx: Context, bringIn: BringIn) {
    super(ctx, sessionOthersChangedKey)
    this.bringIn = bringIn
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionOthersChanged: SessionOthersChanged
  }
}

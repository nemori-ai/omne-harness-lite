import { Service, type Context } from '@deepseek-ai/cordis'
import type { SessionSide } from './session-side.ts'

export const sessionCopiesKey = 'sessionCopies'

/**
 * What the Agent host tells of a session that goes on working: it waits for no landing any more.
 * @owner apps/harness-server/src/rows/workspace-copies
 */
export class SessionCopies extends Service {
  readonly beforeStep: SessionSide['beforeStep']

  constructor(ctx: Context, beforeStep: SessionSide['beforeStep']) {
    super(ctx, sessionCopiesKey)
    this.beforeStep = beforeStep
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionCopies: SessionCopies
  }
}

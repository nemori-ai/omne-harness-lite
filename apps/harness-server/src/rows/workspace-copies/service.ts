import { Service, type Context } from '@deepseek-ai/cordis'
import type { CopyLines } from '@omne-harness/workspace-access'
import type { AgentSide } from './agent-side.ts'
import type { Happened } from './happened.ts'
import type { SessionSide } from './session-side.ts'

export const sessionCopiesKey = 'sessionCopies'

/**
 * Asked by the Agent host before each step of a session, how its copies are then and what of their sources comes into them; by the tool an agent steers its copies with; and by whoever draws the copies, for the sessions that work in them; and by whoever judges what a session did, for what came into its directory by no call of it.
 * @owner apps/harness-server/src/rows/workspace-copies
 */
export class SessionCopies extends Service {
  readonly beforeStep: SessionSide['beforeStep']
  readonly ask: AgentSide
  readonly lines: CopyLines
  readonly happened: Happened

  constructor(
    ctx: Context,
    given: Readonly<{
      beforeStep: SessionSide['beforeStep']
      ask: AgentSide
      lines: CopyLines
      happened: Happened
    }>,
  ) {
    super(ctx, sessionCopiesKey)
    this.beforeStep = given.beforeStep
    this.ask = given.ask
    this.lines = given.lines
    this.happened = given.happened
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionCopies: SessionCopies
  }
}

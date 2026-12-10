import type { AgentLoopJournal } from '@omne-harness/agent-contract'

type Open<P> = AgentLoopJournal<P>['openLoop']

/** Opens the loop once the tenant's view names the execution. That view follows the session's commit;
 *  the release meets it at the agent's start, which a world that opens the loop itself goes around. */
export async function openLoopWhenLocated<P>(
  loops: Pick<AgentLoopJournal<P>, 'openLoop'>,
  input: Parameters<Open<P>>[0],
  withinMs = 10_000,
): ReturnType<Open<P>> {
  const until = performance.now() + withinMs
  for (;;) {
    const opened = await loops.openLoop(input)
    const notYet =
      'failure' in opened &&
      opened.failure.kind === 'denied' &&
      opened.failure.action === 'openLoop'
    if (!notYet || performance.now() > until) return opened
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

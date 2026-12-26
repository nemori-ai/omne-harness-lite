import type { Context } from '@deepseek-ai/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import { sessionInteractionBinding } from '@omne-harness/session-adapters/cordis'
import {
  publishedViewPortsOf,
  readPublishedView,
  type PublishedViewPorts,
} from '../rows/session-ad03/published-view.ts'
import type { SessionCommandReads, SessionInteractionRead } from './command-conditions.ts'
import { conditionsOf } from './command-conditions-point.ts'
import { listedWorkOf } from './listed-work.ts'

type PortsOf = (ctx: Context) => PublishedViewPorts | null

/** The facts a session publishes about who attends it, read for one access.
 * `portsOf` is how the context reaches the session views: a tool binding reads them without the session modes. */
function sessionInteractionOf(ctx: Context, portsOf: PortsOf): SessionInteractionRead {
  return async access => {
    const ports = portsOf(ctx)
    if (ports === null) return fail('the Session or Runtime Context services are absent')
    const view = await readPublishedView(ports, access, sessionInteractionBinding)
    return 'failure' in view ? view : succeed(view.ok.interaction)
  }
}

/** All that says which commands a session can use now, taken from the tree at each read. */
export const sessionCommandReadsOf = (
  ctx: Context,
  portsOf: PortsOf = publishedViewPortsOf,
): SessionCommandReads => ({
  interaction: sessionInteractionOf(ctx, portsOf),
  listed: listedWorkOf(ctx),
  conditions: conditionsOf(ctx),
})

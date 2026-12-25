import type { Context } from '@deepseek-ai/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import { sessionInteractionBinding } from '@omne-harness/session-adapters/cordis'
import { goalStandingOf } from '../rows/goal/examines.ts'
import {
  publishedViewPortsOf,
  readPublishedView,
  type PublishedViewPorts,
} from '../rows/session-ad03/published-view.ts'
import type { SessionInteractionRead } from './command-conditions.ts'

/** The facts a session publishes about who attends it, with whether a goal drives it, read for one access.
 * `portsOf` is how the context reaches the session views: a tool binding reads them without the session modes. */
export function sessionInteractionOf(
  ctx: Context,
  portsOf: (ctx: Context) => PublishedViewPorts | null = publishedViewPortsOf,
): SessionInteractionRead {
  return async access => {
    const ports = portsOf(ctx)
    if (ports === null) return fail('the Session or Runtime Context services are absent')
    const view = await readPublishedView(ports, access, sessionInteractionBinding)
    if ('failure' in view) return view
    const standing = await goalStandingOf(ctx, access, access.session)
    if ('failure' in standing) return standing
    return succeed({ ...view.ok.interaction, ...standing.ok })
  }
}

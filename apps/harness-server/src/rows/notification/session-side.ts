import type { References } from '@omne-harness/notification-local'
import type { NamedWork } from '../session-provider/work-port.ts'

/** The reference the agent of a session is kept under: its line of work; a session the tenant has none of, as it is. Undefined: it cannot be read now. */
export const keptAsOf =
  ({ lineOf }: Pick<NamedWork, 'lineOf'>) =>
  async (tenant: string, session: string): Promise<string | undefined> => {
    const at = await lineOf(tenant, session)
    if (at.kind === 'unavailable') return undefined
    return at.kind === 'line' ? at.line : session
  }

/** An agent is kept under the line of work of its session, and goes on in the last session of that work that is there. */
export function referencesOf(work: NamedWork): References {
  const current: References['current'] = async (tenant, agent) => {
    const at = await work.standing(tenant, agent)
    if (at.kind === 'work') return at.session
    return at.kind === 'on-the-way' ? at.from : agent
  }
  return {
    kept: keptAsOf(work),
    current,
    leads: async (tenant, locator) =>
      locator.kind === 'session'
        ? { ...locator, ref: await current(tenant, locator.ref) }
        : locator,
  }
}

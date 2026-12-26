import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { DRIVEN_WORK_NEED } from '@omne-harness/session-cordis-contract/cordis'
import type { SessionCommandReads, SessionFacts } from '../../src/entry/command-conditions.ts'
import { conditionsOfSession, type Condition } from '../../src/entry/command-conditions-point.ts'
import type { WorkListed } from '../../src/entry/listed-work.ts'

type Lists = Readonly<Record<string, WorkListed>>
/** Reads of what a session can use now: its facts as given, no list that names its work unless one is given, and the conditions of the session with those put beside them. */
export const commandReads = (
  interaction: () => Promise<Outcome<SessionFacts, string>>,
  lists: Lists = {},
  put: Readonly<Record<string, Condition>> = {},
): SessionCommandReads => ({
  interaction,
  listed: async (_at, need) => lists[need] ?? { kind: 'not-listed' },
  conditions: (tenant, name) => {
    const condition = put[name]
    return condition === undefined
      ? conditionsOfSession(tenant, name)
      : { kind: 'found', condition }
  },
})
export const factsRead = (facts: SessionFacts | 'unreadable', lists?: Lists) =>
  commandReads(async () => (facts === 'unreadable' ? fail('unreadable') : succeed(facts)), lists)
export const DRIVEN: Lists = {
  [DRIVEN_WORK_NEED]: { kind: 'listed', says: 'an active goal drives without asking the person' },
}

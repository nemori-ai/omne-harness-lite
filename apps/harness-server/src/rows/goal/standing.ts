import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { goalStandingKey } from '@omne-harness/goal-cordis-contract/cordis'
import type { GoalStandings } from '@omne-harness/goal-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SupplyAnswer } from '@omne-harness/runtime-context-contract'
import { runtimeContextTenantBlocksKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import {
  DRIVEN_WORK_NEED,
  listedWorkContribution,
  type ListedWork,
  type SessionContextBlock,
  sessionContextBlocksKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { conditionEntry, type Condition } from '../../entry/command-conditions-point.ts'
import { EXAMINATION_PURPOSE } from '../goal-session/examiner-calls.ts'
import { closedByLists } from '../session-ad03/closed-commands.ts'

/** The need the conditions of goals read: the sessions that examine for a goal that is not settled. */
export const EXAMINING_NEED = 'goal.examining-work'
const DRIVES_ALONE = 'an active goal drives without asking the person'

async function standingsOf(ctx: Context, tenant: TenantId): Promise<GoalStandings | undefined> {
  const text = tenantCodec.encode(tenant)
  if (!text.ok) return undefined
  const read = await ctx.get(goalStandingKey, false)?.standings(text.value)
  return read?.kind === 'read' ? read.value : undefined
}

const listOf =
  (ctx: Context, list: (standings: GoalStandings) => ListedWork) =>
  async (tenant: TenantId): Promise<SupplyAnswer<ListedWork>> => {
    const standings = await standingsOf(ctx, tenant)
    return standings === undefined
      ? { kind: 'unavailable' }
      : { kind: 'value', value: list(standings) }
  }

/** What other domains may know of goals: which works a goal drives, and which sessions examine for one. */
export const goalLists = (ctx: Context) => [
  listedWorkContribution({
    key: 'goal.driven-work',
    need: DRIVEN_WORK_NEED,
    purpose: 'The works a goal in progress drives in place of the person',
    read: listOf(ctx, ({ drives }) => drives.map(line => ({ line, says: DRIVES_ALONE }))),
  }),
  listedWorkContribution({
    key: 'goal.examining-work',
    need: EXAMINING_NEED,
    purpose: 'The sessions that examine for a goal, which use other commands of its tool',
    read: listOf(ctx, ({ examiners }) => examiners.map(line => ({ line, says: null }))),
  }),
]

/** The conditions the commands of the goal tool name. `agentSets`: whether the agent of a session may set its own goal here. */
export const goalConditions = (agentSets: boolean): Readonly<Record<string, Condition>> => ({
  'goal-settable': {
    when: agentSets ? [] : [{ fact: 'attendance', is: 'attended' }],
    says: 'no person attends this session to confirm a goal',
  },
  examining: {
    when: [{ listed: EXAMINING_NEED }],
    says: 'this session does not examine for a goal',
  },
  working: {
    when: [{ notListed: EXAMINING_NEED }],
    says: 'this session examines for a goal: it reads the brief and hands in its readings',
  },
})

const OF_GOALS = [DRIVEN_WORK_NEED, EXAMINING_NEED]

/** What the model of a session is kept told once the session has a goal, or was made to examine for one: whether it examines now, and the commands that closes. Nothing in any other session. */
export const goalBlock = (ctx: Context): SessionContextBlock => ({
  async read(access, work) {
    const tenant = tenantCodec.encode(access.tenant)
    const standing = tenant.ok
      ? await ctx.get(goalStandingKey, false)?.of(tenant.value, work.line ?? access.session)
      : undefined
    if (standing?.kind !== 'read' || work.residents === undefined) return undefined
    const { examines: examining, has } = standing.value
    if (!examining && !has && work.creation.purpose !== EXAMINATION_PURPOSE) return null
    const closed = await closedByLists(ctx, access, work.residents, OF_GOALS)
    return closed === undefined ? undefined : { examining, closed }
  },
})

/** Puts what other domains may know of goals, for as long as the calling row lives. */
export function putGoalStanding(ctx: Context, agentSets: boolean): void {
  ctx.inject([dynamisKey, runtimeContextTenantBlocksKey, sessionContextBlocksKey], child => {
    for (const list of goalLists(ctx)) child[runtimeContextTenantBlocksKey].register(list)
    child[sessionContextBlocksKey].register('goal.examining', goalBlock(ctx))
    const entries = Object.entries(goalConditions(agentSets))
    ;(child.get(dynamisKey) as DynamisService).put(
      entries.map(([name, condition]) => conditionEntry(name, condition)),
    )
  })
}

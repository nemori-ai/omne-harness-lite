import type { ClosedCommand, SessionInteraction } from '@omne-harness/session-adapters'
import type { Outcome } from '@omne-harness/operation-result'
import type { SessionAccess } from '@omne-harness/session-contract'
import { unmetConditions, type ToolDefinition } from '@omne-harness/tool-contract'

export type SessionFacts = Pick<
  SessionInteraction,
  'attendance' | 'humanInteraction' | 'child' | 'deepest'
> &
  Readonly<{
    examining?: boolean | undefined
    goalActive?: boolean | undefined
    agentSetsGoal?: boolean | undefined
  }>

export type SessionInteractionRead = (
  access: SessionAccess<unknown>,
) => Promise<Outcome<SessionFacts, string>>

export type SessionCommandReads = Readonly<{ interaction: SessionInteractionRead }>

type Condition = Readonly<{
  holds(facts: SessionFacts): boolean
  lacking(facts: SessionFacts): string
}>

const ACTIVE_GOAL_REASON = 'an active goal drives without asking the person'

// The names a command may declare: each a fact the session publishes, or whether it examines for a
// goal, which the goal domain answers. Which command needs which is written in the definition of its tool.
const CONDITIONS: Readonly<Record<string, Condition>> = Object.freeze({
  'person-present': {
    holds: facts => facts.attendance === 'attended',
    lacking: () => 'no person attends this session',
  },
  'goal-settable': {
    holds: facts => facts.attendance === 'attended' || facts.agentSetsGoal === true,
    lacking: () => 'no person attends this session to confirm a goal',
  },
  'person-answers': {
    holds: facts => facts.humanInteraction && facts.goalActive !== true,
    lacking: facts =>
      facts.goalActive === true
        ? ACTIVE_GOAL_REASON
        : 'no person can be asked for an answer in this session now',
  },
  dispatched: {
    holds: facts => facts.child,
    lacking: () => 'this session was not dispatched by another agent',
  },
  'room-below': {
    holds: facts => !facts.deepest,
    lacking: () => 'this session is at the deepest layer: no session can be made below it',
  },
  examining: {
    holds: facts => facts.examining === true,
    lacking: () => 'this session does not examine for a goal',
  },
  working: {
    holds: facts => facts.examining === false,
    lacking: () => 'this session examines for a goal: it reads the brief and hands in its readings',
  },
})

const NOTHING: ReadonlySet<string> = new Set()

export function heldConditions(facts: SessionFacts): ReadonlySet<string> {
  const held = Object.entries(CONDITIONS).filter(([, condition]) => condition.holds(facts))
  return new Set(held.map(([name]) => name))
}

const lackingOf = (unmet: readonly string[], facts: SessionFacts): string =>
  unmet.map(name => CONDITIONS[name]?.lacking(facts) ?? `"${name}" does not hold here`).join('; ')

function closedAnswer(
  tool: string,
  command: string | null,
  unmet: readonly string[],
  facts: SessionFacts,
): string {
  const what = command === null ? 'this tool' : `the command "${command}"`
  return `${tool}: ${what} is not available here: ${lackingOf(unmet, facts)}. Continue without it, or stop and report what you need.`
}

const OF_GOAL: ReadonlySet<string> = new Set(['examining', 'working'])
/** Whose facts a condition is judged by: those the goal domain answers, or those the session publishes (a name nobody knows is the session's). */
export type ConditionOwner = 'goal' | 'session'

function isClosedByOwner(name: string, facts: SessionFacts, owner: ConditionOwner): boolean {
  if (name === 'person-answers' && facts.goalActive === true) return owner === 'goal'
  return OF_GOAL.has(name) === (owner === 'goal')
}

/** The commands of these tools a call would be refused now for a condition of this owner, each with why, in the order given. */
export function closedCommands(
  definitions: readonly ToolDefinition[],
  facts: SessionFacts,
  owner: ConditionOwner,
): readonly ClosedCommand[] {
  const held = heldConditions(facts)
  const closed = (definition: ToolDefinition, command: string | null): ClosedCommand[] => {
    const unmet = unmetConditions(definition, command, held).filter(name =>
      isClosedByOwner(name, facts, owner),
    )
    return unmet.length === 0
      ? []
      : [{ tool: definition.name, command, reason: lackingOf(unmet, facts) }]
  }
  return definitions.flatMap(definition =>
    definition.kind === 'function'
      ? closed(definition, null)
      : definition.commands.flatMap(command => closed(definition, command.name)),
  )
}

const NO_STANDING = {
  attendance: 'unattended',
  humanInteraction: false,
  child: false,
  deepest: true,
} as const

/** The commands the goal domain closes for a session that examines for a goal, drives an active goal, does neither, or cannot do either here (undefined). */
export function goalClosedCommands(
  definitions: readonly ToolDefinition[],
  examining: boolean | undefined,
  goalActive = false,
): readonly ClosedCommand[] {
  return closedCommands(definitions, { ...NO_STANDING, examining, goalActive }, 'goal')
}

export type MetaCommandVerdict =
  | Readonly<{ kind: 'open' }>
  | Readonly<{ kind: 'closed'; answer: string }>
  | Readonly<{ kind: 'unreadable'; diagnostic: string }>

/** Judges one call by the conditions its command declares and the facts the session publishes. */
export async function judgeCallConditions(
  read: SessionCommandReads,
  access: SessionAccess<unknown>,
  definition: ToolDefinition,
  command: string | null,
): Promise<MetaCommandVerdict> {
  if (unmetConditions(definition, command, NOTHING).length === 0) return { kind: 'open' }
  const interaction = await read.interaction(access)
  if ('failure' in interaction)
    return {
      kind: 'unreadable',
      diagnostic: `the standing of the session is unreadable: ${interaction.failure}`,
    }
  const unmet = unmetConditions(definition, command, heldConditions(interaction.ok))
  return unmet.length === 0
    ? { kind: 'open' }
    : { kind: 'closed', answer: closedAnswer(definition.name, command, unmet, interaction.ok) }
}

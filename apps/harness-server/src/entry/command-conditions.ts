import type { ClosedCommand, SessionInteraction } from '@omne-harness/session-adapters'
import type { Outcome } from '@omne-harness/operation-result'
import type { SessionAccess } from '@omne-harness/session-contract'
import { unmetConditions, type ToolDefinition } from '@omne-harness/tool-contract'
import type { ConditionLookup, ConditionPart, Conditions } from './command-conditions-point.ts'
import type { ListedWorkReads, WorkListed } from './listed-work.ts'

export type SessionFacts = Pick<
  SessionInteraction,
  'attendance' | 'humanInteraction' | 'child' | 'deepest'
>

export type SessionInteractionRead = (
  access: SessionAccess<unknown>,
) => Promise<Outcome<SessionFacts, string>>

export type SessionCommandReads = Readonly<{
  interaction: SessionInteractionRead
  listed: ListedWorkReads
  conditions: Conditions
}>

type Shut = Readonly<{ by: string; says: string }>
export type ConditionStanding =
  | Readonly<{ kind: 'judged'; shut: readonly Shut[] }>
  | Readonly<{ kind: 'unreadable'; diagnostic: string }>

const NOTHING: ReadonlySet<string> = new Set()
export const SESSION = 'session'

const factHolds = (part: Extract<ConditionPart, { fact: string }>, facts: SessionFacts): boolean =>
  facts[part.fact] === part.is

type Reads = Readonly<{
  facts(): Promise<Outcome<SessionFacts, string>>
  listed(need: string): Promise<WorkListed>
}>

async function partShuts(
  part: ConditionPart,
  says: string,
  reads: Reads,
): Promise<Shut | null | Readonly<{ unreadable: string }>> {
  if ('fact' in part) {
    const facts = await reads.facts()
    if ('failure' in facts)
      return { unreadable: `the standing of the session is unreadable: ${facts.failure}` }
    return factHolds(part, facts.ok) ? null : { by: SESSION, says }
  }
  const [need, wanted] =
    'listed' in part
      ? ([part.listed, 'listed'] as const)
      : ([part.notListed, 'not-listed'] as const)
  const found = await reads.listed(need)
  if (found.kind === 'unavailable')
    return { unreadable: `the standing of the session is unreadable: ${found.diagnostic}` }
  if (found.kind === wanted) return null
  return { by: need, says: (found.kind === 'listed' ? found.says : null) ?? says }
}

const sourceOf = (part: ConditionPart): string =>
  'fact' in part ? SESSION : 'listed' in part ? part.listed : part.notListed
/** Whose word is asked: everybody's, or that of these alone. */
type Asked = (source: string) => boolean
const EVERYBODY: Asked = () => true

async function standingOf(
  name: string,
  found: ConditionLookup,
  reads: Reads,
  asked: Asked,
): Promise<ConditionStanding> {
  if (found.kind === 'unavailable')
    return { kind: 'unreadable', diagnostic: `the condition "${name}" is ${found.diagnostic}` }
  if (found.kind === 'absent') {
    const says = `"${name}" does not hold here`
    return { kind: 'judged', shut: asked(SESSION) ? [{ by: SESSION, says }] : [] }
  }
  const { when, says } = found.condition
  const shut: Shut[] = []
  for (const part of when.filter(each => asked(sourceOf(each)))) {
    const answer = await partShuts(part, says, reads)
    if (answer !== null && 'unreadable' in answer)
      return { kind: 'unreadable', diagnostic: answer.unreadable }
    if (answer !== null) shut.push(answer)
  }
  return { kind: 'judged', shut }
}

function once<K, V>(read: (key: K) => Promise<V>): (key: K) => Promise<V> {
  const kept = new Map<K, Promise<V>>()
  return key => {
    const known = kept.get(key) ?? read(key)
    kept.set(key, known)
    return known
  }
}

/** How conditions stand in a session now, each fact and each list read once at most, and only when a condition asks for it. */
export function conditionsIn(
  reads: SessionCommandReads,
  access: SessionAccess<unknown>,
  asked: Asked = EVERYBODY,
) {
  const facts = once(() => reads.interaction(access))
  const listed = once((need: string) => reads.listed(access, need))
  const now: Reads = { facts: () => facts(null), listed }
  return once((name: string) => standingOf(name, reads.conditions(access.tenant, name), now, asked))
}

/** One reason for a condition that is shut: the list says more than the fact it stands beside. */
const reasonOf = (shut: readonly Shut[]): string =>
  (shut.find(({ by }) => by !== SESSION) ?? shut[0])?.says ?? ''

function closedAnswer(tool: string, command: string | null, reasons: readonly string[]): string {
  const what = command === null ? 'this tool' : `the command "${command}"`
  return `${tool}: ${what} is not available here: ${reasons.join('; ')}. Continue without it, or stop and report what you need.`
}

export type MetaCommandVerdict =
  | Readonly<{ kind: 'open' }>
  | Readonly<{ kind: 'closed'; answer: string }>
  | Readonly<{ kind: 'unreadable'; diagnostic: string }>

/** Judges one call by the conditions its command declares and how they stand in its session. */
export async function judgeCallConditions(
  reads: SessionCommandReads,
  access: SessionAccess<unknown>,
  definition: ToolDefinition,
  command: string | null,
): Promise<MetaCommandVerdict> {
  const names = unmetConditions(definition, command, NOTHING)
  if (names.length === 0) return { kind: 'open' }
  const standing = conditionsIn(reads, access)
  const reasons: string[] = []
  for (const name of names) {
    const found = await standing(name)
    if (found.kind === 'unreadable') return found
    if (found.shut.length > 0) reasons.push(reasonOf(found.shut))
  }
  return reasons.length === 0
    ? { kind: 'open' }
    : { kind: 'closed', answer: closedAnswer(definition.name, command, reasons) }
}

const commandsOf = (definition: ToolDefinition): readonly (string | null)[] =>
  definition.kind === 'function' ? [null] : definition.commands.map(({ name }) => name)

/** The commands of these tools a call would be refused now for what these sources say (the session itself, or whoever has a list), each with why, in the order given. Undefined: that cannot be told now. */
export async function closedCommands(
  reads: SessionCommandReads,
  access: SessionAccess<unknown>,
  definitions: readonly ToolDefinition[],
  by: readonly string[],
): Promise<readonly ClosedCommand[] | undefined> {
  const standing = conditionsIn(reads, access, source => by.includes(source))
  const closed: ClosedCommand[] = []
  for (const definition of definitions)
    for (const command of commandsOf(definition)) {
      const reasons: string[] = []
      for (const name of unmetConditions(definition, command, NOTHING)) {
        const found = await standing(name)
        if (found.kind === 'unreadable') return undefined
        if (found.shut.length > 0) reasons.push(reasonOf(found.shut))
      }
      if (reasons.length > 0)
        closed.push({ tool: definition.name, command, reason: reasons.join('; ') })
    }
  return closed
}

import type { JsonValue } from '@omne-harness/json-text'
import { canonicalDigest } from '@omne-harness/tool'
import type { StartVerdict } from '@omne-harness/tool'
import {
  commandGatesOf,
  toolGatesOf,
  type Adoption,
  type ParameterContract,
  type ToolCommandDeclaration,
  type ToolDefinition,
} from '@omne-harness/tool-contract'
import { isGuestTool } from './guest-entry-source.ts'

/** A tool as a call was fixed with it, or as it is offered now. */
export type OfferedTool = Readonly<{ definition: ToolDefinition; executor: Adoption }>

type Refused = Extract<StartVerdict, { kind: 'refused' }>
/** What of its command is not as it was let through with: whose it is, whose code runs, what it is given, what it does, its gate or what it may reach. */
export type StandingLost = Exclude<NonNullable<Refused['of']>, 'principal'>

/** How the command a call was let through with stands in the tool as it is offered now. */
export type StandingSince = 'stands' | StandingLost
const LOST: Readonly<Record<StandingLost, true>> = {
  gone: true,
  owner: true,
  executor: true,
  parameters: true,
  effect: true,
  gate: true,
  reach: true,
}
const REASON = 'target-'

/** The loss as the reason a target is refused for, and back. */
export const lostReason = (lost: StandingLost): string => `${REASON}${lost}`
export function lostIn(reason: string): StandingLost | undefined {
  const named = reason.startsWith(REASON) ? reason.slice(REASON.length) : ''
  return Object.hasOwn(LOST, named) ? (named as StandingLost) : undefined
}

const ABOUT: readonly string[] = ['description', 'title', '$comment']

/** A schema without what it only says of itself, and without the order nothing is read from. */
function bare(value: JsonValue): unknown {
  if (value.kind === 'array') {
    const items = value.items.map(bare)
    return value.items.every(item => item.kind === 'string')
      ? items.map(item => JSON.stringify(item)).sort()
      : items
  }
  if (value.kind !== 'object') return value
  return value.entries
    .filter(entry => !(ABOUT.includes(entry.key) && entry.value.kind === 'string'))
    .map(entry => [entry.key, bare(entry.value)] as const)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
}

const parametersOf = ({ schema, vocabulary }: ParameterContract) => ({
  schema: bare(schema),
  vocabulary: [vocabulary.owner, vocabulary.name, vocabulary.digest],
})

type Command = Pick<ToolCommandDeclaration, 'parameters' | 'release' | 'readOnly' | 'consequence'>

const TERMS = ['parameters', 'effect', 'gate', 'reach'] as const

/** What the release judgment and its card read of a tool, told apart. Who else may call it, and how it is told of, is none of it. */
function termsOf(
  definition: ToolDefinition,
  name: string | null,
  { parameters, release, readOnly, consequence }: Command,
): Readonly<Record<(typeof TERMS)[number], unknown>> {
  return {
    parameters: parameters.kind === 'declared' ? parametersOf(parameters.value) : parameters.kind,
    effect: [readOnly === true, consequence ?? null],
    gate: [
      release ?? null,
      commandGatesOf(definition, name, name === null ? [] : [name]),
      toolGatesOf(definition).filter(({ id }) => id === release?.under),
    ],
    reach: [
      isGuestTool(definition) ? definition.declarations.adoption : null,
      definition.declarations.environment,
      definition.kind === 'function' ? (definition.connects ?? []) : [],
    ],
  }
}

function commandOf(definition: ToolDefinition, command: string | null): Command | undefined {
  if (definition.kind === 'commands') return definition.commands.find(each => each.name === command)
  const { parameters, readOnly, consequence } = definition
  return command === null
    ? {
        parameters: { kind: 'declared', value: parameters },
        ...(readOnly === undefined ? {} : { readOnly }),
        ...(consequence === undefined ? {} : { consequence }),
      }
    : undefined
}

/** Whether a call that waited may go on under what it was let through with. Only the command it asked for counts, never the rest of its tool; whatever its release rested on counts whole. */
export function commandStanding(
  accepted: OfferedTool,
  offered: OfferedTool,
  command: string | null,
): StandingSince {
  if (canonicalDigest(accepted.executor) !== canonicalDigest(offered.executor)) return 'executor'
  const then = commandOf(accepted.definition, command)
  const now = commandOf(offered.definition, command)
  if (now === undefined) return 'gone'
  if (then === undefined) return 'parameters'
  const before = termsOf(accepted.definition, command, then)
  const after = termsOf(offered.definition, command, now)
  return (
    TERMS.find(term => canonicalDigest([before[term]]) !== canonicalDigest([after[term]])) ??
    'stands'
  )
}

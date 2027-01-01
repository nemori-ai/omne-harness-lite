import type { JsonValue } from '@omne-harness/json-text'
import { canonicalDigest } from '@omne-harness/tool'
import type {
  Adoption,
  ParameterContract,
  ToolCommandDeclaration,
  ToolDefinition,
} from '@omne-harness/tool-contract'

/** A tool as a call was fixed with it, or as it is offered now. */
export type OfferedTool = Readonly<{ definition: ToolDefinition; executor: Adoption }>

/** How the command a call asked for stands in the tool as it is offered now. */
export type CommandStanding = 'stands' | 'changed' | 'gone'

/** Why a call may not go on after its wait, as the reason of the target it was refused for. */
export const TARGET_CHANGED = 'target-changed'
export const TARGET_GONE = 'target-gone'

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

/** What a call of the command was accepted on: its parameters, its effect and its gate. Who else may call it and how it is told of is none of it. */
function termsOf({ parameters, release, readOnly, consequence }: Command): string {
  const { detail: _detail, ...gate } = release ?? { gate: null }
  return canonicalDigest({
    parameters: parameters.kind === 'declared' ? parametersOf(parameters.value) : parameters.kind,
    gate,
    readOnly: readOnly === true,
    consequence: consequence ?? null,
  })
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

/** Whether the command a call was accepted for is still the one offered: only the command it asked for counts, never the rest of its tool. */
export function commandStanding(
  accepted: OfferedTool,
  offered: OfferedTool,
  command: string | null,
): CommandStanding {
  const same = (left: Adoption, right: Adoption) => canonicalDigest(left) === canonicalDigest(right)
  if (!same(accepted.executor, offered.executor)) return 'changed'
  if (same(accepted.definition.adoption, offered.definition.adoption)) return 'stands'
  const then = commandOf(accepted.definition, command)
  const now = commandOf(offered.definition, command)
  if (then === undefined || now === undefined) return now === undefined ? 'gone' : 'changed'
  return termsOf(then) === termsOf(now) ? 'stands' : 'changed'
}

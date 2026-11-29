import { decodeCommandCallText } from './command-call.ts'
import type {
  ToolCommandRelease,
  ToolDefinition,
  ToolGate,
  ToolImplementationShape,
} from './definitions.ts'

export const IMPLICIT_TOOL_GATE: ToolGate = Object.freeze({
  id: 'invoke',
  title: '调用',
  default: 'ask',
})

export type ToolActionGate =
  | Readonly<{ kind: 'gate'; gate: ToolGate }>
  | Readonly<{ kind: 'ungated' }>

export function toolGatesOf(shape: ToolImplementationShape): readonly [ToolGate, ...ToolGate[]] {
  const declared = shape.kind === 'commands' ? shape.gates : undefined
  return declared === undefined || declared.length === 0
    ? [IMPLICIT_TOOL_GATE]
    : (declared as readonly [ToolGate, ...ToolGate[]])
}

type Chosen = Extract<ToolCommandRelease, { gates: readonly string[] }>

/** The gate the arguments of this call choose: the one its value names, else the one written otherwise; unread, the first. */
function chosenGate(
  definition: ToolImplementationShape,
  release: Chosen,
  effectiveArguments: string | undefined,
): string {
  const first = release.gates[0]!
  if (effectiveArguments === undefined || definition.kind !== 'commands') return first
  const call = decodeCommandCallText(definition, effectiveArguments)
  if ('failure' in call) return first
  const value = call.ok.params.entries.find(entry => entry.key === release.select.field)?.value
  if (value?.kind !== 'string') return first
  const named = release.select.cases.find(entry => entry.value === value.value)?.gate
  return named ?? release.select.otherwise ?? first
}

export function commandGateOf(
  definition: Pick<ToolDefinition, 'kind'> & ToolImplementationShape,
  command: string | null,
  named: readonly string[],
  effectiveArguments?: string,
): ToolActionGate {
  const gates = toolGatesOf(definition)
  const first = { kind: 'gate', gate: gates[0] } as const
  if (definition.kind !== 'commands') return first
  const declared = definition.commands.find(entry => entry.name === command)
  const release = declared?.release
  if (release === undefined) return first
  if ('gates' in release) {
    const id = chosenGate(definition, release, effectiveArguments)
    return { kind: 'gate', gate: gates.find(entry => entry.id === id)! }
  }
  if (release.gate === null) return named.includes(declared!.name) ? { kind: 'ungated' } : first
  // A judged definition names only gates it declares.
  return { kind: 'gate', gate: gates.find(entry => entry.id === release.gate)! }
}

/** Every gate a command may be called under: the one it names, or each of those its arguments choose among. */
export function commandGatesOf(
  definition: Pick<ToolDefinition, 'kind'> & ToolImplementationShape,
  command: string | null,
  named: readonly string[],
): readonly ToolActionGate[] {
  const release =
    definition.kind === 'commands'
      ? definition.commands.find(entry => entry.name === command)?.release
      : undefined
  if (release === undefined || !('gates' in release))
    return [commandGateOf(definition, command, named)]
  const gates = toolGatesOf(definition)
  return release.gates.map(id => ({ kind: 'gate', gate: gates.find(entry => entry.id === id)! }))
}

import type { BindingKind } from '@omne-harness/execution-environment-contract'
import { decodeCommandCallText } from './command-call.ts'
import type { ToolCommandRelease, ToolGate, ToolImplementationShape } from './definitions.ts'

export const IMPLICIT_TOOL_GATE: ToolGate = Object.freeze({
  id: 'invoke',
  title: '调用',
  default: 'ask',
})

/** The gate a tool has for where the programs it starts connect. Without it, or `connects` of a function, they connect nowhere. */
export const REACH_GATE = 'network'
const IMPLICIT_REACH_GATE: ToolGate = Object.freeze({
  id: REACH_GATE,
  title: '连外面的去处',
  default: 'ask',
  targeted: true,
})

export type ToolActionGate =
  | Readonly<{ kind: 'gate'; gate: ToolGate }>
  | Readonly<{ kind: 'ungated' }>

/** The gate a call comes to and the layers it may run on, null when none would tell its calls apart. `nowhere`: none given takes it. */
export type CommandStanding =
  | Readonly<{ gate: ToolActionGate; under?: ToolGate; layers: readonly string[] | null }>
  | 'nowhere'

export function toolGatesOf(shape: ToolImplementationShape): readonly [ToolGate, ...ToolGate[]] {
  if (shape.kind === 'function')
    return shape.connects === undefined
      ? [IMPLICIT_TOOL_GATE]
      : [IMPLICIT_TOOL_GATE, IMPLICIT_REACH_GATE]
  const declared = shape.gates
  return declared === undefined || declared.length === 0
    ? [IMPLICIT_TOOL_GATE]
    : (declared as readonly [ToolGate, ...ToolGate[]])
}

type Chosen = Extract<ToolCommandRelease, { gates: readonly string[] }>

/** The gate the arguments of this call choose; what cannot be read comes to the first, which is the strictest. */
function chosenGate(
  definition: ToolImplementationShape,
  { gates, select }: Chosen,
  effectiveArguments: string | undefined,
): string {
  const strictest = gates[0]!
  if (effectiveArguments === undefined || definition.kind !== 'commands') return strictest
  const call = decodeCommandCallText(definition, effectiveArguments)
  if ('failure' in call) return strictest
  const value = call.ok.params.entries.find(entry => entry.key === select.field)?.value
  const otherwise = select.otherwise ?? strictest
  if (value === undefined && select.given !== undefined) return otherwise
  if (value?.kind !== 'string') return strictest
  return select.cases.find(entry => entry.value === value.value)?.gate ?? select.given ?? otherwise
}

function releaseOf(
  definition: ToolImplementationShape,
  command: string | null,
): ToolCommandRelease | undefined {
  return definition.kind === 'commands'
    ? definition.commands.find(entry => entry.name === command)?.release
    : undefined
}

const SANDBOX: BindingKind = 'stateless_sandbox'
const HOST: BindingKind = 'host_machine'

/** The sandbox and the host are never both answered: one missing for a while must not mean the other. */
const apart = (layers: readonly string[]): readonly string[] =>
  layers.includes(SANDBOX) ? layers.filter(layer => layer !== HOST) : layers

const layersOf = ({ on }: ToolGate, given: readonly string[]): readonly string[] =>
  apart(on === undefined ? given : given.filter(layer => on.layers.includes(layer)))

/** One answer for who releases a call and who places it; `given` null: the tool starts nothing a layer would hold. */
export function commandStandingOf(
  definition: ToolImplementationShape,
  command: string | null,
  named: readonly string[],
  effectiveArguments: string | undefined,
  given: readonly string[] | null,
): CommandStanding {
  const gates = toolGatesOf(definition)
  const called = (id: string) => gates.find(entry => entry.id === id)!
  const release = releaseOf(definition, command)
  if (release !== undefined && 'gate' in release && release.gate === null)
    if (command !== null && named.includes(command)) {
      const layers = given && apart(given)
      return layers?.length === 0 ? 'nowhere' : { gate: { kind: 'ungated' }, layers }
    }
  const id =
    release === undefined
      ? null
      : 'gates' in release
        ? chosenGate(definition, release, effectiveArguments)
        : release.gate
  const chosen = id === null ? gates[0] : called(id)
  const under = release?.under === undefined ? {} : { under: called(release.under) }
  const at = (gate: ToolGate, layers: readonly string[] | null): CommandStanding => ({
    gate: { kind: 'gate', gate },
    ...under,
    layers,
  })
  if (given === null) return at(chosen, null)
  const layers = layersOf(chosen, given)
  if (layers.length > 0) return at(chosen, layers)
  if (chosen.on?.without === undefined) return 'nowhere'
  const instead = called(chosen.on.without)
  const there = layersOf(instead, given)
  return there.length === 0 ? 'nowhere' : at(instead, there)
}

/** The gate alone, of a call that no layer is asked about. */
export function commandGateOf(
  definition: ToolImplementationShape,
  command: string | null,
  named: readonly string[],
  effectiveArguments?: string,
): ToolActionGate {
  const standing = commandStandingOf(definition, command, named, effectiveArguments, null)
  if (standing === 'nowhere') throw new Error('without layers every call comes to a gate')
  return standing.gate
}

/** Every gate a command may be called under: each its arguments choose among, and the one each gives way to. */
export function commandGatesOf(
  definition: ToolImplementationShape,
  command: string | null,
  named: readonly string[],
): readonly ToolActionGate[] {
  const release = releaseOf(definition, command)
  if (release !== undefined && 'gate' in release && release.gate === null)
    if (command !== null && named.includes(command)) return [{ kind: 'ungated' }]
  const gates = toolGatesOf(definition)
  const ids =
    release === undefined ? [] : 'gates' in release ? release.gates : [release.gate ?? gates[0].id]
  const first = ids.length === 0 ? [gates[0].id] : ids
  const instead = first.flatMap(id => gates.find(entry => entry.id === id)?.on?.without ?? [])
  return [...new Set([...first, ...instead])].map(id => ({
    kind: 'gate',
    gate: gates.find(entry => entry.id === id)!,
  }))
}

export function reachGateOf(
  definition: ToolImplementationShape,
  command: string | null,
): Readonly<{ gate: ToolGate; under?: ToolGate }> | undefined {
  const gates = toolGatesOf(definition)
  const gate = gates.find(({ id, targeted }) => id === REACH_GATE && targeted === true)
  if (gate === undefined) return undefined
  const below =
    definition.kind === 'function' ? IMPLICIT_TOOL_GATE.id : releaseOf(definition, command)?.under
  const under = gates.find(({ id }) => id === below)
  return under === undefined ? { gate } : { gate, under }
}

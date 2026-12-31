import {
  environmentNeedSchema,
  type BindingKind,
  type EnvironmentNeedDeclaration,
} from '@omne-harness/execution-environment-contract'
import { writeJsonText } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import {
  commandStandingOf,
  type CommandStanding,
  type ToolDefinition,
  type ToolFailure,
} from '@omne-harness/tool-contract'
import { namedUngated } from './tool-release-manifest.ts'

/** Where the starts of a tool may land, as the tenant set it: worked out by the system, never on the host, or straight on it. */
export type EnvironmentPermission = 'computed' | 'never-host' | 'host'
/** What decides the layers of a tool: whether this machine has a sandbox, settled when the server starts, and that setting. */
export type ToolPlace = Readonly<{ sandbox: boolean; permission: EnvironmentPermission }>
/** `pass`: the judging pass over a batch, within which the tenant's choice is read once. */
export type ToolPlaces = (
  tenant: TenantId,
  tool: string,
  pass?: string,
) => Promise<Outcome<ToolPlace, ToolFailure>>

/** What a call released to run on the host itself carries as its release target. A destination never reads so: it has a port. */
export const HOST_RELEASE = 'host'

const SANDBOX: BindingKind = 'stateless_sandbox'
const HOST: BindingKind = 'host_machine'

function needOf(definition: ToolDefinition): EnvironmentNeedDeclaration | null {
  const { environment } = definition.declarations
  if (environment === null) return null
  const read = environmentNeedSchema['~standard'].validate(
    JSON.parse(writeJsonText(environment.value)),
  )
  if (read instanceof Promise || read.issues !== undefined)
    throw new TypeError(`the environment declaration of ${definition.name} is not readable`)
  return read.value
}

/** Null: the tool starts no process, so these two layers do not tell its calls apart. */
export function layersGiven(
  definition: ToolDefinition,
  { sandbox, permission }: ToolPlace,
): readonly BindingKind[] | null {
  const need = needOf(definition)
  if (need === null || !need.facilities.some(key => key === 'command' || key === 'terminal'))
    return null
  const allowed: readonly BindingKind[] = [
    ...(sandbox && permission !== 'host' ? [SANDBOX] : []),
    ...(permission === 'never-host' ? [] : [HOST]),
  ]
  return allowed.filter(layer => need.layers.includes(layer))
}

export type StandingCall = Readonly<{
  definition: ToolDefinition
  command: string | null
  effectiveArguments: string | undefined
}>

/** The one place both sides ask: what releases a call, and what finds it a place to run. */
export const standingAt = (
  { definition, command, effectiveArguments }: StandingCall,
  place: ToolPlace,
): CommandStanding =>
  commandStandingOf(
    definition,
    command,
    namedUngated(definition.name),
    effectiveArguments,
    layersGiven(definition, place),
  )

export const releasesToHost = (standing: Exclude<CommandStanding, 'nowhere'>): boolean =>
  standing.gate.kind === 'gate' &&
  standing.gate.gate.on?.layers.every(layer => layer === HOST) === true

/** Why no layer took it, for who asked and for the person. */
export const whyNowhere = ({ sandbox, permission }: ToolPlace): string =>
  permission === 'never-host' && sandbox
    ? 'The settings of this tool never let it run on the computer itself, and this call asks for that. Leave that out and it runs in the sandbox, or ask the user to change the setting.'
    : permission === 'never-host'
      ? 'The settings of this tool let it run in a sandbox only, and this computer has none. Ask the user to change the setting.'
      : 'Nothing here can run this call: this tool runs in a sandbox only, and this computer has none.'

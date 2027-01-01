import type { ReviewSubject } from '@omne-harness/authorization'
import { fail, succeed } from '@omne-harness/operation-result'
import { canonicalDigest } from '@omne-harness/tool'
import {
  selectCommandText,
  type Adoption,
  type CommandStanding,
  type ReleaseDetailAnswer,
  type ReleaseTarget,
  type ReleaseTargetReading,
  type ToolActionTarget,
  type ToolActionResolution,
  type ToolAvailability,
  type ToolCallLabel,
  type ToolGate,
  type ToolReleaseDetails,
} from '@omne-harness/tool-contract'
import {
  forwardIntentOfCall,
  forwardReasonOfCall,
  type ArgumentsCheck,
} from '@omne-harness/tool-host-local'
import {
  HELD_UNREAD,
  releaseToolConsumer,
  resolveForwardTarget,
  type ForwardRequestPorts,
} from './tool-forward-requests.ts'
import { TOOL_CATEGORY } from './permission-declarations.ts'
import { reviewedCall, type ReviewedCall } from './reviewed-call.ts'
import {
  HOST_RELEASE,
  releasesToHost,
  standingAt,
  whyNowhere,
  type StandingCall,
  type ToolPlace,
} from './tool-layers.ts'
import { callOf } from './tool-requests.ts'

const unavailable = (diagnostic: string) =>
  fail({ kind: 'unavailable' as const, dependency: 'tool-action', diagnostic })

type Input = Parameters<ToolActionResolution<unknown>['resolve']>[0] & Readonly<{ pass?: string }>
export type ActionResolution = Readonly<{
  resolve(input: Input): ReturnType<ToolActionResolution<unknown>['resolve']>
}>

// A release card's label, from the very definition admission judged, never the model's intent; the detail is what the implementer says this call would do, asked once with the same arguments.
export type ToolCallLabeling = Readonly<{
  label(
    input: Omit<Input, 'name'> & Readonly<{ definition: Adoption }>,
  ): Promise<
    (Omit<ToolCallLabel, 'intent'> & Readonly<{ detail: ReleaseDetailAnswer }>) | undefined
  >
}>
export type ToolCallTargets = Readonly<{
  target(
    input: Omit<Input, 'name'> & Readonly<{ definition: Adoption }>,
  ): Promise<ReleaseTargetReading>
}>

const NO_DETAILS = { kind: 'unavailable', reason: 'no-provider' } as const
const DETAILS_THREW = { kind: 'unavailable', reason: 'threw' } as const
const UNREAD = {
  kind: 'unavailable',
  reason: 'the definition of the call could not be read now',
} as const

export type ToolCallReviewed = Readonly<{
  reviewed(
    input: Parameters<ToolCallLabeling['label']>[0],
  ): Promise<(ReviewedCall & Pick<ReviewSubject, 'where'>) | undefined>
}>
const whereOf = ({ layers }: Exclude<CommandStanding, 'nowhere'>): ReviewSubject['where'] =>
  layers === null ? 'service' : layers.includes('host_machine') ? 'host' : 'sandbox'

type Labeled = Readonly<{
  availability: Extract<ToolAvailability, { kind: 'available' }>
  called: Extract<ReturnType<typeof callOf>, { label: unknown }>
}>

const THE_HOST: ReleaseTarget = {
  key: HOST_RELEASE,
  rows: [{ label: '在哪里跑', value: '直接在这台电脑上，以你的身份，不受沙箱限制' }],
}

/** The host itself, when the gate of this call releases to it; checked again where the call is placed. */
export function hostLanding(
  asked: Pick<
    Parameters<ToolReleaseDetails<unknown>['describe']>[0],
    'availability' | 'command' | 'effectiveArguments'
  >,
  place: ToolPlace,
): Extract<ReleaseTargetReading, { kind: 'target' }> | null {
  const { definition } = asked.availability
  const standing = standingAt({ ...asked, definition }, place)
  return standing !== 'nowhere' && releasesToHost(standing) ? { kind: 'target', ...THE_HOST } : null
}

export function createToolCallLabeling(
  ports: ForwardRequestPorts &
    Readonly<{ details?: () => ToolReleaseDetails<unknown> | undefined }>,
): ToolCallLabeling & ToolCallTargets & ToolCallReviewed {
  const definitionOf = async (
    input: Parameters<ToolCallLabeling['label']>[0],
  ): Promise<Labeled | ReturnType<typeof callOf> | undefined> => {
    const release = ports.release()
    const catalog = ports.catalog()
    if (release.kind !== 'trusted' || catalog === undefined) return undefined
    const inspected = await catalog.inspect({
      principal: input.principal,
      tenant: input.tenant,
      name: input.definition.name,
      command: null,
      consumer: releaseToolConsumer(release),
    })
    if ('failure' in inspected || inspected.ok.kind !== 'available') return undefined
    const { definition } = inspected.ok
    if (canonicalDigest(definition.adoption) !== canonicalDigest(input.definition)) return undefined
    const called = callOf(definition, input.effectiveArguments)
    return 'answer' in called ? called : { availability: inspected.ok, called }
  }
  const asked = (input: Parameters<ToolCallLabeling['label']>[0], labeled: Labeled) => ({
    principal: input.principal,
    tenant: input.tenant,
    availability: labeled.availability,
    command: labeled.called.label.command,
    effectiveArguments: input.effectiveArguments,
  })
  return {
    async label(input) {
      const labeled = await definitionOf(input)
      if (labeled === undefined || !('availability' in labeled)) return undefined
      const { tool, command, preview } = labeled.called.label
      const details = ports.details?.()
      const detail =
        details === undefined
          ? NO_DETAILS
          : await details.describe(asked(input, labeled)).catch(() => DETAILS_THREW)
      return { tool, command, preview, detail }
    },
    async reviewed(input) {
      const labeled = await definitionOf(input)
      if (labeled === undefined || !('availability' in labeled)) return undefined
      const { definition } = labeled.availability
      const { command } = labeled.called.label
      const place = await ports.places(input.tenant, definition.name)
      if ('failure' in place) return undefined
      const { effectiveArguments } = input
      const standing = standingAt({ definition, command, effectiveArguments }, place.ok)
      const call = reviewedCall(definition, effectiveArguments)
      return standing === 'nowhere' || call === null
        ? undefined
        : { ...call, where: whereOf(standing) }
    },
    async target(input) {
      const labeled = await definitionOf(input)
      if (labeled === undefined) return UNREAD
      // A call its tool answers as an argument error performs no action, so it lands nowhere.
      if (!('availability' in labeled)) return { kind: 'none' }
      const target = ports.details?.()?.target
      return target === undefined
        ? NO_DETAILS
        : target(asked(input, labeled)).catch(() => DETAILS_THREW)
    },
  }
}

type Available = Extract<ToolAvailability, { kind: 'available' }>
type Definition = Available['definition']

export function landsOnTarget(definition: Definition, command: string | null): { target?: true } {
  const declared =
    definition.kind === 'commands'
      ? definition.commands.find(entry => entry.name === command)
      : undefined
  return declared?.release?.target === true ? { target: true } : {}
}

async function judgedDefinition(ports: ForwardRequestPorts, input: Input) {
  const release = ports.release()
  const catalog = ports.catalog()
  if (release.kind !== 'trusted' || catalog === undefined)
    return unavailable('The release snapshot or the catalog is unavailable.')
  const inspected = await catalog.inspect({
    principal: input.principal,
    tenant: input.tenant,
    name: input.name,
    command: null,
    consumer: releaseToolConsumer(release),
  })
  if ('failure' in inspected) return inspected
  const availability = inspected.ok
  if (
    availability.kind !== 'available' ||
    canonicalDigest(availability.definition.adoption) !== canonicalDigest(input.definition)
  )
    return unavailable('The judged definition is not the one the catalog offers now.')
  const entry = release.manifest.entries.find(item => item.asset.name === input.name)
  const released =
    entry !== undefined &&
    availability.layer.kind === 'official' &&
    canonicalDigest(availability.definition.adoption) === canonicalDigest(entry.asset.adoption)
  return succeed({ availability, released })
}

function namedCommand(definition: Definition, effectiveArguments: string): string | null {
  if (definition.kind === 'function') return null
  const selected = selectCommandText(
    definition.commands.map(command => command.name),
    effectiveArguments,
  )
  return 'ok' in selected ? selected.ok : null
}

type ResolutionPorts = ForwardRequestPorts & Readonly<{ checkArguments?: ArgumentsCheck<unknown> }>

async function isMalformed(
  { checkArguments }: ResolutionPorts,
  { principal, tenant }: Input,
  availability: Extract<ToolAvailability, { kind: 'available' }>,
  command: string | null,
  effective: string,
): Promise<boolean> {
  const call = { original: effective, effective, complete: true }
  const read = await checkArguments?.(
    { principal, tenant },
    { availability, command, arguments: call },
  )
  return read?.kind === 'invalid'
}

type Standing = Exclude<CommandStanding, 'nowhere'>

/** That a card may be answered outside counts only where the tool came with the deployment. */
function saidBy({ layer }: Pick<Available, 'layer'>, gate: ToolGate): ToolGate {
  const { outside, ...rest } = gate
  return outside === undefined || layer.kind === 'official' ? gate : rest
}
const partsOf = ({ gate, under }: Standing, tool: Pick<Available, 'layer'>) => ({
  gate: gate.kind === 'gate' ? { ...gate, gate: saidBy(tool, gate.gate) } : gate,
  ...(under === undefined ? {} : { under: saidBy(tool, under) }),
})

const landsOf = (
  { definition, command }: StandingCall,
  standing: Standing,
): Pick<ToolActionTarget, 'target'> =>
  releasesToHost(standing) ? { target: THE_HOST } : landsOnTarget(definition, command)

export function createToolActionResolution(ports: ResolutionPorts): ActionResolution {
  return {
    async resolve(input) {
      const judged = await judgedDefinition(ports, input)
      if ('failure' in judged) return judged
      const place = await ports.places(input.tenant, input.name, input.pass)
      if ('failure' in place) return place
      const { availability, released } = judged.ok
      const { definition } = availability
      const { effectiveArguments } = input
      const called = callOf(definition, effectiveArguments)
      const command =
        'answer' in called ? namedCommand(definition, effectiveArguments) : called.command
      const asked = {
        definition,
        command,
        effectiveArguments: 'answer' in called ? undefined : effectiveArguments,
      }
      const own = standingAt(asked, place.ok)
      if (own === 'nowhere') return succeed({ kind: 'nowhere', why: whyNowhere(place.ok) })
      if ('answer' in called)
        return succeed({
          kind: 'argument-error',
          gate: own.gate,
          field: 'command',
          reason: 'unknown-command',
        })
      const capability = released
        ? undefined
        : ports.sourced?.().entry(input, input.name)?.capability
      const judgedBy = {
        ...partsOf(own, availability),
        ...(capability === undefined ? {} : { capability }),
      }
      if (await isMalformed(ports, input, availability, command, effectiveArguments))
        return succeed({
          kind: 'argument-error',
          ...judgedBy,
          field: 'arguments',
          reason: 'arguments-refused',
        })
      if (input.name !== 'Tools' || command !== 'execute')
        return succeed({ kind: 'own', ...judgedBy, ...landsOf(asked, own) })
      if (!released) return unavailable('Tools is not available as released')
      return carriedAction(ports, input, definition, own.gate)
    },
  }
}

async function carriedAction(
  ports: ResolutionPorts,
  input: Input,
  definition: Definition,
  own: Standing['gate'],
): ReturnType<ActionResolution['resolve']> {
  const refused = (field: string, reason: string) =>
    succeed({ kind: 'argument-error' as const, gate: own, field, reason })
  const effective = input.effectiveArguments
  const carrying = {
    definition,
    command: 'execute',
    arguments: { original: effective, effective, complete: true },
  } as const
  const intent = forwardIntentOfCall(carrying)
  if (intent === null) return refused('arguments', 'tools-execute-arguments')
  const said = forwardReasonOfCall(carrying)
  const resolved = await resolveForwardTarget(ports, input, intent, 'nonresident', said)
  if ('failure' in resolved) {
    const { failure } = resolved
    // A target the forward refuses (resident, not included, not available) is no target either.
    if (failure.kind === 'denied') return refused('name', 'target-refused')
    if (failure.kind === 'invalid') return refused(failure.field, failure.reason)
    if (failure.kind === 'unavailable' && failure.dependency === HELD_UNREAD)
      return refused('name', 'target-unread')
    return resolved
  }
  const { capability } = resolved.ok
  const target = resolved.ok.availability.definition
  const targetCall = callOf(target, resolved.ok.effective)
  const place = await ports.places(input.tenant, target.name, input.pass)
  if ('failure' in place) return place
  const asked = {
    definition: target,
    command: intent.command,
    effectiveArguments: 'answer' in targetCall ? undefined : resolved.ok.effective,
  }
  const standing = standingAt(asked, place.ok)
  if (standing === 'nowhere') return succeed({ kind: 'nowhere', why: whyNowhere(place.ok) })
  const performed = {
    name: intent.name,
    ...(capability.category === TOOL_CATEGORY ? {} : { capability }),
    definition: target.adoption,
    command: intent.command,
    effectiveArguments: resolved.ok.effective,
    ...partsOf(standing, resolved.ok.availability),
  }
  const malformed = (reason: string) =>
    succeed({
      kind: 'argument-error' as const,
      gate: own,
      field: 'arguments',
      reason,
      target: performed,
    })
  // A call its target would answer with usage carries no action either.
  if ('answer' in targetCall) return malformed('target-call-refused')
  if (
    await isMalformed(ports, input, resolved.ok.availability, intent.command, resolved.ok.effective)
  )
    return malformed('target-arguments-refused')
  return succeed({
    kind: 'carried',
    carrier: { name: input.name, definition: definition.adoption, gate: own },
    target: { ...performed, ...landsOf(asked, standing) },
  })
}

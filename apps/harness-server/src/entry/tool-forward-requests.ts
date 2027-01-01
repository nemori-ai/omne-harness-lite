import { writeJsonText } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { canonicalDigest } from '@omne-harness/tool'
import type { Access } from '@omne-harness/legal-identity'
import {
  callLabel,
  type Adoption,
  type ConsumerRef,
  type FixedToolRequest,
  type Reply,
  type ToolActionGate,
  type ToolCatalog,
  type ToolAvailability,
  type ToolConsumerProfile,
  type ToolForwardIntent,
  type ToolInvokeRequest,
} from '@omne-harness/tool-contract'
import {
  encodeCommandCall,
  needsIntent,
  toolAvailabilityReference,
  type ToolAuthority,
  type ToolCapabilityIdentity,
  type ToolForwardParent,
} from '@omne-harness/tool-contract/provider'
import { askedModeOf, statedIntentOf, SOURCE_ENTRY_SETTINGS } from '@omne-harness/tool-host-local'
import type { CurrentHeldTool } from '../rows/tool-host/held-current.ts'
import { HELD_TOOL_SETTINGS } from '../rows/tool-host/held-tools.ts'
import { toolCapability } from './permission-declarations.ts'
import { sourcedEntryFor, type SourcedEntries } from './tool-entry-sources.ts'
import { callTermsOf, type CallTermReads } from './tool-call-terms.ts'
import { standingAt, whyNowhere, type ToolPlaces } from './tool-layers.ts'
import { targetResidency, type TargetView } from './tool-target-residency.ts'

export const PROGRAM_PARENTS = ['Code', 'DRB'] as const
const EMPTY_PARAMS = { kind: 'object', entries: [] } as const
import type { ToolRelease } from './tool-release.ts'

type Trusted = Extract<ToolRelease, { kind: 'trusted' }>
export type ForwardRequestPorts = Readonly<{
  release(): ToolRelease
  catalog(): ToolCatalog<unknown> | undefined
  view(): TargetView | undefined
  /** The entries of the tool entry sources; absent, only release tools are targets. */
  sourced?(): SourcedEntries
  places: ToolPlaces
  held?(access: Access<unknown>, name: string): Promise<CurrentHeldTool>
  admitted?(
    consumer: ConsumerRef,
    target: Readonly<{ definition: Adoption; gate: ToolActionGate }>,
    match: 'same-definition' | 'same-gate',
  ): boolean
}>
const unavailable = (diagnostic: string) =>
  fail({ kind: 'unavailable' as const, dependency: 'tools-target', diagnostic })
const invalid = (field: string, reason: string) => fail({ kind: 'invalid' as const, field, reason })
export const HELD_UNREAD = 'tenant-tools'

export function releaseToolConsumer(release: Trusted): ToolConsumerProfile {
  const { capabilities, conversion, attachmentAccess } = release.manifest.consumer
  return { capabilities, conversion, attachmentAccess }
}

/** The name alone never grants the provider's Tools capability. */
export function isReleaseToolsRequest(release: ToolRelease, request: FixedToolRequest): boolean {
  return isReleaseToolRequest(release, request, 'Tools')
}

export function isReleaseToolRequest(
  release: ToolRelease,
  request: FixedToolRequest,
  name: string,
): boolean {
  if (
    release.kind !== 'trusted' ||
    request.availability.kind !== 'available' ||
    request.availability.layer.kind !== 'official'
  )
    return false
  const entry = release.manifest.entries.find(item => item.asset.name === name)
  return (
    entry !== undefined &&
    canonicalDigest(request.availability.definition.adoption) ===
      canonicalDigest(entry.asset.adoption) &&
    canonicalDigest(request.availability.executor) === canonicalDigest(entry.module.executor)
  )
}

type TargetDefinition = Extract<ToolAvailability, { kind: 'available' }>['definition']
type ReleaseEntry = Trusted['manifest']['entries'][number]
type TargetAccess = Pick<ToolForwardParent<unknown>, 'principal' | 'tenant'>
type Available = Extract<ToolAvailability, { kind: 'available' }>

/** Where the catalog has the target from: the release, or a source that owns its name. */
type TargetOrigin =
  | Readonly<{ kind: 'release'; entry: ReleaseEntry }>
  | Readonly<{ kind: 'source'; entries: SourcedEntries }>
  | Readonly<{ kind: 'held'; held: ToolAuthority }>

async function targetOrigin(
  ports: ForwardRequestPorts,
  release: Trusted,
  access: TargetAccess,
  intent: ToolForwardIntent,
) {
  if (intent.name === 'Tools') return invalid('name', 'recursive-tools-execute')
  const entry = release.manifest.entries.find(item => item.asset.name === intent.name)
  if (entry !== undefined) return succeed<TargetOrigin>({ kind: 'release', entry })
  const entries = ports.sourced?.()
  if (entries?.owns(access, intent.name) === true)
    return succeed<TargetOrigin>({ kind: 'source', entries })
  const held = await ports.held?.(access, intent.name)
  if (held?.kind === 'unavailable')
    return fail({
      kind: 'unavailable' as const,
      dependency: HELD_UNREAD,
      diagnostic: held.diagnostic,
    })
  if (held?.kind === 'unfit') return unavailable(held.reason)
  return held?.kind === 'held'
    ? succeed<TargetOrigin>({ kind: 'held', held: held.authority })
    : invalid('name', 'unknown-target')
}

function isReleaseAdoption(
  availability: ToolAvailability,
  entry: ReleaseEntry,
): availability is Available {
  return (
    availability.kind === 'available' &&
    availability.layer.kind === 'official' &&
    canonicalDigest(availability.definition.adoption) === canonicalDigest(entry.asset.adoption) &&
    canonicalDigest(availability.executor) === canonicalDigest(entry.module.executor)
  )
}

type Target = Readonly<{
  availability: Available
  capability: ToolCapabilityIdentity
  settings: ToolInvokeRequest['settings']
  match?: 'same-definition' | 'same-gate'
}>

export type TargetResidency = 'nonresident' | 'listed'

async function heldTarget(
  ports: ForwardRequestPorts,
  access: TargetAccess,
  availability: Available,
  held: ToolAuthority,
  required: TargetResidency,
): Reply<Target> {
  if (
    canonicalDigest(availability.layer) !== canonicalDigest(held.layer) ||
    canonicalDigest(availability.definition.adoption) !== canonicalDigest(held.asset.adoption)
  )
    return unavailable(
      'The version of the tool the tenant holds now is not the one the catalog offers.',
    )
  const nonresident = await targetResidency(ports.view(), access, availability, required)
  if ('failure' in nonresident) return nonresident
  return succeed({
    availability,
    capability: toolCapability(held.asset.name),
    settings: HELD_TOOL_SETTINGS,
    match: 'same-definition',
  })
}

async function releaseTarget(
  ports: ForwardRequestPorts,
  access: TargetAccess,
  availability: Available,
  entry: ReleaseEntry,
  required: TargetResidency,
): Reply<Target> {
  if (!isReleaseAdoption(availability, entry))
    return unavailable('The exact target release adoption is unavailable.')
  const nonresident = await targetResidency(ports.view(), access, availability, required)
  if ('failure' in nonresident) return nonresident
  return succeed({
    availability,
    capability: toolCapability(entry.asset.name),
    settings: entry.settings,
  })
}

// A source entry is forwarded unless the session keeps it resident; it is the entry its source listed to this asker just now.
async function sourceTarget(
  ports: ForwardRequestPorts,
  access: TargetAccess,
  availability: Available,
  entries: SourcedEntries,
  required: TargetResidency,
): Reply<Target> {
  const placed = await targetResidency(ports.view(), access, availability, required, entries)
  if ('failure' in placed) return placed
  const entry = sourcedEntryFor(entries, access, availability)
  if (entry === undefined)
    return unavailable('The source no longer lists the target as the catalog answered it.')
  return succeed({
    availability,
    capability: entry.capability,
    settings: SOURCE_ENTRY_SETTINGS,
    match: 'same-gate',
  })
}

async function inspectTarget(
  ports: ForwardRequestPorts,
  access: TargetAccess,
  intent: ToolForwardIntent,
  release: Trusted,
  origin: TargetOrigin,
  required: TargetResidency,
): Reply<Target> {
  const catalog = ports.catalog()
  if (catalog === undefined) return unavailable('The target catalog is unavailable.')
  const inspected = await catalog.inspect({
    principal: access.principal,
    tenant: access.tenant,
    name: intent.name,
    command: intent.command,
    consumer: releaseToolConsumer(release),
  })
  if ('failure' in inspected) return inspected
  const availability = inspected.ok
  if (availability.kind !== 'available')
    return fail({ kind: 'denied', action: 'target-unavailable' })
  if (origin.kind === 'release')
    return releaseTarget(ports, access, availability, origin.entry, required)
  if (origin.kind === 'held') return heldTarget(ports, access, availability, origin.held, required)
  return sourceTarget(ports, access, availability, origin.entries, required)
}

function functionCall(intent: ToolForwardIntent) {
  if (intent.command !== null) return invalid('command', 'function-command-must-be-null')
  return succeed(writeJsonText(intent.arguments))
}

function commandCall(
  definition: Exclude<TargetDefinition, { kind: 'function' }>,
  intent: ToolForwardIntent,
  said: string | null,
) {
  if (intent.command === null || !definition.commands.some(item => item.name === intent.command))
    return invalid('command', 'unknown-target-command')
  if (intent.arguments.kind !== 'object')
    return invalid('arguments', 'command-parameters-must-be-object')
  const astray = intent.arguments.entries.find(({ key }) => key === 'command' || key === 'intent')
  if (definition.encoding === 'flat' && astray !== undefined)
    return invalid(
      'arguments',
      astray.key === 'command'
        ? 'command does not go in them: give it beside name in params'
        : 'intent does not go in them: give it beside command, outside params',
    )
  return succeed(
    writeJsonText(
      encodeCommandCall(definition.encoding, {
        command: intent.command,
        intent: needsIntent(definition, intent.command) ? said : null,
        params: intent.arguments,
      }),
    ),
  )
}

function effectiveCall(
  definition: TargetDefinition,
  intent: ToolForwardIntent,
  said: string | null,
) {
  if (definition.kind === 'function') return functionCall(intent)
  return commandCall(definition, intent, said)
}

/** The target a `Tools` execute call names, resolved for this tenant; the same answer forwarding uses. */
export async function resolveForwardTarget(
  ports: ForwardRequestPorts,
  access: Pick<ToolForwardParent<unknown>, 'principal' | 'tenant'>,
  intent: ToolForwardIntent,
  required: TargetResidency = 'nonresident',
  said: string | null = null,
) {
  const release = ports.release()
  if (release.kind !== 'trusted') return unavailable('The release snapshot is unavailable.')
  const origin = await targetOrigin(ports, release, access, intent)
  if ('failure' in origin) return origin
  const target = await inspectTarget(ports, access, intent, release, origin.ok, required)
  if ('failure' in target) return target
  const effective = effectiveCall(target.ok.availability.definition, intent, said)
  if ('failure' in effective) return effective
  return succeed({ ...target.ok, effective: effective.ok })
}

export function createForwardTargetRequests(ports: ForwardRequestPorts & CallTermReads) {
  return async (
    parent: Pick<ToolForwardParent<unknown>, 'principal' | 'tenant' | 'request'>,
    intent: ToolForwardIntent,
  ): Reply<ToolInvokeRequest> => {
    const release = ports.release()
    if (release.kind !== 'trusted' || !isReleaseToolsRequest(release, parent.request))
      return unavailable('The exact parent Tools adoption is unavailable.')
    const { request } = parent
    const said = statedIntentOf({ ...request, definition: request.availability.definition })
    const resolved = await resolveForwardTarget(ports, parent, intent, 'nonresident', said)
    if ('failure' in resolved) return resolved
    const { settings, availability, effective, match } = resolved.ok
    const definition = availability.definition
    const hasLine = definition.kind === 'commands' && needsIntent(definition, intent.command)
    if (hasLine && said === null)
      return invalid(
        'intent',
        `${definition.name} ${String(intent.command)} needs it: one line saying why you make this call, beside command and outside params`,
      )
    const place = await ports.places(parent.tenant, definition.name)
    if ('failure' in place) return place
    const call = { definition, command: intent.command, effectiveArguments: effective }
    const standing = standingAt(call, place.ok)
    if (standing === 'nowhere') return unavailable(whyNowhere(place.ok))
    const target = { definition: definition.adoption, gate: standing.gate }
    if (match !== undefined && ports.admitted?.(parent.request.consumer, target, match) !== true)
      return invalid('name', 'target-changed-after-admission')
    const label = callLabel(definition, {
      command: intent.command,
      intent: hasLine ? said : null,
      params: intent.arguments.kind === 'object' ? intent.arguments : EMPTY_PARAMS,
    })
    const { context, workspace, resources, scope, requesterScope, consumer } = parent.request
    const args = { original: effective, effective, complete: true } as const
    const { principal, tenant } = parent
    const called = { availability, command: intent.command, arguments: args }
    const settled = await callTermsOf(called, { principal, tenant }, ports)
    if ('failure' in settled) return unavailable(settled.failure)
    const { limits, course } = settled.ok
    const { limits: ceiling, label: carrier } = parent.request
    const { openedIn } = carrier
    const isProgram = PROGRAM_PARENTS.some(name => name === intent.name)
    // The target works in the directory its parent was pinned to when the parent was accepted.
    const { directory } = parent.request
    return succeed({
      ...(directory === undefined ? {} : { directory }),
      availability: toolAvailabilityReference(availability),
      command: intent.command,
      arguments: args,
      label: {
        ...label,
        ...(course === undefined ? {} : { note: course.note }),
        ...(openedIn === undefined ? {} : { openedIn }),
      },
      ...(course?.course === undefined ? {} : { course: course.course }),
      settings,
      ...(parent.request.releaseTarget === undefined
        ? {}
        : { releaseTarget: parent.request.releaseTarget }),
      batchDecision: null,
      context,
      workspace,
      resources,
      scope,
      requesterScope,
      limits: {
        ...ceiling,
        foregroundMs: ceiling.foregroundMs ?? limits.foregroundMs,
        backgroundAfterMs:
          ceiling.backgroundAfterMs ?? (isProgram ? null : limits.backgroundAfterMs),
      },
      mode: askedModeOf(definition, effective),
      consumer,
    })
  }
}

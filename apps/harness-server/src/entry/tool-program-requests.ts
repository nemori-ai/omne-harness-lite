import { fail, succeed } from '@omne-harness/operation-result'
import {
  callLabel,
  type Access,
  type ProgramFunction,
  type ReleaseTargetReading,
  type Reply,
  type ToolForwardIntent,
  type ToolInvokeRequest,
  type ToolReleaseDetails,
} from '@omne-harness/tool-contract'
import {
  needsIntent,
  programFunctions,
  toolAvailabilityReference,
  type ProgramParent,
} from '@omne-harness/tool-contract/provider'
import {
  isReleaseToolRequest,
  releaseToolConsumer,
  resolveForwardTarget,
  type ForwardRequestPorts,
} from './tool-forward-requests.ts'
import type { SourcedEntries } from './tool-entry-sources.ts'
import { hostLanding, landsOnTarget } from './tool-action-resolution.ts'
import { toolLimitsOf, type ToolSettingReads } from './tool-limits.ts'
import type { CallCourses } from '../rows/model-tools/course.ts'
import type { DomainAnswers } from '../rows/tool-companions.ts'

export type ProgramRequestPorts = ForwardRequestPorts &
  ToolSettingReads &
  Readonly<{
    details: () => ToolReleaseDetails<unknown> | undefined
    answeredByDomain?: DomainAnswers
    /** What the tool of a release call settles of the way it will go; undefined when it settles nothing. */
    courseOf?: CallCourses
  }>

const EMPTY_PARAMS = { kind: 'object', entries: [] } as const
const NOWHERE = { kind: 'none' } as const
const unavailable = (diagnostic: string) =>
  fail({ kind: 'unavailable' as const, dependency: 'program-target', diagnostic })

/** TL-51: a program writes no intent, so the host says what made the call where a command needs one. */
const PROGRAM_INTENT = 'called by a program that Code runs'

type Parent = Pick<ProgramParent<unknown>, 'principal' | 'tenant' | 'request'>

/** The tools whose calls make calls of other tools: Code runs a program, DRB does an operation of a member. */
export const PROGRAM_PARENTS = ['Code', 'DRB'] as const
const isCode = (ports: ProgramRequestPorts, parent: Parent): boolean =>
  PROGRAM_PARENTS.some(name => isReleaseToolRequest(ports.release(), parent.request, name))

const LANDING_READS_WHILE_IT_STARTS = 5
type Asked = Parameters<ToolReleaseDetails<unknown>['describe']>[0]
/** Read before the person is asked: an answer about another target than this one is not for this call. */
async function landingOf(ports: ProgramRequestPorts, asked: Asked): Promise<ReleaseTargetReading> {
  const { definition } = asked.availability
  const place = await ports.places(asked.tenant, definition.name)
  if ('failure' in place)
    return { kind: 'unavailable', reason: 'Where the tool may run could not be read.' }
  const host = hostLanding(asked, place.ok)
  if (host !== null) return host
  if (landsOnTarget(definition, asked.command).target !== true) return NOWHERE
  const read = ports.details()?.target
  if (read === undefined)
    return { kind: 'unavailable', reason: 'The release target reader is unavailable.' }
  for (let again = LANDING_READS_WHILE_IT_STARTS - 1; ; again -= 1) {
    const reading = await read(asked)
    if (reading.kind !== 'unavailable' || reading.reason !== 'timeout' || again === 0)
      return reading
  }
}

/** The trusted source of a program call's request: a listed target, the parent's pins, the target's own limits. */
export function createProgramTargetRequests(ports: ProgramRequestPorts) {
  return async (parent: Parent, intent: ToolForwardIntent): Reply<ToolInvokeRequest> => {
    if (!isCode(ports, parent)) return unavailable('The exact parent Code adoption is unavailable.')
    const resolved = await resolveForwardTarget(ports, parent, intent, 'listed', PROGRAM_INTENT)
    if ('failure' in resolved) return resolved
    const { settings, availability, effective } = resolved.ok
    const args = { original: effective, effective, complete: true } as const
    const { command } = intent
    const settled = await toolLimitsOf(
      { availability, command, arguments: args },
      parent.tenant,
      ports,
    )
    if ('failure' in settled) return unavailable(settled.failure)
    const asked = {
      definition: availability.definition,
      effectiveArguments: effective,
      settings: settled.ok.settings,
    }
    const { principal, tenant } = parent
    const own = availability.layer.kind !== 'tenant'
    const course = own ? (await ports.courseOf?.(asked, { principal, tenant }))?.course : undefined
    const said =
      availability.definition.kind === 'commands' && needsIntent(availability.definition, command)
    const label = callLabel(availability.definition, {
      command,
      intent: said ? PROGRAM_INTENT : null,
      params: intent.arguments.kind === 'object' ? intent.arguments : EMPTY_PARAMS,
    })
    const params = intent.arguments.kind === 'object' ? intent.arguments : EMPTY_PARAMS
    const { name } = availability.definition
    const answer = await ports.answeredByDomain?.({ tenant, tool: name, command, params })
    if (answer != null)
      return fail({ kind: 'unavailable' as const, dependency: name, diagnostic: answer })
    const { context, workspace, resources, scope, requesterScope, consumer, directory } =
      parent.request
    const lands = await landingOf(ports, {
      principal,
      tenant,
      availability,
      command,
      effectiveArguments: effective,
    })
    if (lands.kind === 'unavailable') return unavailable(lands.reason)
    return succeed({
      ...(lands.kind === 'target' ? { releaseTarget: lands.key } : {}),
      ...(course === undefined ? {} : { course }),
      ...(directory === undefined ? {} : { directory }),
      availability: toolAvailabilityReference(availability),
      command,
      arguments: args,
      label,
      settings,
      batchDecision: null,
      context,
      workspace,
      resources,
      scope,
      requesterScope,
      limits: {
        concurrency: null,
        scopeBudget: null,
        ...settled.ok.limits,
        backgroundAfterMs: null,
      },
      mode: 'foreground',
      consumer,
    })
  }
}

function knownAmong(
  names: readonly string[],
  entries: readonly Readonly<{ key: Readonly<{ asset: Readonly<{ name: string }> }> }>[],
  sourced: Pick<SourcedEntries, 'owns'> | undefined,
  access: Access<unknown>,
): readonly string[] {
  const kept = new Set(entries.map(entry => entry.key.asset.name))
  return [...new Set(names)].filter(name => kept.has(name) || sourced?.owns(access, name) === true)
}

/** TL-75: the functions of the tools a program names. Names that are no tool cost nothing; no catalogue is read. */
export function createProgramFunctions(ports: ProgramRequestPorts) {
  return async (parent: Parent, names: readonly string[]): Reply<readonly ProgramFunction[]> => {
    const release = ports.release()
    const catalog = ports.catalog()
    const view = ports.view()
    if (release.kind !== 'trusted' || catalog === undefined || view === undefined)
      return unavailable('The release snapshot, the catalog or the view is unavailable.')
    if (!isCode(ports, parent)) return unavailable('The exact parent Code adoption is unavailable.')
    if (names.length === 0) return succeed([])
    const access: Access<unknown> = { principal: parent.principal, tenant: parent.tenant }
    const listed = await view.read(access)
    if ('failure' in listed) return listed
    const tools = knownAmong(names, listed.ok.entries, ports.sourced?.(), access)
    if (tools.length === 0) return succeed([])
    const consumer = releaseToolConsumer(release)
    const inspected = await catalog.inspectEach({ ...access, names: tools, consumer })
    if ('failure' in inspected) return inspected
    return succeed(
      inspected.ok.flatMap(one =>
        'ok' in one && one.ok.kind === 'available' ? programFunctions(one.ok.definition) : [],
      ),
    )
  }
}

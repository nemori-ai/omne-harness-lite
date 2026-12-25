import type { Context } from '@deepseek-ai/cordis'
import type { ToolCallAnswer } from '@omne-harness/agent'
import type { Failure } from '@omne-harness/agent-contract'
import type { AgentHostLocalPluginInput } from '@omne-harness/agent-host-local/cordis'
import { executionScopeBindingKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import type { PrincipalVerifier } from '@omne-harness/identity'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import {
  tenantEquals,
  workspaceCodec,
  type Access,
  type TenantId,
} from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  decodeScopeRef,
  type ScopeBindingSource,
  type ScopeRef,
} from '@omne-harness/runtime-context-contract'
import type {
  SessionAccess,
  SessionFailure,
  SessionId,
  WorkSnapshot,
  WorkReadAccess,
} from '@omne-harness/session-contract'
import type { WorkingDirectory } from '@omne-harness/session-adapters'
import { workingDirectoryCallBinding } from '@omne-harness/session-adapters/cordis'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import { canonicalDigest } from '@omne-harness/tool'
import {
  COMMAND_CALL_MAX_BYTES,
  callLabel,
  decodeCommandCallText,
  describeCommandCallRejection,
  isReadOnlyCall,
  selectCommandText,
  type ToolAvailability,
  type ToolCallLabel,
  type ToolCallDirectory,
  type ToolCatalog,
  type ToolConsumerProfile,
  type ToolInvokeRequest,
  type ToolDefinition,
} from '@omne-harness/tool-contract'
import {
  commandAddedModalities,
  toolAvailabilityReference,
} from '@omne-harness/tool-contract/provider'
import { toolCatalogKey } from '@omne-harness/tool-cordis-contract/cordis'
import { forwardIntentOfCall } from '@omne-harness/tool-host-local'
import { openedIn } from './opened-in.ts'
import { sourcedEntriesOf, type SourcedEntries } from './tool-entry-sources.ts'
import { rootsInDrb } from '../rows/drb-session/call-roots.ts'
import { currentHeldTool, type CurrentHeldTool } from '../rows/tool-host/held-current.ts'
import { HELD_TOOL_SETTINGS, ownLayer } from '../rows/tool-host/held-tools.ts'
import { toolRuntimeHolder } from '../rows/tool-runtime/holder.ts'
import { RELEASE_REQUEST_CONTEXT, runToolScope } from '../rows/tool-runtime/scope.ts'
import { verifySessionWork } from '../rows/tool-runtime/session-work.ts'
import { publishedViewPortsOf, readHeldNeed } from '../rows/session-ad03/published-view.ts'
import { judgeCallConditions, type SessionInteractionRead } from './command-conditions.ts'
import { sessionInteractionOf } from './session-interaction.ts'
import { modelsCoursesOf, type CallCourses } from '../rows/model-tools/course.ts'
import { toolSettingReadsOf } from '../rows/tool-host/setting-reads.ts'
import { domainAnswersOf } from '../rows/tool-companions.ts'
import { workReadsOf } from '../rows/session-provider/work-port.ts'
import { handedOn, keepsForTheWork } from '../rows/session-provider/work-voice.ts'
import { toolLimitsOf, type ToolSettingReads } from './tool-limits.ts'
import { releaseOf, type ToolRelease } from './tool-release.ts'

export type ReleaseToolRequests = NonNullable<AgentHostLocalPluginInput['toolRequests']>
type DescribeInput = Parameters<ReleaseToolRequests['describe']>[0]
type PrepareInput = Parameters<ReleaseToolRequests['prepare']>[0]

export const TOOL_REQUESTS_OWNER = 'agentToolRequests'

export type ToolRequestPorts = ToolSettingReads &
  Readonly<{
    verifier(): PrincipalVerifier | undefined
    catalog(): ToolCatalog<unknown> | undefined
    readWork(
      access: WorkReadAccess<unknown>,
    ): Promise<Outcome<WorkSnapshot, SessionFailure>> | undefined
    scopeBinding(): ScopeBindingSource | undefined
    release(): ToolRelease
    /** What the tool of a release call settles of the way it will go; undefined when it settles nothing. */
    courseOf?: CallCourses
    interaction: SessionInteractionRead
    workingDirectory(
      access: SessionAccess<unknown>,
    ): Promise<Outcome<WorkingDirectory | null, string>>
    held?(access: Access<unknown>, name: string): Promise<CurrentHeldTool>
    sourced?(): SourcedEntries
    handedOn?(
      at: Readonly<{ tenant: TenantId; session: SessionId }>,
      tool: string,
    ): Promise<string | null | undefined>
    answeredByDomain?(
      call: Readonly<{ tenant: TenantId; tool: string; command: string | null; params: JsonValue }>,
    ): Promise<string | null>
  }>

const unavailable = (diagnostic: string) =>
  fail<Failure>({ kind: 'unavailable', owner: TOOL_REQUESTS_OWNER, diagnostic })
const denied = (action: string) => fail<Failure>({ kind: 'denied', action })

type Trusted = Extract<ToolRelease, { kind: 'trusted' }>

type JsonObject = Extract<JsonValue, { kind: 'object' }>
const EMPTY_PARAMS: JsonObject = { kind: 'object', entries: [] }
const ARGUMENT_LIMITS = {
  maxBytes: COMMAND_CALL_MAX_BYTES,
  maxDepth: 64,
  maxItems: 65536,
  maxMembers: 8192,
  maxStringLength: COMMAND_CALL_MAX_BYTES,
  maxNumberLength: 64,
}

function objectOf(text: string): JsonObject | null {
  const read = readJsonText(text, ARGUMENT_LIMITS)
  return read.kind === 'ok' && read.value.kind === 'object' ? read.value : null
}

// A call naming no known command, or lacking a needed intent, is answered here and never runs;
// other malformed calls are judged when they run, labelled with the intent decoding checked.
export function callOf(
  definition: ToolAvailability['definition'],
  effectiveArguments: string,
): Readonly<{ command: string | null; label: ToolCallLabel }> | Readonly<{ answer: string }> {
  if (definition.kind === 'function') {
    const params = objectOf(effectiveArguments)
    if (params === null)
      return {
        answer: `${definition.name}: the arguments are not one JSON object. Give one JSON object that follows the parameters of the tool.`,
      }
    return { command: null, label: callLabel(definition, { command: null, intent: null, params }) }
  }
  const selected = selectCommandText(
    definition.commands.map(command => command.name),
    effectiveArguments,
  )
  if ('failure' in selected)
    return { answer: describeCommandCallRejection(definition, selected.failure) }
  const command = selected.ok
  const call = decodeCommandCallText(definition, effectiveArguments)
  if ('ok' in call) return { command, label: callLabel(definition, call.ok) }
  const rejection = call.failure
  if (rejection.kind === 'intent-missing' || rejection.kind === 'intent-invalid')
    return { answer: describeCommandCallRejection(definition, rejection) }
  const given = objectOf(effectiveArguments)?.entries.find(entry => entry.key === 'intent')?.value
  const intent = given?.kind === 'string' ? given.value : null
  return { command, label: callLabel(definition, { command, intent, params: EMPTY_PARAMS }) }
}

// The wait mode: run_in_background, or a command that starts in the background; admission judges.
export function modeOf(
  definition: ToolAvailability['definition'],
  effectiveArguments: string,
): ToolInvokeRequest['mode'] {
  if (definition.kind === 'function') return 'foreground'
  const selected = selectCommandText(
    definition.commands.map(command => command.name),
    effectiveArguments,
  )
  const declared =
    'ok' in selected ? definition.commands.find(command => command.name === selected.ok) : undefined
  if (definition.backgroundAllowed && declared?.background?.start === 'launch') return 'background'
  const call = decodeCommandCallText(definition, effectiveArguments)
  if ('failure' in call) return 'foreground'
  const flag = call.ok.params.entries.find(entry => entry.key === 'run_in_background')?.value
  return flag?.kind === 'boolean' && flag.value ? 'background' : 'foreground'
}

async function sessionOf(
  ports: ToolRequestPorts,
  principal: unknown,
  tenant: TenantId,
): Promise<Outcome<SessionId, Failure>> {
  const verdict = await verifySessionWork(ports.verifier(), principal, tenant)
  switch (verdict.kind) {
    case 'unavailable':
      return unavailable(verdict.diagnostic)
    case 'denied':
      return denied('tool-request')
    default:
      return succeed(verdict.session as SessionId)
  }
}

export function consumerOf(release: Trusted): ToolConsumerProfile {
  const { capabilities, conversion, attachmentAccess } = release.manifest.consumer
  return { capabilities, conversion, attachmentAccess }
}

function callable(
  released: boolean,
  held: Awaited<ReturnType<NonNullable<ToolRequestPorts['held']>>> | undefined,
  sourced: boolean,
  availability: Extract<ToolAvailability, { kind: 'available' }>,
  tenant: DescribeInput['tenant'],
): boolean {
  if (released) return availability.layer.kind === 'official'
  if (!ownLayer(availability.layer, tenant)) return false
  return held?.kind === 'held'
    ? canonicalDigest(availability.definition.adoption) ===
        canonicalDigest(held.authority.asset.adoption)
    : sourced
}

function noSuchTool(name: string, release: Trusted): string {
  const [head = ''] = name.split(/[^A-Za-z0-9]/u)
  const near = release.manifest.entries.find(
    entry => entry.asset.name.toLowerCase() === head.toLowerCase(),
  )?.asset.name
  const meant =
    near === undefined
      ? ''
      : ` If you meant the tool ${near}, call ${near} and name the command in its arguments.`
  return `There is no tool named "${name}". Nothing ran.${meant} Tools search finds the tools there are.`
}

async function availabilityOf(
  ports: ToolRequestPorts,
  release: Trusted,
  input: DescribeInput,
  session: SessionId,
): Promise<
  Outcome<
    | (Extract<ToolAvailability, { kind: 'available' }> &
        Pinned & {
          command: string | null
          label: ToolCallLabel
        })
    | ToolCallAnswer,
    Failure
  >
> {
  const catalog = ports.catalog()
  if (catalog === undefined) return unavailable('tool catalog absent')
  const name = input.original.name
  const access = { principal: input.principal, tenant: input.tenant, session }
  const released = release.manifest.entries.some(entry => entry.asset.name === name)
  const held = released ? undefined : await ports.held?.(access, name)
  if (held?.kind === 'unavailable') return unavailable(held.diagnostic)
  let answer: Awaited<ReturnType<ToolCatalog<unknown>['inspect']>>
  try {
    answer = await catalog.inspect({
      principal: input.principal,
      tenant: input.tenant,
      name,
      command: null,
      consumer: consumerOf(release),
    })
  } catch {
    return unavailable('tool catalog threw')
  }
  if ('failure' in answer) {
    const { failure } = answer
    if (failure.kind === 'invalid' && failure.field === 'name')
      return succeed({ kind: 'answered', text: noSuchTool(name, release) })
    return failure.kind === 'denied'
      ? denied('tool-request')
      : unavailable(`tool catalog answered ${failure.kind}`)
  }
  const availability = answer.ok
  if (availability.kind === 'known-unavailable')
    return succeed({
      kind: 'answered',
      text: `${name} is not available now (${availability.reason}). Continue without it.`,
    })
  const sourced = ports.sourced?.().owns(access, name) === true
  if (!callable(released, held, sourced, availability, input.tenant))
    return unavailable(`${name} is not available`)
  const selected = callOf(availability.definition, input.effectiveArguments)
  if ('answer' in selected) return succeed({ kind: 'answered', text: selected.answer })
  const asked = { catalog, release, input, definition: availability.definition }
  const closed = await answeredInstead(ports, asked, session, selected.command)
  if ('failure' in closed) return closed
  return closed.ok === null
    ? placedCall(ports, access, { ...availability, ...selected })
    : succeed(closed.ok)
}

const WHY_UNAVAILABLE: Readonly<Record<string, string>> = Object.freeze({
  'products-unstorable': ' This deployment has nowhere to store what the command produces.',
  'output-incompatible': ' The model of this session does not take what the command returns.',
})

type CommandQuestion = Readonly<{
  catalog: ToolCatalog<unknown>
  release: Trusted
  input: DescribeInput
  definition: ToolAvailability['definition']
}>

async function answeredInstead(
  ports: ToolRequestPorts,
  asked: CommandQuestion,
  session: SessionId,
  command: string | null,
): Promise<Outcome<ToolCallAnswer | null, Failure>> {
  const products = await unavailableByProducts(asked, command)
  if ('failure' in products || products.ok !== null) return products
  const { definition } = asked
  const closed = await closedBySession(ports, asked.input, session, { definition, command })
  if ('failure' in closed || closed.ok !== null) return closed
  const moved = await answeredElsewhere(ports, asked, session, command)
  if ('failure' in moved || moved.ok !== null) return moved
  return answeredByDomain(ports, asked, command)
}

async function answeredElsewhere(
  ports: ToolRequestPorts,
  asked: CommandQuestion,
  session: SessionId,
  command: string | null,
): Promise<Outcome<ToolCallAnswer | null, Failure>> {
  const target = await targetOf(ports, asked.release, asked.input, {
    definition: asked.definition,
    command,
  })
  if (target === null || !keepsForTheWork(target.definition.name) || readsOnly(target))
    return succeed(null)
  const { tenant } = asked.input
  const text = await ports.handedOn?.({ tenant, session }, target.definition.name)
  if (text === undefined && ports.handedOn !== undefined)
    return unavailable('who goes on with the work of this session cannot be read')
  return succeed(text == null ? null : { kind: 'answered', text })
}

function actionOf(
  { definition, input }: Pick<CommandQuestion, 'definition' | 'input'>,
  command: string | null,
) {
  const effective = input.effectiveArguments
  if (definition.name === 'Tools' && command === 'execute') {
    const call = { original: effective, effective, complete: true }
    const intent = forwardIntentOfCall({ definition, command, arguments: call })
    return intent && { tool: intent.name, command: intent.command, params: intent.arguments }
  }
  const call = definition.kind === 'function' ? null : decodeCommandCallText(definition, effective)
  if (call !== null && 'failure' in call) return null
  const params = call === null ? objectOf(effective) : call.ok.params
  return params && { tool: definition.name, command, params }
}

async function answeredByDomain(
  ports: ToolRequestPorts,
  asked: CommandQuestion,
  command: string | null,
): Promise<Outcome<ToolCallAnswer | null, Failure>> {
  const action = actionOf(asked, command)
  const released = asked.release.manifest.entries.some(entry => entry.asset.name === action?.tool)
  if (action === null || !released) return succeed(null)
  const text = await ports.answeredByDomain?.({ tenant: asked.input.tenant, ...action })
  return succeed(text == null ? null : { kind: 'answered', text })
}

async function unavailableByProducts(
  { catalog, release, input, definition }: CommandQuestion,
  command: string | null,
): Promise<Outcome<ToolCallAnswer | null, Failure>> {
  if (commandAddedModalities(definition, command).length === 0) return succeed(null)
  const name = definition.name
  let answer: Awaited<ReturnType<ToolCatalog<unknown>['inspect']>>
  try {
    answer = await catalog.inspect({
      principal: input.principal,
      tenant: input.tenant,
      name,
      command,
      consumer: consumerOf(release),
    })
  } catch {
    return unavailable('tool catalog threw')
  }
  if ('failure' in answer)
    return answer.failure.kind === 'denied'
      ? denied('tool-request')
      : unavailable(`tool catalog answered ${answer.failure.kind} for ${command}`)
  if (answer.ok.kind === 'available') return succeed(null)
  const { reason } = answer.ok
  return succeed({
    kind: 'answered',
    text: `${name}: the command "${command}" is not available now (${reason}).${WHY_UNAVAILABLE[reason] ?? ''} Continue without it.`,
  })
}

async function placedCall<C extends Pick<ToolAvailability, 'definition'>>(
  ports: ToolRequestPorts,
  access: SessionAccess<unknown>,
  call: C,
): Promise<Outcome<(C & Pinned) | ToolCallAnswer, Failure>> {
  const placed = await directoryOf(ports, access, call.definition)
  if ('failure' in placed) return placed
  return succeed(
    placed.ok.kind === 'answered' ? placed.ok : { ...call, ...pinned(placed.ok.directory) },
  )
}

async function closedBySession(
  ports: ToolRequestPorts,
  input: DescribeInput,
  session: SessionId,
  call: Readonly<{ definition: ToolDefinition; command: string | null }>,
): Promise<Outcome<ToolCallAnswer | null, Failure>> {
  const access = { principal: input.principal, tenant: input.tenant, session }
  const verdict = await judgeCallConditions(ports, access, call.definition, call.command)
  switch (verdict.kind) {
    case 'unreadable':
      return unavailable(verdict.diagnostic)
    case 'closed':
      return succeed({ kind: 'answered', text: verdict.answer })
    default:
      return succeed(null)
  }
}

async function sessionScope(
  ports: Pick<ToolRequestPorts, 'readWork'>,
  tenant: TenantId,
  principal: unknown,
  session: SessionId,
): Promise<Outcome<ScopeRef, Failure>> {
  let read: Outcome<WorkSnapshot, SessionFailure> | undefined
  try {
    read = await ports.readWork({ principal, tenant, session })
  } catch {
    return unavailable('session read threw')
  }
  if (read === undefined) return unavailable('session absent')
  if ('failure' in read)
    return read.failure.kind === 'denied'
      ? denied('tool-request')
      : unavailable(`session read answered ${read.failure.kind}`)
  const binding = read.ok.contextScopes?.at(-1)
  if (binding === undefined) return unavailable('the session has no context scope')
  if (binding.ended !== null) return unavailable('the context scope of the session has ended')
  const scope = decodeScopeRef({ ref: binding.scope })
  return 'failure' in scope ? unavailable('the context scope is not a scope ref') : scope
}

async function tenantScope(
  ports: Pick<ToolRequestPorts, 'scopeBinding'>,
  tenant: TenantId,
  scope: ScopeRef,
): Promise<Outcome<ScopeRef, Failure>> {
  const bindings = ports.scopeBinding()
  if (bindings === undefined) return unavailable('execution scope binding absent')
  let bound: Awaited<ReturnType<ScopeBindingSource['lookup']>>
  try {
    bound = await bindings.lookup(scope)
  } catch {
    return unavailable('execution scope binding threw')
  }
  switch (bound.kind) {
    case 'bound':
      return tenantEquals(bound.tenant, tenant) ? succeed(scope) : denied('tool-request-scope')
    case 'unbound':
      return denied('tool-request-scope')
    default:
      return unavailable(`execution scope binding answered ${bound.kind}`)
  }
}

export async function currentScope(
  ports: Pick<ToolRequestPorts, 'readWork' | 'scopeBinding'>,
  tenant: TenantId,
  principal: unknown,
  session: SessionId,
): Promise<Outcome<ScopeRef, Failure>> {
  const scope = await sessionScope(ports, tenant, principal, session)
  return 'failure' in scope ? scope : tenantScope(ports, tenant, scope.ok)
}

// A call that waits here would wait for ever: a session without the block never gets a value.
export const NO_WORKING_DIRECTORY =
  'unavailable: this session has no working directory to use, so file and command tools cannot run in it. Nothing ran. Tell the user: a session created now has one.'
export const unusableDirectory = (reason: string, selected = 'workspace'): string =>
  `unavailable: the ${selected} selected for this session cannot be used now (reason: ${reason}). Nothing ran, and no other directory was used in its place. Tell the user. The call works again when the ${selected} can be used or when the session selects another one.`

type Pinned = Readonly<{ directory?: ToolCallDirectory }>
const pinned = (directory: ToolCallDirectory | undefined): Pinned =>
  directory === undefined ? {} : { directory }
type Placed = Readonly<{ kind: 'pinned' }> & Pinned
const pinnedTo = (directory: ToolCallDirectory): Placed => ({ kind: 'pinned', directory })

export function directoryInDrb({
  places,
  directory,
  files,
  selections,
}: Pick<
  Extract<WorkingDirectory, { state: 'drb' }>,
  'places' | 'directory' | 'files' | 'selections'
>): ToolCallDirectory {
  const roots = rootsInDrb(places)
  const generation = selections === undefined ? {} : { generation: selections }
  if (directory !== undefined) return { path: directory, roots, ...generation, files }
  const main = places.find(place => place.main)
  const why = main !== undefined && 'reason' in main ? main.reason : 'it gives no directory'
  const which = main === undefined ? '' : ` ${main.name}`
  return {
    path: null,
    why: `the main workspace${which} cannot be used now (${why}), and no other one takes its place`,
    roots,
    ...generation,
    files,
  }
}

export function pinnedDirectory(
  value: WorkingDirectory | null,
): Outcome<Placed | ToolCallAnswer, Failure> {
  if (value === null) return succeed({ kind: 'answered', text: NO_WORKING_DIRECTORY })
  if (value.state === 'unusable') {
    const selected = 'drb' in value ? 'DRB' : 'workspace'
    return succeed({ kind: 'answered', text: unusableDirectory(value.reason, selected) })
  }
  if (value.state === 'drb') return succeed(pinnedTo(directoryInDrb(value)))
  if (value.state === 'default')
    return succeed(pinnedTo({ path: value.directory, roots: [], files: value.files }))
  const id = workspaceCodec.parse(value.workspace)
  if (!id.ok) return unavailable('the working directory names a workspace that is not one')
  const { directory, instance } = value
  return succeed(
    pinnedTo({
      path: directory,
      roots: [{ path: directory, workspace: { id: id.value, instance, root: directory } }],
      ...(value.selections === undefined ? {} : { generation: value.selections }),
      files: value.files,
    }),
  )
}

const CARRIES_DIRECTORY: ReadonlySet<string> = new Set([
  'Tools',
  'SwitchWorkspace',
  'OmneExtensions',
  'Code',
  'DRB',
])

async function directoryOf(
  ports: ToolRequestPorts,
  access: SessionAccess<unknown>,
  definition: ToolAvailability['definition'],
): Promise<Outcome<Placed | ToolCallAnswer, Failure>> {
  const carries = CARRIES_DIRECTORY.has(definition.name)
  const needed = definition.declarations.environment !== null && !carries
  if (!needed && !carries) return succeed({ kind: 'pinned' })
  const read = await ports.workingDirectory(access)
  const placed: Outcome<Placed | ToolCallAnswer, Failure> =
    'failure' in read
      ? unavailable(`the working directory of the session is not readable: ${read.failure}`)
      : pinnedDirectory(read.ok)
  // Such a tool needs no directory itself: without one it carries none.
  const usable = 'ok' in placed && placed.ok.kind === 'pinned'
  return needed || usable ? placed : succeed({ kind: 'pinned' })
}

type Call = Readonly<{ definition: ToolDefinition; command: string | null }>

const readsOnly = ({ definition, command }: Call): boolean => isReadOnlyCall(definition, command)

async function targetOf(
  ports: Pick<ToolRequestPorts, 'catalog'>,
  release: Trusted,
  input: DescribeInput,
  call: Call,
): Promise<Call | null> {
  const { definition, command } = call
  if (definition.name !== 'Tools' || command !== 'execute') return call
  const effective = input.effectiveArguments
  const intent = forwardIntentOfCall({
    definition,
    command,
    arguments: { original: effective, effective, complete: true },
  })
  const catalog = ports.catalog()
  if (intent === null || catalog === undefined) return null
  const target = await catalog
    .inspect({
      principal: input.principal,
      tenant: input.tenant,
      name: intent.name,
      command: null,
      consumer: consumerOf(release),
    })
    .catch(() => undefined)
  if (target === undefined || 'failure' in target || target.ok.kind !== 'available') return null
  return { definition: target.ok.definition, command: intent.command }
}

async function openedInOf(
  ports: Pick<ToolRequestPorts, 'catalog'>,
  release: Trusted,
  input: DescribeInput,
  call: Call,
  directory: ToolCallDirectory | undefined,
): Promise<ToolCallLabel['openedIn']> {
  const action = directory === undefined ? null : actionOf({ ...call, input }, call.command)
  if (action?.params.kind !== 'object') return undefined
  const target = await targetOf(ports, release, input, call)
  return target === null ? undefined : openedIn(target.definition, action.params, directory)
}

export function createReleaseToolRequests(ports: ToolRequestPorts): ReleaseToolRequests {
  const trusted = (): Outcome<Trusted, Failure> => {
    const release = ports.release()
    return release.kind === 'trusted'
      ? succeed(release)
      : unavailable('release snapshot unavailable')
  }

  const describe: ReleaseToolRequests['describe'] = async input => {
    const release = trusted()
    if ('failure' in release) return release
    const session = await sessionOf(ports, input.principal, input.tenant)
    if ('failure' in session) return session
    const availability = await availabilityOf(ports, release.ok, input, session.ok)
    if ('failure' in availability) return availability
    if (availability.ok.kind === 'answered') return succeed(availability.ok)
    const { definition } = availability.ok
    const target = await targetOf(ports, release.ok, input, availability.ok)
    const concurrent = target !== null && readsOnly(target)
    return succeed({ kind: 'tool', definition, concurrent })
  }

  const prepare: ReleaseToolRequests['prepare'] = async (input: PrepareInput) => {
    const release = trusted()
    if ('failure' in release) return release
    const session = await sessionOf(ports, input.principal, input.tenant)
    if ('failure' in session) return session
    const found = await availabilityOf(ports, release.ok, input, session.ok)
    if ('failure' in found) return found
    if (found.ok.kind === 'answered') return unavailable('the call is answered, not run')
    const { command, label, directory, ...availability } = found.ok
    if (canonicalDigest(availability.definition.adoption) !== canonicalDigest(input.definition))
      return unavailable('the current definition differs from the described one')
    const entry = release.ok.manifest.entries.find(
      candidate => candidate.asset.name === availability.definition.name,
    )
    if (entry === undefined && availability.layer.kind !== 'tenant')
      return unavailable('release entry absent')
    const scope = await currentScope(ports, input.tenant, input.principal, session.ok)
    if ('failure' in scope) return scope
    let original: string
    try {
      original = writeJsonText(input.original.arguments)
    } catch {
      return fail({ kind: 'invalid', field: 'original.arguments', reason: 'not-json' })
    }
    const args = { original, effective: input.effectiveArguments, complete: true } as const
    const access = { principal: input.principal, tenant: input.tenant }
    const settled = await toolLimitsOf(
      { availability, command, arguments: args },
      input.tenant,
      ports,
    )
    if ('failure' in settled) return unavailable(settled.failure)
    const { limits, settings } = settled.ok
    const { definition } = availability
    const { effectiveArguments } = input
    const course =
      entry === undefined
        ? undefined
        : await ports.courseOf?.({ definition, effectiveArguments, settings }, access)
    const started = await openedInOf(ports, release.ok, input, { definition, command }, directory)
    const request: ToolInvokeRequest = {
      ...(input.releaseTarget === undefined ? {} : { releaseTarget: input.releaseTarget }),
      availability: toolAvailabilityReference(availability),
      command,
      arguments: args,
      label: {
        ...label,
        ...(course === undefined ? {} : { note: course.note }),
        ...(started === undefined ? {} : { openedIn: started }),
      },
      ...(course?.course === undefined ? {} : { course: course.course }),
      settings: entry?.settings ?? HELD_TOOL_SETTINGS,
      context: RELEASE_REQUEST_CONTEXT,
      workspace: null,
      ...pinned(directory),
      requesterScope: scope.ok,
      resources: [],
      scope: runToolScope(input.tenant, input.consumer),
      consumer: input.consumer,
      batchDecision: null,
      mode: input.mode ?? modeOf(availability.definition, input.effectiveArguments),
      limits: { concurrency: null, scopeBudget: null, ...limits },
    }
    return succeed(request)
  }

  return Object.freeze({ describe, prepare })
}

export function sessionWorkReaderOf(ctx: Context): ToolRequestPorts['readWork'] {
  const coordinator = ctx.intercept(sessionKey, { caller: 'coordinator' })
  return access => coordinator.get(sessionKey)?.work.readWork(access)
}

export function releaseToolRequestsOf(ctx: Context): ReleaseToolRequests {
  return createReleaseToolRequests({
    verifier: () => toolRuntimeHolder(ctx).verifier(),
    catalog: () => ctx.get(toolCatalogKey),
    readWork: sessionWorkReaderOf(ctx),
    scopeBinding: () => ctx.get(executionScopeBindingKey),
    release: () => releaseOf(ctx),
    ...toolSettingReadsOf(ctx),
    courseOf: modelsCoursesOf(ctx),
    interaction: sessionInteractionOf(ctx),
    workingDirectory: async access => {
      const ports = publishedViewPortsOf(ctx)
      if (ports === null) return fail('the Session or Runtime Context services are absent')
      return readHeldNeed(ports, access, workingDirectoryCallBinding)
    },
    handedOn: (at, tool) => handedOn(workReadsOf(ctx), at, tool),
    held: (access, name) => currentHeldTool(ctx, access, name),
    sourced: () => sourcedEntriesOf(ctx),
    answeredByDomain: domainAnswersOf(ctx),
  })
}

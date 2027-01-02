import type { PermissionDeclaration } from '../../entry/permission-declarations.ts'
import { capturedInquirySchema } from './permission-inquiry.ts'
import type {
  AgentActionQualification,
  AgentAdoptions,
  Failure,
} from '@omne-harness/agent-contract'
import { canonicalText } from '@omne-harness/authorization'
import type { Access } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type { Adoption } from '@omne-harness/tool-contract'
import { standingPrincipalRef, type ActingForTenantPrincipal } from '@omne-harness/identity'
import {
  PermissionBasisRequestSchema,
  type PermissionBasisRequest,
} from '@omne-harness/permissions'
import type { AuthorizationConsumer } from '@omne-harness/session-contract'
import type { PermissionQualification } from './permission-qualification.ts'
import {
  agentPermissionOperation,
  declaredPermission,
  readingPermissionOperation,
  toolPermissionRequestMatches,
  type ReadingExecution,
  type ToolPermissionContext,
} from '../authorization/current-tool-permission.ts'
import { agentActionConsumer } from '../authorization/authorization-facts.ts'
import {
  readBoundSessionPermission,
  type SessionPermissionCaptureReader,
} from './permission-session-current.ts'
import { readAgentPermissionConstraint, superiorConstraints } from './agent-permission-bound.ts'
import type { Superior } from '../agent-adoptions/lineage.ts'

/** The Agent definition an execution runs by, as the journal of the Agent holds it; without one, that the session has now. */
export type RunningDefinitions = Readonly<{
  of(
    input: Access<ActingForTenantPrincipal> & Readonly<{ execution: ReadingExecution }>,
  ): Promise<Outcome<Adoption, Failure>>
}>

type AgentPermissionQualificationInput = Readonly<{
  action: ToolPermissionContext
  permission: PermissionBasisRequest
  declarations: readonly PermissionDeclaration[]
  qualifier: AgentActionQualification<ActingForTenantPrincipal>
  running: RunningDefinitions
  adoptions: Pick<AgentAdoptions<ActingForTenantPrincipal>, 'resolve'>
  readSession: SessionPermissionCaptureReader
  /** The sessions above the one that acts; undefined when they cannot be read. */
  superiors(access: Access<ActingForTenantPrincipal>): Promise<readonly Superior[] | undefined>
}>

type AgentActionOrigin = Extract<ToolPermissionContext['origin'], { kind: 'agent-action' }>
type AgentActionPosition = Omit<AgentActionOrigin, 'kind' | 'carrier' | 'pass'>
type JudgedAgentAction = Readonly<{
  action: ToolPermissionContext & { origin: AgentActionOrigin }
  permission: PermissionBasisRequest
  released: NonNullable<ReturnType<typeof declaredPermission>>
  position: AgentActionPosition
}>

const unavailable = (): PermissionQualification => ({
  kind: 'unavailable',
  sourceRef: 'agent.action',
})

function capturedAction(source: ToolPermissionContext): ToolPermissionContext {
  return {
    ...source,
    inquiry: capturedInquirySchema.parse(source.inquiry),
    operation: { ...source.operation },
    definition: { ...source.definition },
    origin: structuredClone(source.origin),
  }
}

function matchesJudgedAction(judged: JudgedAgentAction): boolean {
  // The judging pass only shares reads; the Agent's journal knows the call, not the pass.
  const expectedOperation = agentPermissionOperation(judged.position)
  return (
    canonicalText(judged.action.operation) === canonicalText(expectedOperation) &&
    toolPermissionRequestMatches(judged.action, judged.permission, judged.released.interpretation)
  )
}

function givenCall(judged: JudgedAgentAction) {
  const { action, position } = judged
  const { carrier } = action.origin
  // The Agent's journal holds the call it made; a carried target is qualified through that call.
  return {
    tenant: action.tenant,
    ...position,
    definition: carrier?.definition ?? action.definition,
    effectiveArguments: carrier?.effectiveArguments ?? action.effectiveArguments,
  }
}

async function qualifyOriginalCall(
  input: AgentPermissionQualificationInput,
  judged: JudgedAgentAction,
): Promise<PermissionQualification> {
  const { action, position } = judged
  const given = givenCall(judged)
  const original = await input.qualifier.qualify({ ...given, principal: action.principal })
  if ('failure' in original)
    return original.failure.kind === 'denied' ? { kind: 'denied' } : unavailable()
  if (canonicalText(original.ok.request) !== canonicalText(given)) return unavailable()
  return qualifiedBy(input, judged, {
    agentDefinition: original.ok.agentDefinition,
    // Only an action a person answered can hold a once authorization; a pass asks for none.
    consumer: action.origin.pass === undefined ? agentActionConsumer(position) : null,
  })
}

type Judged = Pick<JudgedAgentAction, 'permission' | 'released'> &
  Readonly<{ action: ToolPermissionContext }>

async function qualifiedBy(
  input: AgentPermissionQualificationInput,
  { action, permission, released }: Judged,
  {
    agentDefinition,
    consumer,
  }: Readonly<{ agentDefinition: Adoption; consumer: AuthorizationConsumer | null }>,
): Promise<PermissionQualification> {
  const bound = await readBoundSessionPermission(
    input.readSession,
    permission,
    action.inquiry,
    consumer,
  )
  if (bound === undefined) return unavailable()
  const access = { principal: action.principal, tenant: action.tenant }
  const gate = { scope: permission.scope, definition: released.interpretation.definition }
  const { constraint, acting } = await readAgentPermissionConstraint({
    adoptions: input.adoptions,
    resolution: { ...access, adoption: agentDefinition },
    ...gate,
  })
  const above = superiorConstraints(await input.superiors(access), gate)
  return {
    kind: 'qualified',
    origin: {
      configuration: released.interpretation.definition.settings === null ? 'unmapped' : 'mapped',
      principalRef: standingPrincipalRef(action.principal),
      definition: released.entry.governance.declaration.reference,
      session: bound.current,
      consumer: bound.consumer,
      authorizations: bound.authorizations,
      constraints: [constraint, ...above],
      ...(acting === undefined ? {} : { acting }),
    },
  }
}

async function qualifyReading(
  input: AgentPermissionQualificationInput,
  judged: Judged,
  execution: ReadingExecution,
): Promise<PermissionQualification> {
  const { action, permission, released } = judged
  if (
    canonicalText(action.operation) !== canonicalText(readingPermissionOperation(execution)) ||
    !toolPermissionRequestMatches(action, permission, released.interpretation)
  )
    return { kind: 'denied' }
  const { principal, tenant } = action
  const running = await input.running.of({ principal, tenant, execution })
  if ('failure' in running)
    return running.failure.kind === 'denied' ? { kind: 'denied' } : unavailable()
  return qualifiedBy(input, judged, { agentDefinition: running.ok, consumer: null })
}

async function qualifyCaptured(
  input: AgentPermissionQualificationInput,
): Promise<PermissionQualification> {
  const action = capturedAction(input.action)
  const permission = PermissionBasisRequestSchema.parse(input.permission)
  const available = declaredPermission(input.declarations, action)
  if (available === undefined) return unavailable()
  const released = structuredClone(available)
  if (action.origin.kind === 'session-reading')
    return qualifyReading(input, { action, permission, released }, action.origin.execution)
  const { kind: _kind, carrier: _carrier, pass: _pass, ...position } = action.origin
  const judged = { action: { ...action, origin: action.origin }, permission, released, position }
  if (!matchesJudgedAction(judged)) return { kind: 'denied' }
  return qualifyOriginalCall(input, judged)
}

/** Original Agent facts select the immutable definition; caller-provided names never do. */
export async function qualifyAgentPermission(
  input: AgentPermissionQualificationInput,
): Promise<PermissionQualification> {
  try {
    return await qualifyCaptured(input)
  } catch {
    return unavailable()
  }
}

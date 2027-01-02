import type {
  ActionAdmission,
  AdmissionDecision,
  AgentExecutionId,
} from '@omne-harness/agent-contract'
import {
  canonicalText,
  decideRelease,
  decisionEvidence,
  digestOf,
  effectiveArgumentsOf,
  type DecisionEvidence,
  type DurableEvidence,
  type SessionGrant,
  type GateRef,
  type GateVerdict,
  type GrantRef,
  type ReleaseDecision,
  type ReleaseFacts,
  type ReviewFact,
  type SessionFacts,
} from '@omne-harness/authorization'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import { organizationCodec, tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  PermissionBasisReadingSchema,
  PermissionBasisRequestSchema,
  evaluatePermission,
  permissionLayerRule,
  type PermissionBasisReading,
  type PermissionBasisRequest,
  type PermissionLetThrough,
} from '@omne-harness/permissions'
import type { Adoption, ToolGate } from '@omne-harness/tool-contract'
import { categoryEnforcementKey } from '../../entry/category-gates.ts'
import type { SessionInquiryView } from '@omne-harness/session-adapters'
import type { AuthorizationConsumer, OnceAuthorization } from '@omne-harness/session-contract'
import type { SessionAuthorizations } from '@omne-harness/session-storage-sql/participants'
import { onceAuthorizationFor, sessionGrantFor } from './authorization-facts.ts'
import { capturedInquirySchema } from '../governance/permission-inquiry.ts'
import type {
  CapabilityIdentity,
  DeclarationState,
  PermissionDeclaration,
} from '../../entry/permission-declarations.ts'
import { refusalForModel } from '../../entry/refusal-words.ts'
import { OWN_CONSTRAINT, type ActingDefinition } from '../governance/agent-permission-bound.ts'
import { interpretPermission } from '../governance/permission-interpreter.ts'
import { sameAdoption } from '../../entry/tool-release-manifest.ts'
import {
  resolvePermissionInterpretation,
  type PermissionInterpretation,
} from '../governance/permission-interpretation.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'

export type ToolPermissionAction = Readonly<{
  principal: ActingForTenantPrincipal
  tenant: TenantId
  operation: PermissionBasisRequest['operation']
  capability: CapabilityIdentity
  definition: Adoption
  effectiveArguments: string
  gate: ToolGate
  target?: string
  /** The call only carries another action: only a prohibition of this gate counts. */
  carrier?: true
  review?: ReviewFact
  origin: AgentActionOrigin | ReadingOrigin
}>
type AgentActionOrigin = Readonly<{
  kind: 'agent-action'
  /** Set when this action is the target the Agent's call carries; the call is qualified. */
  carrier?: Readonly<{ definition: Adoption; effectiveArguments: string }>
  /** The judging pass over the Agent's batch: facts of the session are read once per pass. */
  pass?: string
}> &
  Pick<
    Parameters<ActionAdmission<unknown>['admit']>[0],
    'advance' | 'execution' | 'passage' | 'action' | 'original'
  >
export type ReadingExecution = AgentExecutionId | null
type ReadingOrigin = Readonly<{ kind: 'session-reading'; execution: ReadingExecution }>

export const readingPermissionOperation = (
  execution: ReadingExecution,
): PermissionBasisRequest['operation'] => ({
  owner: 'session-reading',
  operationId: `reading/${digestOf([execution])}`,
})

export function agentPermissionOperation(
  position: Pick<
    Extract<ToolPermissionAction['origin'], { kind: 'agent-action' }>,
    'execution' | 'passage' | 'action'
  >,
): PermissionBasisRequest['operation'] {
  return {
    owner: 'agent',
    operationId: `action/${digestOf([position.execution, position.passage, position.action])}`,
  }
}

type Decision = Exclude<AdmissionDecision, { kind: 'need-decision' }>
/** The gate that asks, and the revision of its verdict: what a release for the session rests on. */
export type AskedGate = Readonly<{ capabilityId: string; enforcementKey: string; basis: string }>
export type PermissionRelease = Readonly<
  | { by: 'carrier'; grant: null }
  | { by: 'verdict' | 'once' | 'session' | 'carried' | 'skip-ask' | 'review'; grant: GrantRef }
>
export type ToolPermissionDecision =
  | (Extract<Decision, { kind: 'allow' }> & Readonly<{ release: PermissionRelease }>)
  | Readonly<{ kind: 'ask'; evidence: DecisionEvidence; gate?: AskedGate; because?: string }>
  | Readonly<{ kind: 'review'; evidence: DecisionEvidence; gate?: AskedGate }>
  | Exclude<Decision, { kind: 'allow' }>
export type ToolPermissionCheck = Readonly<{
  check(input: ToolPermissionAction): Promise<ToolPermissionDecision>
}>
export type CurrentPermissionRead = Readonly<{
  request: unknown
  reading: unknown
  authorizations?: SessionAuthorizations | null
  consumer?: AuthorizationConsumer | null
  acting?: ActingDefinition
}>
export type CurrentPermissionSource = Readonly<{
  readCurrent(context: ToolPermissionContext): Promise<CurrentPermissionRead>
}>
export type ToolPermissionContext = ToolPermissionAction &
  Readonly<{ inquiry: SessionInquiryView | null }>
export type DispatcherGrant = (
  input: ToolPermissionAction,
  request: PermissionBasisRequest,
  check: ToolPermissionCheck['check'],
) => Promise<GrantRef | null>
export type LetThroughRead = (
  acting: ActingDefinition,
  input: ToolPermissionAction,
  request: PermissionBasisRequest,
  check: ToolPermissionCheck['check'],
) => Promise<PermissionLetThrough | null | 'unavailable'>
export type ToolPermissionPorts = Readonly<{
  dispatcherGrant: DispatcherGrant
  letThrough: LetThroughRead
  declarations(tenant: TenantId): readonly PermissionDeclaration[]
  declarationState(input: ToolPermissionAction): Promise<DeclarationState>
  isUnsettled(input: ToolPermissionAction): Promise<boolean>
  source(): CurrentPermissionSource | undefined
  inquiry(input: ToolPermissionAction): Promise<SessionInquiryView | null>
  hasReviewer(): boolean
}>

const unavailable = (diagnostic: string) => ({ kind: 'unavailable' as const, diagnostic })
const undecidable = (diagnostic: string) => ({ kind: 'undecidable' as const, diagnostic })

type Gated = Pick<ToolPermissionAction, 'capability' | 'definition' | 'gate'>
type Declared = Readonly<{ entry: PermissionDeclaration; interpretation: PermissionInterpretation }>

const capabilityOf = (input: Gated) =>
  `capability ${input.capability.category}/${input.capability.name}`

// A gate is found by the capability's identity in the declarations its category owners registered.
function lookUpDeclaration(
  declarations: readonly PermissionDeclaration[],
  input: Gated,
): Declared | Readonly<{ undeclared: string }> | Readonly<{ unlisted: true }> {
  const { category, name } = input.capability
  const capability = capabilityOf(input)
  const gate = `gate ${input.gate.id}`
  const named = declarations.filter(
    entry => entry.asset.category === category && entry.asset.name === name,
  )
  if (named.length === 0) return { unlisted: true }
  const entries = named.filter(
    entry => entry.definition === null || sameAdoption(entry.definition, input.definition),
  )
  if (entries.length !== 1)
    return {
      undeclared: `No single permission declaration names ${capability}, so ${gate} has none.`,
    }
  const entry = entries[0]!
  const key = categoryEnforcementKey(category, input.gate)
  const bindings = entry.governance.declaration.enforcementBindings.filter(
    binding => binding.action === 'invoke' && binding.enforcementKey === key,
  )
  if (bindings.length !== 1)
    return {
      undeclared: `The permission declaration of ${capability} has no single invoke binding for ${gate}.`,
    }
  const expected = bindings[0]!
  const interpretations = entry.governance.interpretations.filter(
    value => canonicalText(value.binding) === canonicalText(expected),
  )
  const resolved =
    interpretations.length === 1
      ? resolvePermissionInterpretation(interpretations[0], expected)
      : undefined
  if (resolved?.kind !== 'supported')
    return {
      undeclared: `The invoke binding of ${gate} in the permission declaration of ${capability} has no single supported interpretation.`,
    }
  return { entry, interpretation: resolved.interpretation }
}

export function declaredPermission(
  declarations: readonly PermissionDeclaration[],
  input: Gated,
): Declared | undefined {
  const found = lookUpDeclaration(declarations, input)
  return 'entry' in found ? found : undefined
}

const refusalSentence = (state: Extract<DeclarationState, { kind: 'refused' }>) => {
  const said = refusalForModel(state)
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}.`
}

function unlisted(state: DeclarationState, input: Gated) {
  const capability = capabilityOf(input)
  const none = `so gate ${input.gate.id} has none.`
  switch (state.kind) {
    case 'pending':
      return {
        ...unavailable(`The permission declaration of ${capability} is being registered.`),
        ...(state.settled === undefined ? {} : { wake: state.settled }),
      }
    case 'unreadable':
      return unavailable(
        `Whether a permission declaration of ${capability} is being registered could not be read now.`,
      )
    case 'refused':
      return undecidable(
        `The permission declaration of ${capability} is not in force, ${none} ${refusalSentence(state)}`,
      )
    case 'not-held':
      return undecidable(
        `No permission declaration names ${capability}, and the tenant holds no enabled capability of that name under a gated category, ${none}`,
      )
    case 'unsupported':
      return undecidable(
        `No permission declaration names ${capability}, and this deployment registers none for what a tenant holds, ${none}`,
      )
    case 'registered':
      return undecidable(
        `The permission declaration of ${capability} is registered, yet this process lists none, ${none}`,
      )
  }
}

function matchesAction(input: ToolPermissionAction, request: PermissionBasisRequest) {
  const tenant = tenantCodec.encode(input.tenant)
  const organization = organizationCodec.encode(input.tenant.organization)
  const work = sessionWorkOf(input.principal, input.tenant)
  return (
    tenant.ok &&
    organization.ok &&
    work !== undefined &&
    request.scope.tenantId === tenant.value &&
    request.scope.organizationId === organization.value &&
    request.scope.sessionId === work.session &&
    canonicalText(request.operation) === canonicalText(input.operation) &&
    request.argumentsDigest === effectiveArgumentsOf(input.effectiveArguments).digest &&
    request.target === input.target
  )
}

function matchesRelease(request: PermissionBasisRequest, interpretation: PermissionInterpretation) {
  const { binding, definition } = interpretation
  return (
    request.implementationRef === binding.implementationRef &&
    request.capabilityId === binding.capabilityId &&
    request.enforcementKey === binding.enforcementKey &&
    canonicalText(request.definition) === canonicalText(definition.reference)
  )
}

export function toolPermissionRequestMatches(
  input: ToolPermissionAction,
  request: PermissionBasisRequest,
  interpretation: PermissionInterpretation,
) {
  return matchesAction(input, request) && matchesRelease(request, interpretation)
}

function interpretReading(
  input: ToolPermissionAction,
  request: PermissionBasisRequest,
  interpretation: PermissionInterpretation,
  read: CurrentPermissionRead,
  inquiry: SessionInquiryView | null,
  dispatcherGrant: GrantRef | null = null,
): ToolPermissionDecision {
  const parsed = PermissionBasisReadingSchema.safeParse(read.reading)
  if (!parsed.success) return undecidable('The permission reading is malformed.')
  const reading = parsed.data
  const evidence = decisionEvidence('current-tool-permission', '2', {
    request,
    interpretation,
    reading,
    inquiry,
  })
  if (reading.kind === 'denied')
    return { kind: 'deny', category: 'rule', reason: 'permission-source-denied', evidence }
  if (reading.kind !== 'current' || canonicalText(reading.request) !== canonicalText(request))
    return undecidable('The permission reading does not answer this request.')
  const decision = interpretPermission({
    released: interpretation,
    action: { binding: interpretation.binding, request },
    current: reading,
  })
  if (decision.kind === 'unavailable' && decision.reason === 'source')
    return unavailable('A source of the permission could not be read now.')
  const kind =
    decision.kind === 'deny'
      ? 'prohibited'
      : decision.kind === 'allow'
        ? 'allowed'
        : decision.kind === 'need-decision'
          ? 'decision-required'
          : undefined
  if (kind === undefined)
    return undecidable('The permission interpretation answered outside its contract.')
  const { tenantId, sessionId } = request.scope
  if (sessionId === null) return undecidable('The permission reading names no session.')
  const revision = gateRevision(reading.evaluation)
  const verdict: Exclude<GateVerdict, { kind: 'unavailable' }> =
    kind === 'allowed'
      ? { kind, revision, layer: layerOf(reading.evaluation), ...throughOf(decision) }
      : kind === 'decision-required' && isSetByPerson(reading.evaluation)
        ? { kind, revision, by: 'person' }
        : { kind, revision }
  return permissionDecisionOf(verdict, inquiry, input.carrier === true, {
    evidence,
    holders: { tenant: tenantId, session: sessionId },
    gateRef: {
      capability: request.capabilityId,
      key: request.enforcementKey,
      ...(request.target === undefined ? {} : { target: request.target }),
    },
    ...(input.gate.ceiling === undefined ? {} : { ceiling: input.gate.ceiling }),
    once: onceAuthorizationFor(input, read),
    gate: {
      capabilityId: request.capabilityId,
      enforcementKey: request.enforcementKey,
      basis: revision,
    },
    sessionGrant: sessionGrantFor(request, read, revision),
    dispatcherGrant,
    ...(input.review === undefined ? {} : { review: input.review }),
  })
}

const throughOf = (decision: ReturnType<typeof interpretPermission>) => {
  const evaluation = 'evaluation' in decision ? decision.evaluation : undefined
  if (evaluation?.kind !== 'effective' || evaluation.selection !== 'let-through') return {}
  const from = evaluation.revisionVector.find(({ axis }) => axis === 'let-through')
  return from === undefined ? {} : { through: from.sourceRef }
}

type Evaluation = Extract<PermissionBasisReading, { kind: 'current' }>['evaluation']

// It rests on what is declared and set: not on who asked, nor on the counters every start of the server moves.
function gateRevision(evaluation: Evaluation): string {
  const {
    target: _asked,
    adoptionRevision: _adopted,
    targetRevision: _counted,
    ...settings
  } = evaluation
  return digestOf(settings)
}

const LAYERS = ['organization', 'tenant', 'session'] as const

const isSetByPerson = ({ sources, target }: Evaluation): boolean =>
  LAYERS.some(layer => {
    const source = sources[layer]
    return source.kind === 'available' && permissionLayerRule(source.rule, target).pick !== null
  })

function layerOf(evaluation: Evaluation): 'tenant' | 'session' {
  const source = evaluation.sources.session
  if (source.kind !== 'available') return 'tenant'
  const rule = permissionLayerRule(source.rule, evaluation.target)
  return rule.pick !== null || rule.allowedSet !== null ? 'session' : 'tenant'
}

type Found = Readonly<{
  evidence: DecisionEvidence
  holders: ReleaseFacts['holders']
  gateRef: GateRef
  ceiling?: ReleaseFacts['ceiling']
  once?: OnceAuthorization | null
  gate?: AskedGate
  sessionGrant?: SessionGrant | null
  dispatcherGrant?: GrantRef | null
  review?: ReviewFact
}>

export function permissionDecisionOf(
  verdict: Exclude<GateVerdict, { kind: 'unavailable' }>,
  inquiry: SessionInquiryView | null,
  carrier: boolean,
  found: Found,
): ToolPermissionDecision {
  const session = sessionFactsOf(inquiry, found.once?.source ?? null, found.sessionGrant ?? null)
  const { holders, gateRef: gate, ceiling, dispatcherGrant = null, review } = found
  const facts = {
    carrier,
    verdict,
    session,
    holders,
    gate,
    ceiling,
    dispatcherGrant,
    ...(review === undefined ? {} : { review }),
  }
  return releaseDecision(decideRelease(facts), found)
}

function sessionFactsOf(
  inquiry: SessionInquiryView | null,
  once: DurableEvidence | null,
  sessionGrant: SessionGrant | null,
): SessionFacts {
  if (inquiry === null) return { kind: 'unavailable' }
  return {
    kind: 'read',
    revision: inquiry.basis.permissionRevision,
    policy: inquiry.inquiry.policy,
    policySource: inquiry.inquiry.source,
    once,
    sessionGrant,
  }
}

const NOBODY_TO_ASK =
  'This action needs the approval of a person, and no person can be asked here. Continue without it, or stop and report what you need. If another agent dispatched this session, nothing it let you use covers this now: it can name this under `allow` when it dispatches again.'

function noticeOf({ reason, said }: Extract<ReleaseDecision, { kind: 'refuse' }>) {
  const told = [
    ...(said === undefined ? [] : [said]),
    ...(reason === 'nobody-to-ask' ? [NOBODY_TO_ASK] : []),
  ]
  return told.length === 0 ? {} : { notice: told.join(' ') }
}

function releaseDecision(decided: ReleaseDecision, found: Found): ToolPermissionDecision {
  const { evidence, gate } = found
  switch (decided.kind) {
    case 'release': {
      const release: PermissionRelease =
        decided.by === 'carrier'
          ? { by: 'carrier', grant: null }
          : { by: decided.by, grant: decided.grant }
      const said = decided.by === 'review' ? { notice: decided.said } : {}
      return { kind: 'allow', evidence, release, ...said }
    }
    case 'refuse':
      return {
        kind: 'deny',
        category: 'rule',
        reason: decided.reason === 'prohibited' ? 'permission-policy' : decided.reason,
        evidence,
        ...noticeOf(decided),
      }
    case 'ask':
      return {
        kind: 'ask',
        evidence,
        ...(gate === undefined ? {} : { gate }),
        ...(decided.said === undefined ? {} : { because: decided.said }),
      }
    case 'review':
      return { kind: 'review', evidence, ...(gate === undefined ? {} : { gate }) }
    case 'unavailable':
      return unavailable('The session inquiry policy could not be read now.')
  }
}

function openedBy(
  read: CurrentPermissionRead,
  through: PermissionLetThrough | null,
): CurrentPermissionRead | null {
  const reading = PermissionBasisReadingSchema.safeParse(read.reading)
  if (through === null || !reading.success || reading.data.kind !== 'current') return null
  const { evaluation } = reading.data
  return {
    ...read,
    reading: { ...reading.data, evaluation: { ...evaluation, letThrough: through } },
  }
}

const OWN_RULE = '这个 agent 自己立了规矩：做这件事要先问你。'
const ABOVE_RULE = '派它干活的 agent 立了规矩：做这件事要先问你。'

function ruleThatAsks(
  { reading }: CurrentPermissionRead,
  { effects }: PermissionInterpretation,
): string | undefined {
  const parsed = PermissionBasisReadingSchema.safeParse(reading)
  if (!parsed.success || parsed.data.kind !== 'current') return undefined
  const { evaluation } = parsed.data
  const isFree = (constraints: typeof evaluation.constraints): boolean => {
    const requiredConstraintIds = constraints.map(({ id }) => id)
    const held = evaluatePermission({ ...evaluation, constraints, requiredConstraintIds })
    return (
      held.kind === 'effective' &&
      effects.some(({ value, effect }) => value === held.value && effect === 'allow')
    )
  }
  if (!isFree([])) return undefined
  return isFree(evaluation.constraints.filter(({ id }) => id === OWN_CONSTRAINT))
    ? ABOVE_RULE
    : OWN_RULE
}

const wantsAPerson = (decision: ToolPermissionDecision): boolean =>
  decision.kind === 'ask' ||
  decision.kind === 'review' ||
  (decision.kind === 'deny' && ['inquiry-policy', 'nobody-to-ask'].includes(decision.reason))

async function unreadBasis(
  ports: ToolPermissionPorts,
  input: ToolPermissionAction,
  entry: PermissionDeclaration,
): Promise<ToolPermissionDecision> {
  const isStored = entry.tenantRef !== null && entry.unpublished !== true
  const state = isStored ? await ports.declarationState(input) : undefined
  if (state?.kind === 'pending' || state?.kind === 'refused') return unlisted(state, input)
  if (await ports.isUnsettled(input))
    return undecidable(
      `What was set for ${capabilityOf(input)} belongs to an earlier declaration of it and could not be carried over, so gate ${input.gate.id} cannot be judged. Ask the person to clear it in the settings of ${input.capability.name}.`,
    )
  return unavailable('The permission basis could not be read now.')
}

export function createCurrentToolPermission(ports: ToolPermissionPorts): ToolPermissionCheck {
  const permission: ToolPermissionCheck = {
    async check(input) {
      try {
        const captured = {
          ...input,
          ...(ports.hasReviewer() ? {} : { review: { kind: 'no-reviewer' } as const }),
          operation: { ...input.operation },
          capability: { ...input.capability },
          definition: { ...input.definition },
          origin: structuredClone(input.origin),
        }
        let released = lookUpDeclaration(ports.declarations(captured.tenant), captured)
        if ('unlisted' in released) {
          const state = await ports.declarationState(captured)
          if (state.kind === 'registered')
            released = lookUpDeclaration(ports.declarations(captured.tenant), captured)
          if ('unlisted' in released) return unlisted(state, captured)
        }
        if ('undeclared' in released) return undecidable(released.undeclared)
        const { interpretation } = released
        const source = ports.source()
        if (source === undefined)
          return unavailable('The current permission source is not provided now.')
        const inquiry = capturedInquirySchema.parse(await ports.inquiry(captured).catch(() => null))
        const read = await source.readCurrent({ ...captured, inquiry })
        const reading = PermissionBasisReadingSchema.safeParse(read.reading)
        if (reading.success && reading.data.kind === 'unavailable')
          return await unreadBasis(ports, captured, released.entry)
        const parsed = PermissionBasisRequestSchema.safeParse(read.request)
        if (!parsed.success || !toolPermissionRequestMatches(captured, parsed.data, interpretation))
          return undecidable('The permission source answered for another request.')
        const request = parsed.data
        const own = interpretReading(captured, request, interpretation, read, inquiry)
        if (!wantsAPerson(own) || captured.gate.ceiling === 'ask') return own
        const { acting } = read
        const through =
          acting === undefined
            ? null
            : await ports.letThrough(acting, captured, request, permission.check)
        if (through === 'unavailable')
          return unavailable('What the person let this agent do unasked could not be read now.')
        const opened = openedBy(read, through)
        if (opened !== null) {
          const decided = interpretReading(captured, request, interpretation, opened, inquiry)
          if (!wantsAPerson(decided)) return decided
        }
        const grant = await ports.dispatcherGrant(captured, request, permission.check)
        const because = own.kind === 'ask' ? ruleThatAsks(read, interpretation) : undefined
        return grant === null
          ? { ...(because === undefined ? {} : { because }), ...own }
          : interpretReading(captured, request, interpretation, read, inquiry, grant)
      } catch {
        return { ...undecidable('The current permission check failed.'), passing: true as const }
      }
    },
  }
  return permission
}

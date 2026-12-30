import { writeJsonText } from '@omne-harness/json-text'
import {
  canonicalText,
  effectiveArgumentsOf,
  noArguments,
  type AdmissionCheck,
  type AdmissionDecision,
  type AdmissionInput,
  type EffectiveArguments,
  type SystemActionAuthorization,
  type SystemActionDecision,
  type SystemActionRequest,
} from '@omne-harness/authorization'
import type {
  AgentAccessCheck,
  AgentAccessDecision,
  DecisionCards,
  DurableEvidence,
} from '@omne-harness/agent-contract'
import type { ActingForTenantPrincipal, SystemPrincipal } from '@omne-harness/identity'
import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import type {
  IntakeSubject,
  MutationName,
  SessionAccessCheck,
  SessionAccessDecision,
  SessionAccessRequest,
} from '@omne-harness/session-contract'
import {
  readsAcrossTenant,
  resolveCell,
  type BranchInput,
  type ResolvedCell,
  type SystemPurpose,
} from './cells.ts'
import { AGENT_POLICY } from './agent-policy.ts'
import { SESSION_POLICY } from './session-policy.ts'
import {
  prepareCardPermissionWrite,
  preparePermissionWrite,
  qualifyPermissionWrite,
  type PreparedPermissionWrite,
  type SessionPermissionLogin,
} from './session-permission-write.ts'
import type { AskedGate } from './current-tool-permission.ts'
import { gateOfAnswer } from './release-asking.ts'

import { classOf, COMPACTION_WORK_OWNER } from '../../model/principals.ts'
import { classify, SESSION_WORK_OWNER } from './principals.ts'
export { LOGIN_WORK_OWNER, SESSION_WORK_OWNER } from './principals.ts'
export { createActionAdmission } from './action-admission.ts'
export { createToolAccessGuard, createToolAccountsGuard } from './tool-access.ts'

export type AccessPorts = Readonly<{
  admission: AdmissionCheck
  /** Where the answers people gave on cards are read back; absent, no authorization is written. */
  cards?: () => DecisionCards<unknown> | undefined
  systemActions: SystemActionAuthorization
  login: SessionPermissionLogin
  /** The settings of a session that its work may write on a call a person released; absent, it writes none. */
  releasedSettings?: readonly ReleasedSetting[]
}>
/** One setting, the one value of it, and the one tool whose released call may write it. */
export type ReleasedSetting = Readonly<{
  tool: Readonly<{ owner: string; name: string }>
  item: string
  value: unknown
}>

type Verdict = SessionAccessDecision & AgentAccessDecision

type Plan =
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{
      kind: 'member'
      input: AdmissionInput
      permissionWrite?: PreparedPermissionWrite
      cardDecision?: CardDecision
    }>
  | Readonly<{ kind: 'matrix'; request: SystemActionRequest }>

const DENIED: Plan = Object.freeze({ kind: 'denied' })

/** The card answer an authorization expression claims: the write stands only on that answer. */
type CardDecision = Readonly<{
  card: DurableEvidence
  source: DurableEvidence
  options: readonly string[]
  gate: Pick<AskedGate, 'capabilityId' | 'enforcementKey'> | null
}>

function tenantText(tenant: TenantId): string {
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new TypeError('the tenant is not a minted tenant')
  return encoded.value
}

function actsFor(who: NonNullable<ReturnType<typeof classify>>, tenant: TenantId | null): boolean {
  if (who.column === 'system') return true
  return tenant !== null && tenantEquals(who.principal.tenant, tenant)
}

type Builders = Readonly<{
  member(principal: ActingForTenantPrincipal): AdmissionInput | null
  matrix(purpose: SystemPurpose, principal: SystemPrincipal): SystemActionRequest | null
}>

function planCell(
  cell: ResolvedCell,
  who: NonNullable<ReturnType<typeof classify>>,
  build: Builders,
): Plan {
  switch (cell.verdict) {
    case 'deny':
      return DENIED
    case 'member': {
      if (who.column === 'system') return DENIED
      const input = build.member(who.principal)
      return input === null ? DENIED : { kind: 'member', input }
    }
    case 'matrix': {
      if (who.column !== 'system') return DENIED
      const request = build.matrix(cell.purpose, who.principal)
      return request === null ? DENIED : { kind: 'matrix', request }
    }
    default: {
      const _exhaustive: never = cell
      return _exhaustive
    }
  }
}

const OUTSIDE_CONTRACT = 'a dependency of the access check answered outside its contract'

function unavailable(diagnostic: string): Verdict {
  return Object.freeze({ kind: 'unavailable', diagnostic })
}

function fromDecision(decision: AdmissionDecision | SystemActionDecision): Verdict {
  switch (decision.kind) {
    case 'allowed':
      return Object.freeze({ kind: 'allowed', evidence: decision.evidence })
    case 'denied':
      return Object.freeze({ kind: 'denied' })
    case 'unavailable':
      return unavailable(decision.diagnostic)
    default:
      return unavailable(OUTSIDE_CONTRACT)
  }
}

type MemberPlan = Extract<Plan, { kind: 'member' }>

async function executeMember(plan: MemberPlan, ports: AccessPorts): Promise<Verdict> {
  const decision = fromDecision(await ports.admission.check(plan.input))
  if (decision.kind !== 'allowed') return decision
  if (plan.cardDecision !== undefined) {
    const answered = await answeredOnCard(plan.cardDecision, plan.input, decision, ports.cards?.())
    if (answered.kind !== 'allowed' || plan.permissionWrite === undefined) return answered
  }
  return plan.permissionWrite !== undefined
    ? qualifyPermissionWrite(plan.permissionWrite, decision.evidence, ports.login)
    : decision
}

async function execute(plan: Plan, ports: AccessPorts): Promise<Verdict> {
  switch (plan.kind) {
    case 'denied':
      return Object.freeze({ kind: 'denied' })
    case 'unavailable':
      return unavailable(plan.diagnostic)
    case 'member':
      return executeMember(plan, ports)
    case 'matrix':
      return fromDecision(await ports.systemActions.check(plan.request))
    default:
      return unavailable(OUTSIDE_CONTRACT)
  }
}

async function answer(plan: () => Plan, ports: AccessPorts): Promise<Verdict> {
  let planned: Plan
  try {
    planned = plan()
  } catch {
    return unavailable('the access check could not read the request')
  }
  try {
    return await execute(planned, ports)
  } catch {
    return unavailable(
      'a dependency of the access check threw an exception; its message is not reported',
    )
  }
}

const MUTATIONS = {
  accept: true,
  withdrawInput: true,
  takeBackInput: true,
  startRun: true,
  claim: true,
  reload: true,
  recordMessage: true,
  preserveResult: true,
  completeConsumption: true,
  completeExternalConsumption: true,
  bindExternalCall: true,
  commitDerived: true,
  release: true,
  control: true,
  finishRun: true,
  create: true,
  completeInitialization: true,
  change: true,
  setResident: true,
  recordCommand: true,
  requestCompaction: true,
  startCompaction: true,
  endCompaction: true,
  noteHandoffLimit: true,
  configureAutoArchive: true,
  considerAutoArchive: true,
  recordIdle: true,
  addTodo: true,
  markTodoComplete: true,
  removeTodo: true,
  interrupt: true,
  cancelRun: true,
  stopCall: true,
  retryRun: true,
  freeze: true,
  receive: true,
} as const satisfies Readonly<Record<MutationName, true>>

function isMutation(operation: string): operation is MutationName {
  return Object.hasOwn(MUTATIONS, operation)
}

type SessionTargetKind = SessionAccessRequest<unknown>['target']['kind']

function targetKindOf(operation: SessionAccessRequest<unknown>['operation']): SessionTargetKind {
  switch (operation) {
    case 'pending':
    case 'directory.list':
      return 'tenant'
    case 'references':
      return 'resident-references'
    case 'releasedScopes':
      return 'released-scopes'
    default:
      return 'session'
  }
}

type CommandFacts = Readonly<{
  arguments: EffectiveArguments
  branch: BranchInput
  fact: unknown
}>

const NO_COMMAND: CommandFacts = Object.freeze({
  arguments: noArguments(),
  branch: Object.freeze({}),
  fact: null,
})

function commandFacts(
  command: Extract<SessionAccessRequest<unknown>['target'], { command: unknown }>['command'],
): CommandFacts {
  const args = effectiveArgumentsOf(command)
  switch (command.kind) {
    case 'accept':
      return { arguments: args, branch: { routed: command.input.value.kind }, fact: null }
    case 'receive':
      return {
        arguments: args,
        branch: { fact: command.input.fact.kind },
        fact: command.input.fact,
      }
    case 'change':
      return {
        arguments: args,
        branch: { declaration: command.input.declaration.kind },
        fact: null,
      }
    default:
      return { arguments: args, branch: {}, fact: null }
  }
}

const namesGate = (asked: AskedGate | null, claimed: NonNullable<CardDecision['gate']>): boolean =>
  asked !== null && canonicalText({ ...asked, ...claimed }) === canonicalText(asked)

// The answer the person gave on the card is read back where it was recorded, not taken from the command.
async function answeredOnCard(
  claimed: CardDecision,
  input: AdmissionInput,
  allowed: Verdict,
  cards: DecisionCards<unknown> | undefined,
): Promise<Verdict> {
  if (cards === undefined) return unavailable('the decision cards are not installed')
  const read = await cards.read({ ...input.access, card: claimed.card })
  if ('failure' in read) return unavailable('the card answer could not be read now')
  const reply = read.ok
  const answered =
    reply.kind === 'chosen' &&
    claimed.options.includes(reply.option) &&
    canonicalText(reply.evidence) === canonicalText(claimed.source)
  // A lasting answer names the gate of its card; an authorization, with the basis the card holds.
  const sameGate =
    claimed.gate === null ||
    (reply.kind === 'chosen' && namesGate(gateOfAnswer(reply.value), claimed.gate))
  return answered && sameGate ? allowed : Object.freeze({ kind: 'denied' })
}

// The answers each expression may stand on; an answer for always also releases this once when unwritten.
const OPTIONS_OF: Readonly<Record<string, readonly string[]>> = {
  'once/grant': ['allow-once', 'allow-always'],
  'session/grant': ['allow-session'],
  'session/revoke': ['deny-always'],
}

function cardDecisionOf(target: SessionAccessRequest<unknown>['target']): CardDecision | null {
  if (!('command' in target) || target.command.kind !== 'change') return null
  const { declaration } = target.command.input
  if (declaration.kind !== 'authorization-expression') return null
  const { scope, direction, source } = declaration.expression
  const options = OPTIONS_OF[`${scope.kind}/${direction}`]
  if (options === undefined) return null
  const gate =
    scope.kind === 'session'
      ? {
          capabilityId: scope.capabilityId,
          enforcementKey: scope.enforcementKey,
          basis: scope.basis,
        }
      : null
  return { card: declaration.authorization, source, options, gate }
}

type SessionTarget = SessionAccessRequest<unknown>['target']

function factsOf(
  operation: keyof typeof SESSION_POLICY,
  target: SessionTarget,
  tenant: TenantId | null,
): CommandFacts | null {
  if (!('command' in target)) return isMutation(operation) ? null : NO_COMMAND
  const { command } = target
  const names =
    isMutation(operation) &&
    command.kind === operation &&
    tenant !== null &&
    tenantEquals(command.input.tenant, tenant) &&
    command.input.session === target.session
  return names ? commandFacts(command) : null
}

type ChangeCommand = Extract<
  Extract<SessionTarget, { command: unknown }>['command'],
  { kind: 'change' }
>

function withCardDecision(planned: MemberPlan, target: SessionTarget): Plan {
  const cardDecision = cardDecisionOf(target)
  return cardDecision === null ? DENIED : { ...planned, cardDecision }
}

function withCardPermissionWrite(
  planned: MemberPlan,
  command: ChangeCommand,
  principal: ActingForTenantPrincipal,
): Plan {
  const { declaration } = command.input
  const permissionWrite = prepareCardPermissionWrite(command, principal)
  if (
    permissionWrite === null ||
    declaration.kind !== 'permission-assignment' ||
    declaration.answer === undefined
  )
    return DENIED
  const { capabilityId, enforcementKey, authorization: card, answer: source } = declaration
  const gate = { capabilityId, enforcementKey }
  return {
    ...planned,
    permissionWrite,
    cardDecision: { card, source, options: ['deny-session'], gate },
  }
}

function withPermissionWrite(
  planned: MemberPlan,
  command: ChangeCommand,
  who: NonNullable<ReturnType<typeof classify>>,
): Plan {
  if (who.column === 'work') return withCardPermissionWrite(planned, command, who.principal)
  if (who.column !== 'login') return DENIED
  const permissionWrite = preparePermissionWrite(command, who.principal)
  return permissionWrite === null ? DENIED : { ...planned, permissionWrite }
}

type SettingWrite = Extract<ChangeCommand['input']['declaration'], { kind: 'declaration' }>
function namesTool(target: string, tool: ReleasedSetting['tool']): boolean {
  try {
    const { owner, name } = JSON.parse(target) as Readonly<Record<string, unknown>>
    return owner === tool.owner && name === tool.name
  } catch {
    return false
  }
}

/** A person sets what they like of their session. Its work sets only what the deployment lists, on a call it names; Session itself then looks whether a person released that call. */
function mayWriteSetting(
  { item, value, allowedBy }: SettingWrite,
  who: NonNullable<ReturnType<typeof classify>>,
  settings: readonly ReleasedSetting[],
): boolean {
  if (who.column === 'login') return allowedBy === undefined
  return (
    who.column === 'work' &&
    who.principal.kind === 'acting-for-tenant' &&
    who.principal.work.owner === SESSION_WORK_OWNER &&
    allowedBy !== undefined &&
    value !== null &&
    settings.some(
      each =>
        each.item === item &&
        namesTool(allowedBy.target, each.tool) &&
        writeJsonText(value) === JSON.stringify(each.value),
    )
  )
}

// Three declarations need more than the cell: each carries the qualification its write stands on.
function qualifiedWrite(
  planned: Plan,
  target: SessionTarget,
  who: NonNullable<ReturnType<typeof classify>>,
  settings: readonly ReleasedSetting[],
): Plan {
  if (planned.kind !== 'member' || !('command' in target) || target.command.kind !== 'change')
    return planned
  switch (target.command.input.declaration.kind) {
    case 'authorization-expression':
      return withCardDecision(planned, target)
    case 'permission-assignment':
      return withPermissionWrite(planned, target.command, who)
    case 'declaration':
      return mayWriteSetting(target.command.input.declaration, who, settings) ? planned : DENIED
    default:
      return planned
  }
}

function reachesTarget(
  who: NonNullable<ReturnType<typeof classify>>,
  target: SessionAccessRequest<unknown>['target'],
  operation: keyof typeof SESSION_POLICY,
): boolean {
  if (who.column !== 'work' || target.kind !== 'session') return true
  if (who.principal.work.owner === COMPACTION_WORK_OWNER) return true
  return (
    who.principal.work.work === target.session || readsAcrossTenant(SESSION_POLICY[operation].work)
  )
}

function sessionPrincipalOf(operation: string, principal: unknown): ReturnType<typeof classify> {
  const who = classify(principal)
  if (who !== null || operation !== 'history.readCompactionInput') return who
  const provider = classOf(principal)
  if (provider === null || provider.principal.work.owner !== COMPACTION_WORK_OWNER) return null
  return { column: 'work', principal: provider.principal }
}

function planSession(
  input: SessionAccessRequest<unknown>,
  settings: readonly ReleasedSetting[] = [],
): Plan {
  const { access, operation, target } = input
  if (typeof operation !== 'string' || !Object.hasOwn(SESSION_POLICY, operation)) return DENIED
  const tenant = 'tenant' in access ? access.tenant : null
  if (target.kind !== targetKindOf(operation)) return DENIED

  const facts = factsOf(operation, target, tenant)
  if (facts === null) return DENIED
  if (target.kind === 'tenant' && (tenant === null || !tenantEquals(target.tenant, tenant)))
    return DENIED

  const who = sessionPrincipalOf(operation, access.principal)
  if (who === null || !actsFor(who, tenant) || !reachesTarget(who, target, operation)) return DENIED

  const cell = resolveCell(SESSION_POLICY[operation][who.column], facts.branch)
  const planned = planCell(cell, who, {
    member: principal => {
      const resource = sessionResource(target)
      if (tenant === null || resource === null) return null
      return {
        access: { principal, tenant },
        operation: { owner: 'session', name: operation },
        target: { owner: 'session', ...resource },
        arguments: facts.arguments,
        requires: [],
        permit: null,
      }
    },
    matrix: (purpose, principal) =>
      isPartPurpose(purpose)
        ? sessionPartRequest(purpose, principal, target, tenant, facts)
        : sessionMatrixRequest(purpose, principal, target, tenant, facts),
  })
  return qualifiedWrite(planned, target, who, settings)
}

function sessionResource(
  target: SessionAccessRequest<unknown>['target'],
): Readonly<{ kind: string; key: string }> | null {
  switch (target.kind) {
    case 'session':
      return { kind: 'session', key: target.session }
    case 'tenant':
      return { kind: 'tenant', key: tenantText(target.tenant) }
    default:
      return null
  }
}

const SESSION_PART_OPERATIONS = {
  'session-create': 'create',
  'session-input': 'accept',
  'session-interrupt': 'interrupt',
  'input-fate': 'readInputFate',
} as const

type PartPurpose = keyof typeof SESSION_PART_OPERATIONS
const isPartPurpose = (purpose: SystemPurpose): purpose is PartPurpose =>
  Object.hasOwn(SESSION_PART_OPERATIONS, purpose)

function sessionPartRequest(
  purpose: PartPurpose,
  principal: SystemPrincipal,
  target: SessionAccessRequest<unknown>['target'],
  tenant: TenantId | null,
  facts: CommandFacts,
): SystemActionRequest | null {
  if (target.kind !== 'session' || tenant === null) return null
  return {
    principal,
    scope: 'system',
    operation: { owner: 'session', name: SESSION_PART_OPERATIONS[purpose] },
    arguments: facts.arguments,
    target: {
      kind: 'tenant',
      tenant,
      resource: { owner: 'session', kind: 'session', key: target.session },
    },
  }
}

function sessionMatrixRequest(
  purpose: SystemPurpose,
  principal: SystemPrincipal,
  target: SessionAccessRequest<unknown>['target'],
  tenant: TenantId | null,
  facts: CommandFacts,
): SystemActionRequest | null {
  const base = { principal, scope: 'system', arguments: noArguments() } as const
  switch (purpose) {
    case 'resident-references':
      if (target.kind !== 'resident-references') return null
      return {
        ...base,
        operation: { owner: 'session', name: 'references' },
        target: {
          kind: 'system',
          resource: { owner: 'session', kind: 'resident-references', key: target.key },
        },
      }
    case 'released-scopes':
      if (target.kind !== 'released-scopes') return null
      return {
        ...base,
        operation: { owner: 'session', name: 'releasedScopes' },
        target: {
          kind: 'system',
          resource: { owner: 'session', kind: 'released-scopes', key: 'deployment' },
        },
      }
    case 'pending-sessions':
      if (target.kind !== 'tenant') return null
      return {
        ...base,
        operation: { owner: 'session', name: 'pending' },
        target: {
          kind: 'tenant',
          tenant: target.tenant,
          resource: { owner: 'session', kind: 'tenant', key: tenantText(target.tenant) },
        },
      }
    case 'session-directory':
      if (target.kind !== 'tenant') return null
      return {
        ...base,
        operation: { owner: 'session', name: 'directory.list' },
        target: {
          kind: 'tenant',
          tenant: target.tenant,
          resource: { owner: 'session', kind: 'tenant', key: tenantText(target.tenant) },
        },
      }
    case 'scope-release-receive':
      if (target.kind !== 'session' || tenant === null || facts.fact === null) return null
      return {
        ...base,
        operation: { owner: 'session', name: 'receive' },
        arguments: effectiveArgumentsOf(facts.fact),
        target: {
          kind: 'tenant',
          tenant,
          resource: { owner: 'session', kind: 'session', key: target.session },
        },
      }
    default:
      return null
  }
}

function intakeSubjectOf(principal: unknown): IntakeSubject | undefined {
  const who = classify(principal)
  if (who?.column === 'login') {
    const actor = who.principal.actor.component
    return actor === '' ? { kind: 'member' } : { kind: 'member', actor }
  }
  if (who?.column === 'system') return { kind: 'system', component: who.principal.component }
  return undefined
}

export function createSessionAccessCheck(ports: AccessPorts): SessionAccessCheck<unknown> {
  const check: SessionAccessCheck<unknown>['check'] = async input => {
    const decision = await answer(() => planSession(input, ports.releasedSettings), ports)
    const subject =
      decision.kind === 'allowed' ? intakeSubjectOf(input.access.principal) : undefined
    return subject === undefined ? decision : Object.freeze({ ...decision, subject })
  }
  return Object.freeze({ check })
}

type AgentRequest = Parameters<AgentAccessCheck<unknown>['check']>[0]

function agentPrincipalOf(operation: string, principal: unknown): ReturnType<typeof classify> {
  const who = classify(principal)
  if (who !== null || operation !== 'receive-result') return who
  const model = classOf(principal)
  return model?.kind === 'host' ? { column: 'work', principal: model.principal } : null
}

function planAgent(input: AgentRequest): Plan {
  const { access, operation, target } = input
  if (typeof operation !== 'string' || !Object.hasOwn(AGENT_POLICY, operation)) return DENIED
  if (operation.startsWith('compaction.') !== (target.kind === 'compaction')) return DENIED
  if (
    operation === 'read-message-handoff' &&
    target.kind !== 'execution' &&
    target.kind !== 'input-entry'
  )
    return DENIED
  const who = agentPrincipalOf(operation, access.principal)
  if (who === null || !actsFor(who, access.tenant)) return DENIED
  if (
    who.column === 'work' &&
    target.kind === 'scope' &&
    !(target.scope.owner === SESSION_WORK_OWNER && target.scope.record === who.principal.work.work)
  )
    return DENIED
  const targetKey = canonicalText(target)
  const cell = resolveCell(AGENT_POLICY[operation][who.column], {})
  return planCell(cell, who, {
    member: principal => ({
      access: { principal, tenant: access.tenant },
      operation: { owner: 'agent', name: operation },
      target: { owner: 'agent', kind: target.kind, key: targetKey },
      arguments: noArguments(),
      requires: [],
      permit: null,
    }),
    matrix: (purpose, principal) => agentMatrixRequest(purpose, principal, target, access.tenant),
  })
}

function agentMatrixRequest(
  purpose: SystemPurpose,
  principal: SystemPrincipal,
  target: AgentRequest['target'],
  tenant: TenantId,
): SystemActionRequest | null {
  if (target.kind !== 'instance') return null
  let name: 'publish' | 'quiesce' | 'withdraw'
  switch (purpose) {
    case 'agent-instance-publish':
      name = 'publish'
      break
    case 'agent-instance-quiesce':
      name = 'quiesce'
      break
    case 'agent-instance-withdraw':
      name = 'withdraw'
      break
    default:
      return null
  }
  return {
    principal,
    scope: 'system',
    operation: { owner: 'agent', name },
    target: {
      kind: 'tenant',
      tenant,
      resource: { owner: 'agent', kind: 'instance', key: canonicalText(target.instance) },
    },
    arguments: noArguments(),
  }
}

export function createAgentAccessCheck(ports: AccessPorts): AgentAccessCheck<unknown> {
  const check: AgentAccessCheck<unknown>['check'] = input => answer(() => planAgent(input), ports)
  return Object.freeze({ check })
}

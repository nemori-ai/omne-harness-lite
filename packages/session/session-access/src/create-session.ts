import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  Adoption,
  SavedModelSelection,
  SessionCreation,
  SessionId,
  SessionPlace,
} from '@omne-harness/session-contract'
import {
  commitCall,
  readCall,
  refused,
  UNAVAILABLE,
  type Admitted,
  type Answer,
  type Body,
  type Refusal,
} from './answers.ts'
import { createOperation, sessionIdentity, tenantTextOf } from './derivation.ts'
import type {
  DefinitionResolver,
  DrbTargetCheck,
  DrbTargets,
  LoopTargets,
  ModelTargets,
  PrincipalFact,
  ResolvedDefinition,
  SessionAccessFaces,
  WorkspaceTargets,
} from './ports.ts'
import { checkedDrb, checkedWorkspace, type CheckedWorkspace } from './select-resource.ts'

export type CreateSessionPorts = Readonly<{
  admit(login: LoginIdentity, tenant: TenantId, session: string): Promise<Admitted | Refusal>
  factOf(principal: Principal): PrincipalFact | undefined
  faces: () => SessionAccessFaces | undefined
  definitions: () => DefinitionResolver | undefined
  targets: () => ModelTargets | undefined
  workspaces: () => WorkspaceTargets | undefined
  drbs: () => DrbTargets | undefined
  loops: () => LoopTargets | undefined
  defaultDefinition: () => string | undefined
}>

const INVALID = Object.freeze({ outcome: 'invalid' as const, body: Object.freeze({}) })

type ModelRefusal = 'unsupported-effort' | 'effort-without-model'
const modelInvalid = (reason: ModelRefusal) =>
  ({ outcome: 'invalid', body: { model: { reason } } }) as const
const resourceInvalid = ({
  reason,
}: Extract<CheckedWorkspace | DrbTargetCheck, { kind: 'refused' }>) =>
  ({ outcome: 'invalid', body: { resource: { reason } } }) as const
const NO_MODEL = Object.freeze({
  outcome: 'invalid' as const,
  body: Object.freeze({
    field: 'model',
    reason: 'the deployment gives this definition no model to start with: name one',
  }),
})

// The model a session starts with: the one asked for, with its effort, judged by Model before
// anything is committed as select-model judges it, or the one the deployment maps the definition to.
async function initialSelection(
  ports: CreateSessionPorts,
  asked: Readonly<{ principal: Principal; tenant: TenantId }>,
  body: Pick<Body<'create-session'>, 'model' | 'reasoningEffort'>,
  mapped: SavedModelSelection | undefined,
): Promise<
  | SavedModelSelection
  | typeof INVALID
  | typeof NO_MODEL
  | ReturnType<typeof modelInvalid>
  | typeof UNAVAILABLE
> {
  const { model: route, reasoningEffort } = body
  if (route === undefined)
    return reasoningEffort === undefined
      ? (mapped ?? NO_MODEL)
      : modelInvalid('effort-without-model')
  const targets = ports.targets()
  if (targets === undefined) return UNAVAILABLE
  const target = await readCall(() => targets.check({ ...asked, route }))
  if (target === 'basis-unavailable' || target.kind === 'unavailable') return UNAVAILABLE
  if (target.kind === 'refused') return INVALID
  if (reasoningEffort === undefined) return { name: route, basis: target.basis }
  return target.reasoningEfforts?.includes(reasoningEffort)
    ? { name: route, reasoningEffort, basis: target.basis }
    : modelInvalid('unsupported-effort')
}

type Started = Pick<SessionCreation, 'initialLoop'>

async function initialLoop(
  ports: CreateSessionPorts,
  asked: Readonly<{ principal: Principal; tenant: TenantId; definition: Adoption }>,
  name: string | undefined,
): Promise<
  Started | Extract<Answer<'create-session'>, { outcome: 'invalid' }> | typeof UNAVAILABLE
> {
  if (name === undefined) return {}
  const targets = ports.loops()
  if (targets === undefined) return UNAVAILABLE
  const check = await readCall(() => targets.check({ ...asked, name }))
  if (check === 'basis-unavailable' || check.kind === 'unavailable') return UNAVAILABLE
  return check.kind === 'refused'
    ? { outcome: 'invalid', body: { loop: { reason: check.reason, detail: check.detail } } }
    : { initialLoop: { name, basis: check.basis } }
}

// The resource a session starts in is verified by its owner before anything is committed. A
// target it refuses fails the creation: the session is not created without the resource instead.
async function initialResource(
  ports: CreateSessionPorts,
  caller: Readonly<{ principal: Principal; tenant: TenantId }>,
  asked: Body<'create-session'>['resource'],
): Promise<SessionPlace | ReturnType<typeof resourceInvalid> | typeof UNAVAILABLE> {
  if (asked === undefined) return { workspace: null, workspaceAttachment: null }
  if (asked.kind === 'drb') {
    const target = await checkedDrb(ports.drbs, caller, asked.drb)
    if (target.kind === 'unavailable') return UNAVAILABLE
    if (target.kind === 'refused') return resourceInvalid(target)
    const { selected, attached } = target
    return { workspace: null, workspaceAttachment: null, drb: selected, attached }
  }
  const target = await checkedWorkspace(ports.workspaces, caller, asked)
  if (target.kind === 'unavailable') return UNAVAILABLE
  if (target.kind === 'refused') return resourceInvalid(target)
  const { workspace, attachment, attached } = target
  return { workspace, workspaceAttachment: attachment, attached: [attached] }
}

/** What the session starts with, each judged by its owner before anything is committed: the model, the loop, the resource. */
async function startingWith(
  ports: CreateSessionPorts,
  caller: Readonly<{ principal: Principal; tenant: TenantId }>,
  resolved: ResolvedDefinition,
  body: Body<'create-session'>,
) {
  const [initialModelSelection, started, attached] = await Promise.all([
    initialSelection(ports, caller, body, resolved.initialModelSelection),
    initialLoop(ports, { ...caller, definition: resolved.candidate }, body.loop),
    initialResource(ports, caller, body.resource),
  ])
  if ('outcome' in initialModelSelection) return initialModelSelection
  if ('outcome' in started) return started
  if ('outcome' in attached) return attached
  return { initialModelSelection, ...started, ...attached }
}

/** The definition the creation names, or the default one of the deployment, as the tenant sees it; a session made here starts only with a master. */
async function namedDefinition(
  ports: CreateSessionPorts,
  body: Body<'create-session'>,
  tenant: () => TenantId | undefined,
): Promise<
  | Readonly<{ name: string; resolved: ResolvedDefinition }>
  | Extract<Answer<'create-session'>, { outcome: 'invalid' }>
  | typeof UNAVAILABLE
> {
  const definitions = ports.definitions()
  if (definitions === undefined) return UNAVAILABLE
  const name = body.definition ?? ports.defaultDefinition()
  if (name === undefined) return INVALID
  const creator = tenant()
  if (creator === undefined) return UNAVAILABLE
  const resolved = await definitions(name, creator)
  if (resolved === 'unavailable') return UNAVAILABLE
  if (resolved === undefined) return INVALID
  return resolved.type === 'master'
    ? { name, resolved }
    : { outcome: 'invalid', body: { definition: { reason: 'not-master' } } }
}

export async function createSession(
  ports: CreateSessionPorts,
  principal: Principal,
  body: Body<'create-session'>,
): Promise<Answer<'create-session'>> {
  const definition = await namedDefinition(ports, body, () => ports.factOf(principal)?.tenant)
  if ('outcome' in definition) return definition
  const { name, resolved } = definition
  const fact = ports.factOf(principal)
  if (fact === undefined) return UNAVAILABLE
  const starting = await startingWith(ports, { principal, tenant: fact.tenant }, resolved, body)
  if ('outcome' in starting) return starting
  const faces = ports.faces()
  if (faces === undefined) return UNAVAILABLE
  const tenantText = tenantTextOf(fact.tenant)
  const session = sessionIdentity(tenantText, body.createCallId) as SessionId
  const creation: SessionCreation = {
    definition: { name, candidate: resolved.candidate },
    execution: resolved.execution,
    purpose: body.purpose,
    modes: { kind: 'tenant-default', source: resolved.tenantDefaults },
    initial: null,
    entryContract: resolved.entryContract,
    ...starting,
  }
  const result = await commitCall(() =>
    faces.management.create({
      principal,
      tenant: fact.tenant,
      session,
      operation: createOperation(tenantText, body.createCallId),
      creation,
    }),
  )
  if (result === 'unknown') return { outcome: 'unknown' }
  if ('failure' in result) return refused('create-session', result.failure)
  return { outcome: 'succeeded', body: { session, recovered: result.ok.receipt.recovered } }
}

export async function queryCreateSession(
  ports: Pick<CreateSessionPorts, 'admit'>,
  login: LoginIdentity,
  body: Body<'query-create-session'>,
): Promise<Answer<'query-create-session'>> {
  const session = sessionIdentity(tenantTextOf(body.tenant), body.createCallId)
  const admitted = await ports.admit(login, body.tenant, session)
  if ('outcome' in admitted) return admitted
  const { access, tenantText, faces } = admitted
  const result = await readCall(() =>
    faces.work.queryOperation({
      ...access,
      operation: createOperation(tenantText, body.createCallId),
    }),
  )
  if (result === 'basis-unavailable') return UNAVAILABLE
  if ('failure' in result) return refused('query-create-session', result.failure)
  switch (result.ok.kind) {
    case 'committed':
      return { outcome: 'succeeded', body: { session: access.session } }
    case 'not-committed':
      return { outcome: 'denied' }
    case 'attempt-rejected':
    case 'unknown':
      return { outcome: 'unknown' }
  }
}

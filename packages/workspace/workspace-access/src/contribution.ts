import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import {
  workspaceCodec,
  type Access,
  type TenantId,
  type WorkspaceId,
} from '@omne-harness/legal-identity'
import {
  operationId,
  typeName,
  type Answer,
  type ClaimedInstance,
  type InstanceId,
  type InstanceView,
  type Json,
  type OperationId,
  type OperationKind,
  type RegisteredWorkspace,
  type WorkspaceSummary,
  type RulesReach,
} from '@omne-harness/workspace-contract'
import type {
  WorkspaceInstanceBody,
  WorkspaceProtocol,
  WorkspaceSummaryBody,
} from '@omne-harness/workspace-protocol'
import { createChangeHandlers } from './change-handlers.ts'
import { createConventionHandlers } from './convention-handlers.ts'
import { createCopyHandlers, createCopyObservation } from './copy-handlers.ts'
import { createFileHandlers } from './file-handlers.ts'
import { createFileObservation } from './observe-files.ts'
import type { WorkspaceFaces } from './ports.ts'
import { createWriteHandlers } from './write-handlers.ts'
import {
  DENIED,
  invalid,
  prepare,
  UNAVAILABLE,
  type Login,
  type WorkspaceContributionInput,
} from './prepare.ts'

type Handlers = AccessContribution<WorkspaceProtocol>['operations']
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })
const NOT_FOUND = { outcome: 'not-found', body: {} } as const
const NOT_COMMITTED = { outcome: 'not-committed', body: {} } as const

type ChangeBody = Readonly<{ tenant: TenantId; operation: string; workspace: string }>
type Named = Readonly<{ operation: OperationId; workspace: WorkspaceId }>

function registeredOf(value: RegisteredWorkspace) {
  const workspace = workspaceCodec.encode(value.workspace)
  if (!workspace.ok) throw new TypeError('workspace-access: the workspace identity was not minted')
  return { workspace: workspace.value, instance: value.instance, type: value.type }
}

function claimedOf({ workspace: claimed, instance, by }: ClaimedInstance) {
  const workspace = workspaceCodec.encode(claimed)
  if (!workspace.ok) throw new TypeError('workspace-access: the workspace identity was not minted')
  return { workspace: workspace.value, instance, by }
}

function summaryOf(summary: WorkspaceSummary): WorkspaceSummaryBody {
  const { workspace, type } = registeredOf({ ...summary, instance: '' as never })
  return { workspace, type, standing: summary.standing, rules: summary.rules }
}

function instanceOf({
  instance,
  address,
  copyOf,
  availability,
}: InstanceView): WorkspaceInstanceBody {
  return {
    instance,
    address,
    ...(copyOf !== null && { copyOf }),
    availability: availability.kind === 'unknown' ? { kind: 'unknown' } : availability,
  }
}

type Registration = Readonly<{ operation: string; address: string; type?: string }>

/** The body as the domain takes it. A name that is not one is refused before the domain is asked. */
function registrationOf(body: Registration) {
  const operation = operationId(body.operation)
  const type = body.type === undefined ? undefined : typeName(body.type)
  if (operation === null || type === null) return null
  return { operation, address: body.address, ...(type === undefined ? {} : { type }) }
}

/** What a commit answered, with the body its success carries. */
function committed<T, B>(answer: Answer<T>, body: (value: T) => B) {
  switch (answer.kind) {
    case 'done':
      return {
        outcome: answer.changed ? 'succeeded' : 'no-change',
        body: body(answer.value),
      } as const
    case 'not-permitted':
      return DENIED
    case 'not-performed':
      return {
        outcome: 'invalid',
        body: {
          reason: answer.reason,
          ...(answer.copies && { copies: answer.copies.map(each => ({ ...each })) }),
        },
      } as const
    case 'conflict':
      return { outcome: 'conflict', body: {} } as const
    case 'unavailable':
      return UNAVAILABLE
    case 'unknown':
      return UNKNOWN
  }
}

/** The commit and the query of a change, each over the first three steps. */
function changeHandlers(input: WorkspaceContributionInput) {
  /** A change names its workspace and itself. A text that is no workspace identity is no workspace. */
  const changed =
    <B extends ChangeBody, T, R>(
      run: (
        faces: WorkspaceFaces,
        caller: Access<unknown>,
        named: Named,
        body: B,
      ) => Promise<Answer<T>>,
      answered: (value: T) => R,
    ) =>
    async (call: { principal: Login }, body: B) => {
      const ready = await prepare(input, call.principal, body.tenant)
      if (ready.outcome !== null) return ready
      const operation = operationId(body.operation)
      if (operation === null) return invalid('invalid-request')
      const workspace = workspaceCodec.parse(body.workspace)
      if (!workspace.ok) return DENIED
      try {
        const named = { operation, workspace: workspace.value }
        return committed(await run(ready.faces, ready.caller, named, body), answered)
      } catch {
        return UNKNOWN
      }
    }

  const queried =
    <R>(kind: OperationKind, answered: (value: Json) => R) =>
    async (call: { principal: Login }, body: ChangeBody) => {
      const ready = await prepare(input, call.principal, body.tenant)
      if (ready.outcome !== null) return ready
      const operation = operationId(body.operation)
      if (operation === null) return NOT_COMMITTED
      try {
        const view = await ready.faces.governance.operation(ready.caller, operation)
        if (view.kind === 'not-permitted') return DENIED
        if (view.kind === 'unavailable') return UNAVAILABLE
        const done = view.kind === 'recorded' && view.operation === kind
        return done
          ? ({ outcome: 'succeeded', body: answered(view.value) } as const)
          : NOT_COMMITTED
      } catch {
        return UNAVAILABLE
      }
    }
  return { changed, queried }
}

/** What changes how tenants are related to a workspace, and the question after each. */
function createRelationHandlers(input: WorkspaceContributionInput) {
  const { changed, queried } = changeHandlers(input)
  const nothing = () => ({})
  const onTarget = (method: 'grantParticipation' | 'grantAdmin' | 'revokeAdmin' | 'remove') =>
    changed(
      (faces, caller, named, body: ChangeBody & { target: TenantId }) =>
        faces.governance[method](caller, { ...named, target: body.target }),
      nothing,
    )
  const leave = changed((faces, caller, named) => faces.governance.leave(caller, named), nothing)
  const setRulesReach = changed(
    (faces, caller, named, body: ChangeBody & { rules: RulesReach }) =>
      faces.governance.setRulesReach(caller, { ...named, rules: body.rules }),
    nothing,
  )
  const destroy = changed(
    (faces, caller, named) => faces.governance.destroy(caller, named),
    nothing,
  )
  return {
    'grant-participation': onTarget('grantParticipation'),
    'query-grant-participation': queried('grant-participation', nothing),
    'grant-admin': onTarget('grantAdmin'),
    'query-grant-admin': queried('grant-admin', nothing),
    'revoke-admin': onTarget('revokeAdmin'),
    'query-revoke-admin': queried('revoke-admin', nothing),
    remove: onTarget('remove'),
    'query-remove': queried('remove', nothing),
    leave,
    'query-leave': queried('leave', nothing),
    'set-rules-reach': setRulesReach,
    'query-set-rules-reach': queried('set-rules-reach', nothing),
    destroy,
    'query-destroy': queried('destroy', nothing),
  } satisfies Partial<Handlers>
}

export function createWorkspaceContribution(
  input: WorkspaceContributionInput,
): Omit<AccessContribution<WorkspaceProtocol>, 'protocol'> {
  const register: Handlers['register'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    const registration = registrationOf(body)
    if (registration === null) return invalid('invalid-request')
    try {
      const answer = await ready.faces.governance.register(ready.caller, registration)
      return committed(answer, registeredOf)
    } catch {
      return UNKNOWN
    }
  }

  const queryRegister: Handlers['query-register'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    const registration = registrationOf(body)
    if (registration === null) return NOT_COMMITTED
    try {
      const view = await ready.faces.governance.operation(ready.caller, registration.operation)
      if (view.kind === 'not-permitted') return DENIED
      if (view.kind === 'unavailable') return UNAVAILABLE
      if (view.kind !== 'recorded' || view.operation !== 'register') return NOT_COMMITTED
      const { workspace, instance, type } = view.value as Record<string, string>
      return {
        outcome: 'succeeded',
        body: { workspace: workspace!, instance: instance!, type: type! },
      }
    } catch {
      return UNAVAILABLE
    }
  }

  const list: Handlers['list'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    try {
      const read = await ready.faces.catalog.list(ready.caller)
      if (read.kind === 'unavailable') return UNAVAILABLE
      return { outcome: 'succeeded', body: { workspaces: read.value.map(summaryOf) } }
    } catch {
      return UNAVAILABLE
    }
  }

  const describe: Handlers['describe'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    const workspace = workspaceCodec.parse(body.workspace)
    if (!workspace.ok) return NOT_FOUND
    try {
      const read = await ready.faces.catalog.describe(ready.caller, workspace.value)
      if (read.kind === 'not-permitted') return NOT_FOUND
      if (read.kind === 'unavailable') return UNAVAILABLE
      const { instances, ...summary } = read.value
      return {
        outcome: 'succeeded',
        body: { ...summaryOf(summary), instances: instances.map(instanceOf) },
      }
    } catch {
      return UNAVAILABLE
    }
  }

  const { changed, queried } = changeHandlers(input)
  const nothing = () => ({})
  const instanceOfValue = (value: Json) => ({ instance: (value as { instance: string }).instance })

  const associate = changed(
    (faces, caller, named, body: ChangeBody & { address: string }) =>
      faces.instances.associate(caller, { ...named, address: body.address }),
    ({ instance }) => ({ instance: instance as string }),
  )
  const claim: Handlers['claim'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    const operation = operationId(body.operation)
    if (operation === null) return invalid('invalid-request')
    try {
      const { address } = body
      const answer = await ready.faces.instances.claim(ready.caller, {
        operation,
        address,
        register: true,
      })
      return committed(answer, claimedOf)
    } catch {
      return UNKNOWN
    }
  }
  /** An instance text that is none is refused by the domain as an instance that is not there. */
  const dissociate = changed(
    (faces, caller, named, body: ChangeBody & { instance: string }) =>
      faces.instances.dissociate(caller, { ...named, instance: body.instance as InstanceId }),
    nothing,
  )

  return {
    operations: {
      register,
      'query-register': queryRegister,
      list,
      describe,
      claim,
      associate,
      'query-associate': queried('associate', instanceOfValue),
      dissociate,
      'query-dissociate': queried('dissociate', nothing),
      ...createRelationHandlers(input),
      ...createFileHandlers(input),
      ...createWriteHandlers(input),
      ...createChangeHandlers(input),
      ...createConventionHandlers(input),
      ...createCopyHandlers(input),
    },
    observations: {
      'observe-files': createFileObservation(input),
      'observe-copies': createCopyObservation(input),
    },
  }
}

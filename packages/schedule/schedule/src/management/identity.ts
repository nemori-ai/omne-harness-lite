import {
  createScheduleOperationIntent,
  fingerprintScheduleOperation,
  scheduleAuthorIdentity,
  type ScheduleCallContext,
  type ScheduleCommand,
  type ScheduleCreateRequest,
} from '@omne-harness/schedule-contract'
import type {
  ManagementDecisionInput,
  ManagementRequest,
  ManagementSubscription,
  RecoveryScope,
} from './types.ts'
import { createScheduleManagementOperationRef, managementValueEqual } from './references.ts'

export function recoveryScopeMatchesContext(
  scope: RecoveryScope,
  context: ScheduleCallContext,
): boolean {
  return managementValueEqual(scope, {
    owner: context.owner,
    principalRef: context.principalRef,
    actor: context.actor,
    originatingSessionRef: context.originatingSessionRef,
  })
}

/** What the identity of an operation is made from: the request as asked, without what was derived from it. */
export type ManagementAsked =
  | Readonly<{ kind: 'create'; input: ScheduleCreateRequest }>
  | Readonly<{ kind: 'execute'; input: ScheduleCommand }>
  | ManagementSubscription['asked']

export function askedOf(request: ManagementRequest): ManagementAsked {
  if (request.subscription !== null) return request.subscription.asked
  return request.kind === 'create'
    ? { kind: 'create', input: request.input }
    : { kind: 'execute', input: request.input }
}

export function createScheduleManagementIdentity(
  scope: RecoveryScope,
  request: ManagementRequest | ManagementAsked,
) {
  const asked = 'subscription' in request ? askedOf(request) : request
  const intent = { ...asked, owner: scope.owner }
  const { address } = createScheduleOperationIntent(intent)
  return {
    scope,
    address,
    fingerprint: fingerprintScheduleOperation(intent),
    operationRef: createScheduleManagementOperationRef(scope, address),
  }
}

export function decisionIdentityMatches(input: ManagementDecisionInput): boolean {
  const { operation, access, current, request } = input
  if (!managementValueEqual(operation, createScheduleManagementIdentity(operation.scope, request)))
    return false
  if (!managementValueEqual(operation.scope, access.authority.scope)) return false
  if (
    current !== null &&
    (!managementValueEqual(current.view.owner, operation.scope.owner) ||
      request.kind !== 'execute' ||
      current.view.scheduleId !== request.input.scheduleId)
  )
    return false
  const author = access.authority.authorOnCreate
  const scope = operation.scope
  if (author.kind === 'system') {
    if (scope.actor.kind !== 'system' || author.principalRef !== scope.principalRef) return false
  } else {
    if (author.kind !== scope.actor.kind || author.actorRef !== scope.actor.actorRef) return false
    if (author.kind === 'agent' && author.originatingSessionRef !== scope.originatingSessionRef)
      return false
    if (author.kind === 'human' && scope.originatingSessionRef !== null) return false
  }
  if (
    access.authority.role === 'author' &&
    current !== null &&
    !managementValueEqual(
      scheduleAuthorIdentity(current.view.author),
      scheduleAuthorIdentity(author),
    )
  )
    return false
  return true
}

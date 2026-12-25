import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { tenantEquals } from '@omne-harness/legal-identity'
import {
  commandDigest,
  type SessionAccessDecision,
  type SessionAccessRequest,
  type SessionCheckedAccess,
  type SessionDelegatedTransactions,
  type SessionAccessCheck,
  type SessionFailure,
  type SessionTransactionPort,
  type WorkSnapshot,
  type WorkReadAccess,
} from '@omne-harness/session-contract'
import { denied, guarded, messageOf, OWNERS, unavailable } from './failures.ts'

type Qualifying<P> = Readonly<{
  accessCheck: SessionAccessCheck<P>
  transactions: SessionDelegatedTransactions<P>
}>

function permissionBindingHolds<P>(
  request: SessionAccessRequest<P>,
  decision: Extract<SessionAccessDecision, { kind: 'allowed' }>,
): boolean {
  if (
    request.operation !== 'change' ||
    request.target.command.input.declaration.kind !== 'permission-assignment'
  )
    return true
  const qualification = decision.writeQualification
  const command = request.target.command
  return (
    qualification !== undefined &&
    tenantEquals(qualification.tenant, request.access.tenant) &&
    qualification.session === command.input.session &&
    qualification.operation === command.input.operation &&
    qualification.commandDigest === commandDigest(command) &&
    qualification.permissionRevision ===
      request.target.command.input.declaration.expectedRevision &&
    qualification.principalRef.length > 0
  )
}

// What a view is bound to: the request, the evidence and whatever else the decision named.
function checkedOf<P>(
  request: SessionAccessRequest<P>,
  decision: Extract<SessionAccessDecision, { kind: 'allowed' }>,
): SessionCheckedAccess<P> {
  const { evidence, writeQualification, subject } = decision
  return {
    request,
    evidence,
    ...(writeQualification === undefined ? {} : { writeQualification }),
    ...(subject === undefined ? {} : { subject }),
  }
}

export async function qualify<P>(
  dependencies: Qualifying<P>,
  request: SessionAccessRequest<P>,
): Promise<Outcome<SessionTransactionPort<P>, SessionFailure>> {
  let decision: SessionAccessDecision
  try {
    decision = await dependencies.accessCheck.check(request)
  } catch (error) {
    return fail(
      unavailable(
        OWNERS.accessCheck,
        `the access check threw for ${request.operation}: ${messageOf(error)}`,
      ),
    )
  }
  switch (decision.kind) {
    case 'denied':
      return fail(denied(request.operation))
    case 'unavailable':
      return fail(
        unavailable(
          OWNERS.accessCheck,
          `the access check is unavailable for ${request.operation}: ${decision.diagnostic}`,
        ),
      )
    case 'allowed':
      try {
        if (!permissionBindingHolds(request, decision)) return fail(denied(request.operation))
        return succeed(dependencies.transactions.bind(checkedOf(request, decision)))
      } catch (error) {
        return fail(unavailable(OWNERS.delegated, `bind threw: ${messageOf(error)}`))
      }
    default: {
      const exhaustive: never = decision
      return exhaustive
    }
  }
}

export async function readSnapshot<P>(
  view: SessionTransactionPort<P>,
  access: WorkReadAccess<P>,
  action: string,
): Promise<Outcome<WorkSnapshot, SessionFailure>> {
  const read = await guarded(OWNERS.delegated, 'readWork', () => view.readWork(access))
  if ('failure' in read)
    return read.failure.kind === 'denied' ? fail(denied(action)) : fail(read.failure)
  if (!tenantEquals(read.ok.tenant, access.tenant) || read.ok.session !== access.session)
    return fail(denied(action))
  return read
}

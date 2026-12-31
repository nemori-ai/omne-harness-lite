import type { SessionInquiryView } from '@omne-harness/session-adapters'
import { matchesCapturedInquiry } from './permission-inquiry.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { canonicalText } from '@omne-harness/authorization'
import { canonicalDigest } from '@omne-harness/tool/digest'
import type { DomainRef, SessionDomainLookup, SqlStorage } from '@omne-harness/sql-contract'
import type { AuthorizationConsumer } from '@omne-harness/session-contract'
import {
  decodeSessionPermissionCurrent,
  decodeSessionPermissionRead,
  SESSION_PERMISSION_CURRENT_HANDLER,
  type SessionAuthorizations,
  type SessionPermissionCurrent,
  type SessionPermissionCurrentRead,
} from '@omne-harness/session-storage-sql/participants'
import {
  onlyProhibits,
  PermissionSourceSchema,
  type PermissionBasisRequest,
  type PermissionDefinition,
  type PermissionSource,
} from '@omne-harness/permissions'

export const sessionPermissionObservationSchema = z.json().transform((value, ctx) => {
  const parsed = decodeSessionPermissionCurrent(value)
  if (parsed !== 'malformed' && parsed.kind === 'current') return parsed
  ctx.addIssue({ code: 'custom', message: 'A current Session permission observation is required' })
  return z.NEVER
})

const sessionPermissionReadSchema = z.json().transform((value, ctx) => {
  const parsed = decodeSessionPermissionRead(value)
  if (parsed !== 'malformed' && parsed.kind === 'current') return parsed
  ctx.addIssue({ code: 'custom', message: 'A current Session permission read is required' })
  return z.NEVER
})

/** A null consumer reads no once authorization: the gate's rows alone, the same for every action. */
export type SessionPermissionCaptureReader = (
  request: PermissionBasisRequest,
  consumer: AuthorizationConsumer | null,
) => Promise<SessionPermissionCurrentRead | Readonly<{ kind: 'not-ready' }> | undefined>
/** The session's permission row, and apart from it the authorizations in force where the action is taken. */
export type BoundSessionPermission = Readonly<{
  current: SessionPermissionCurrent
  authorizations: SessionAuthorizations
  consumer: AuthorizationConsumer | null
}>

/** The rows are the session's own: they are read in the domain of that session, which the tenant's domain only names. */
export async function readSessionPermissionForCapture(
  storage: SqlStorage,
  own: DomainRef,
  sessions: SessionDomainLookup | undefined,
  request: PermissionBasisRequest,
  consumer: AuthorizationConsumer | null,
): ReturnType<SessionPermissionCaptureReader> {
  const { scope, capabilityId, enforcementKey } = request
  if (
    sessions === undefined ||
    scope.sessionId === null ||
    own.scope.kind !== 'tenant' ||
    own.scope.tenant !== scope.tenantId
  )
    return undefined
  const found = await sessions.lookup({ tenant: scope.tenantId, session: scope.sessionId })
  if (found.kind !== 'ready') return undefined
  const read = await storage.read({
    domain: found.domain,
    handler: SESSION_PERMISSION_CURRENT_HANDLER,
    protocol: '1',
    requestKey: randomUUID(),
    input: {
      tenant: scope.tenantId,
      session: scope.sessionId,
      capabilityId,
      enforcementKey,
      consumer,
      ...(request.target === undefined ? {} : { target: request.target }),
    },
  })
  if (read.kind !== 'read') return undefined
  const parsed = decodeSessionPermissionRead(read.output)
  return parsed === 'malformed' ? undefined : parsed
}

/** Whether the row read now is the one observed before: its revision and its source say so. */
export function sameObservation(
  now: Pick<SessionPermissionCurrent, 'revision' | 'source'>,
  observed: Pick<SessionPermissionCurrent, 'revision' | 'source'>,
): boolean {
  return (
    now.revision === observed.revision &&
    canonicalText(now.source) === canonicalText(observed.source)
  )
}

export function matchesSessionPermission(
  current: SessionPermissionCurrent,
  request: PermissionBasisRequest,
): boolean {
  return (
    current.tenant === request.scope.tenantId &&
    current.session === request.scope.sessionId &&
    current.capabilityId === request.capabilityId &&
    current.enforcementKey === request.enforcementKey
  )
}

export async function readBoundSessionPermission(
  reader: SessionPermissionCaptureReader,
  request: PermissionBasisRequest,
  inquiry: SessionInquiryView | null,
  consumer: AuthorizationConsumer | null,
): Promise<BoundSessionPermission | undefined> {
  const parsed = sessionPermissionReadSchema.safeParse(await reader(request, consumer))
  if (!parsed.success) return undefined
  const { authorizations, ...current } = parsed.data
  if (!matchesSessionPermission(current, request)) return undefined
  return matchesCapturedInquiry(inquiry, current)
    ? { current, authorizations, consumer }
    : undefined
}

/** A rule of a stale definition is an unknown layer, and must not erase a prohibition from another one; one that is itself only prohibitions still prohibits. */
export function sessionPermissionSource(
  current: SessionPermissionCurrent,
  request: PermissionBasisRequest,
  definition: PermissionDefinition,
): PermissionSource | undefined {
  if (!matchesSessionPermission(current, request)) return undefined
  const { assignment } = current
  const revision = canonicalDigest({ revision: current.revision, source: current.source })
  if (assignment === null) return { kind: 'absent', revision }
  const sourceRef = canonicalDigest({
    owner: 'session.permission-current',
    tenant: current.tenant,
    session: current.session,
    capabilityId: current.capabilityId,
    enforcementKey: current.enforcementKey,
  })
  const isCurrent = canonicalText(assignment.definition) === canonicalText(request.definition)
  const { rule } = assignment
  const stillProhibits =
    onlyProhibits(null, rule, definition) &&
    (rule.targets === undefined || definition.targeted === true)
  if (!definition.assignmentLayers.includes('session') || !(isCurrent || stillProhibits))
    return { kind: 'unavailable', sourceRef }
  return PermissionSourceSchema.parse({
    kind: 'available',
    sourceRef,
    revision,
    scope: request.scope,
    definition: request.definition,
    rule,
  })
}

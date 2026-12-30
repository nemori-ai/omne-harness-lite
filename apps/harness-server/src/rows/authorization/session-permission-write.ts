import { createHash } from 'node:crypto'
import { canonicalText } from '@omne-harness/authorization'
import {
  accountEquals,
  loginStateCodec,
  type LoginStateId,
  type AccountId,
} from '@omne-harness/legal-identity'
import {
  standingPrincipalRef,
  type ActingForTenantPrincipal,
  type IdentityGovernance,
} from '@omne-harness/identity'
import {
  commandDigest,
  type DurableEvidence,
  type SessionAccessDecision,
  type SessionCommand,
  type SessionPermissionWriteQualification,
} from '@omne-harness/session-contract'
import { LOGIN_WORK_OWNER, SESSION_WORK_OWNER } from './principals.ts'

export const SESSION_PERMISSION_OWN_LOGIN_POLICY: DurableEvidence = Object.freeze({
  owner: 'authorization',
  record: 'session.permission-own-login',
  revision: '1',
  digest: `sha256:${createHash('sha256').update('authorization/session.permission-own-login/1').digest('hex')}`,
})

/** The person’s answer on a release card: a write that only prohibits stands on it, by the session’s own work. */
export const SESSION_PERMISSION_CARD_ANSWER_POLICY: DurableEvidence = Object.freeze({
  owner: 'authorization',
  record: 'session.permission-card-answer',
  revision: '1',
  digest: `sha256:${createHash('sha256').update('authorization/session.permission-card-answer/1').digest('hex')}`,
})

export type SessionPermissionLogin = Pick<IdentityGovernance, 'queryCurrentTenant'>
export type PreparedPermissionWrite = Readonly<{
  /** Null: it stands on the answer of a card, not on a login. */
  login: LoginStateId | null
  qualification: SessionPermissionWriteQualification
}>
type AssignmentChange = Extract<SessionCommand, { kind: 'change' }>
type Assignment = Extract<
  AssignmentChange['input']['declaration'],
  { kind: 'permission-assignment' }
>

function qualificationOf(
  command: AssignmentChange,
  { expectedRevision }: Assignment,
  principal: ActingForTenantPrincipal,
  policy: DurableEvidence,
): SessionPermissionWriteQualification | null {
  if (!/^(0|[1-9][0-9]*)$/.test(expectedRevision)) return null
  return Object.freeze({
    tenant: command.input.tenant,
    session: command.input.session,
    operation: command.input.operation,
    commandDigest: commandDigest(command),
    permissionRevision: expectedRevision,
    principalRef: standingPrincipalRef(principal),
    policy,
  })
}

/** The write a card's answer asks for: a session's own work makes it, and the answer is read back before it stands. */
export function prepareCardPermissionWrite(
  command: AssignmentChange,
  principal: ActingForTenantPrincipal,
): PreparedPermissionWrite | null {
  const { declaration } = command.input
  if (
    declaration.kind !== 'permission-assignment' ||
    declaration.answer === undefined ||
    principal.work.owner !== SESSION_WORK_OWNER
  )
    return null
  const policy = SESSION_PERMISSION_CARD_ANSWER_POLICY
  const qualification = qualificationOf(command, declaration, principal, policy)
  return qualification === null ? null : Object.freeze({ login: null, qualification })
}

/** Freezes the original binding before admission or login reads can yield. */
export function preparePermissionWrite(
  command: SessionCommand,
  principal: ActingForTenantPrincipal,
): PreparedPermissionWrite | null {
  if (command.kind !== 'change' || command.input.declaration.kind !== 'permission-assignment')
    return null
  const declaration = command.input.declaration
  const policy = SESSION_PERMISSION_OWN_LOGIN_POLICY
  if (
    principal.work.owner !== LOGIN_WORK_OWNER ||
    declaration.answer !== undefined ||
    canonicalText(declaration.authorization) !== canonicalText(policy)
  )
    return null
  const login = loginStateCodec.parse(principal.work.work)
  if (!login.ok) return null
  const qualification = qualificationOf(command, declaration, principal, policy)
  return qualification === null ? null : Object.freeze({ login: login.value, qualification })
}

type LoginDecision =
  | Readonly<{ kind: 'current' }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

async function currentLogin(
  login: LoginStateId,
  account: AccountId,
  source: SessionPermissionLogin | undefined,
): Promise<LoginDecision> {
  if (source === undefined)
    return {
      kind: 'unavailable',
      diagnostic: 'the Session permission login source is not installed',
    }
  try {
    const current = await source.queryCurrentTenant({ login })
    switch (current.kind) {
      case 'denied':
        return { kind: 'denied' }
      case 'succeeded':
        return accountEquals(current.tenant.account, account)
          ? { kind: 'current' }
          : { kind: 'denied' }
      default:
        return {
          kind: 'unavailable',
          diagnostic: 'the Session permission login source is unavailable',
        }
    }
  } catch {
    return { kind: 'unavailable', diagnostic: 'the Session permission login source is unavailable' }
  }
}

export function recheckSessionPermissionLogin(
  principal: ActingForTenantPrincipal,
  source: SessionPermissionLogin | undefined,
): Promise<LoginDecision> {
  const login = loginStateCodec.parse(principal.work.work)
  if (principal.work.owner !== LOGIN_WORK_OWNER || !login.ok)
    return Promise.resolve({ kind: 'denied' })
  return currentLogin(login.value, principal.tenant.account, source)
}

export async function qualifyPermissionWrite(
  prepared: PreparedPermissionWrite,
  evidence: DurableEvidence,
  login: SessionPermissionLogin,
): Promise<SessionAccessDecision> {
  const current =
    prepared.login === null
      ? ({ kind: 'current' } as const)
      : await currentLogin(prepared.login, prepared.qualification.tenant.account, login)
  return current.kind === 'current'
    ? Object.freeze({ kind: 'allowed', evidence, writeQualification: prepared.qualification })
    : current
}

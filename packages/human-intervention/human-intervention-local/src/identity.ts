import {
  isQualification,
  standingPrincipalRef,
  type ActingForTenantPrincipal,
  type PrincipalVerifier,
  type Qualification,
  type StandingBinding,
  type StandingReservation,
  type StandingReservations,
  type TenantStandingSource,
} from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  HITL_COMMAND_MAX_BYTES,
  HitlIdentifierSchema,
  TenantRefSchema,
  type HitlReadFailure,
  type OperationRef,
} from '@omne-harness/human-intervention'
import {
  commitAnswer,
  requestIsRefused,
  type CommitResultV2,
  type FactCommandV2,
} from '@omne-harness/sql-contract'
import { canonical, digest, operationKey } from './encoding.ts'
import { IndependentCommandSchema, type IndependentCommand } from './independent-schema.ts'
import { independentControlCommands } from './commands.ts'
import { createHitlSqlOperations, type HitlSqlOperationInspection } from './operations.ts'
import {
  createHitlSqlTerminals,
  storageUnavailable,
  type HitlSqlTerminalOptions,
} from './terminals.ts'
import { HitlSqlBindingSchema, type HitlSqlBinding } from './terminal-schema.ts'

export type IdentityHitlCommand = Exclude<IndependentCommand, { kind: 'prepare' }>
export type IdentityHitlOptions = HitlSqlTerminalOptions &
  Readonly<{
    identity: Readonly<{
      verifier: PrincipalVerifier
      standing: TenantStandingSource
      reservations: StandingReservations
    }>
    destination: string
    required: readonly Qualification[]
  }>
export type HitlQualification =
  | Readonly<{
      kind: 'qualified'
      principal: ActingForTenantPrincipal
      actorRef: string
      tenantRef: OperationRef['tenantRef']
    }>
  | HitlReadFailure

type WriteResult =
  | Extract<HitlSqlOperationInspection, { kind: 'committed' }>['result']
  | Exclude<HitlSqlOperationInspection, { kind: 'committed' | 'not-committed' }>

function operation(input: IdentityHitlCommand): OperationRef {
  return input.kind === 'request' ? input.input.command.operation : input.command.operation
}
/** What came of a command the storage took: while that cannot be read, nobody knows, which is not the same as not made. */
function sentOutcome(found: HitlSqlOperationInspection, operationRef: OperationRef): WriteResult {
  switch (found.kind) {
    case 'committed':
      return found.result
    case 'unavailable':
      return { kind: 'unknown', operationRef }
    case 'not-committed':
      return { kind: 'conflict', operationRef: found.operationRef, reason: 'operation-sealed' }
    default:
      return found
  }
}
function guardRejected(
  result: CommitResultV2,
  guards: readonly FactCommandV2[],
  operationRef: OperationRef,
): WriteResult | undefined {
  if (result.kind !== 'rolled_back') return undefined
  const stopping = result.responses[result.responses.length - 1]
  return stopping?.reply.kind === 'conflict' &&
    guards.some(guard => guard.participant === stopping.participant)
    ? { kind: 'conflict', operationRef, reason: 'guard-rejected' }
    : undefined
}
type HitlSqlOperations = ReturnType<typeof createHitlSqlOperations>
type UntakenCommand = Readonly<{ said: string; comesAgain: boolean }>
/** A command the storage refused before it took it: nothing of it was written. */
function untakenCommand(result: CommitResultV2): UntakenCommand | undefined {
  const answer = commitAnswer(result)
  return answer.kind === 'not-done' && answer.reason !== 'identity_conflict'
    ? { said: answer.said, comesAgain: !requestIsRefused(answer.reason) }
    : undefined
}
function tenantReference(principal: ActingForTenantPrincipal, options: IdentityHitlOptions) {
  const encoded = tenantCodec.encode(principal.tenant)
  return encoded.ok &&
    options.domain.scope.kind === 'tenant' &&
    encoded.value === options.domain.scope.tenant
    ? encoded.value
    : undefined
}
function qualification(options: IdentityHitlOptions) {
  return async (principal: ActingForTenantPrincipal): Promise<HitlQualification> => {
    try {
      const verified = await options.identity.verifier.verify(principal)
      if (verified.kind === 'unavailable')
        return { kind: 'unavailable', reason: 'identity-verifier' }
      if (verified.kind !== 'verified' || verified.principal.kind !== 'acting-for-tenant')
        return { kind: 'denied', reason: 'principal' }
      const tenantRef = tenantReference(verified.principal, options)
      if (!tenantRef) return { kind: 'denied', reason: 'tenant' }
      const standing = await options.identity.standing.read({ tenant: verified.principal.tenant })
      if (standing.kind === 'unavailable')
        return { kind: 'unavailable', reason: 'identity-standing' }
      if (
        standing.kind !== 'member' ||
        options.required.some(item => !standing.qualifications.includes(item))
      )
        return { kind: 'denied', reason: 'qualification' }
      return {
        kind: 'qualified',
        principal: verified.principal,
        tenantRef: TenantRefSchema.parse(tenantRef),
        actorRef: standingPrincipalRef(verified.principal),
      }
    } catch {
      return { kind: 'unavailable', reason: 'identity-read' }
    }
  }
}

async function commitHeld(
  {
    options,
    operations,
  }: Readonly<{ options: IdentityHitlOptions; operations: HitlSqlOperations }>,
  command: IdentityHitlCommand,
  binding: HitlSqlBinding,
  reservation: StandingReservation,
  guards: readonly FactCommandV2[],
): Promise<WriteResult> {
  const { operationRef } = binding
  let committed: CommitResultV2
  let untaken: UntakenCommand | undefined
  try {
    committed = await options.storage.commit({
      identity: {
        ...options.domain,
        operation: 'hitl.command',
        protocolVersion: '2',
        operationKey: operationKey(operationRef),
      },
      combinationVersion: options.combinationVersion,
      manifestDigest: options.manifestDigest,
      commands: [...independentControlCommands(command), ...guards],
    })
    untaken = untakenCommand(committed)
  } finally {
    // Settling seals the command for good: one the storage may still take keeps its reservation.
    if (!untaken?.comesAgain) await options.identity.reservations.settle(reservation)
  }
  if (untaken !== undefined) return storageUnavailable(untaken.said)
  return (
    guardRejected(committed, guards, operationRef) ??
    sentOutcome(await operations.inspect(binding), operationRef)
  )
}

export function createIdentityQualifiedHitl(input: IdentityHitlOptions) {
  const required = [...new Set(input.required)]
  if (!required.every(isQualification)) throw new TypeError('Unknown Identity qualification')
  const options = { ...input, required, destination: HitlIdentifierSchema.parse(input.destination) }
  const terminals = createHitlSqlTerminals(options)
  const operations = createHitlSqlOperations(options)
  const qualify = qualification(options)
  const active = new Set<Promise<unknown>>()
  let closing = false
  let closed: Promise<void> | undefined
  function track<T>(run: () => Promise<T>): Promise<T> {
    const promise = Promise.resolve().then(run)
    active.add(promise)
    void promise.then(
      () => active.delete(promise),
      () => active.delete(promise),
    )
    return promise
  }
  async function authorize(
    principal: ActingForTenantPrincipal,
    ref: OperationRef,
  ): Promise<HitlQualification> {
    const qualified = await qualify(principal)
    if (qualified.kind !== 'qualified') return qualified
    if (qualified.actorRef !== ref.actorRef || qualified.tenantRef !== ref.tenantRef)
      return { kind: 'denied', reason: 'operation-owner' }
    return qualified
  }
  async function execute(
    principal: ActingForTenantPrincipal,
    command: IdentityHitlCommand,
    guards: readonly FactCommandV2[],
  ): Promise<WriteResult> {
    const operationRef = operation(command)
    const authorized = await authorize(principal, operationRef)
    if (authorized.kind !== 'qualified') return authorized
    const binding = {
      operationRef,
      inputDigest: digest(command.kind === 'request' ? command.input : command),
    }
    const terminal = await terminals.inspect(binding)
    if (terminal.kind === 'conflict')
      return { kind: 'conflict', operationRef, reason: 'operation-binding' }
    if (terminal.kind === 'unavailable') return terminal
    if (terminal.kind === 'terminal')
      return sentOutcome(await operations.inspect(binding), operationRef)
    return reserveAndCommit(command, binding, authorized.principal, guards)
  }
  async function reserveAndCommit(
    command: IdentityHitlCommand,
    binding: HitlSqlBinding,
    principal: ActingForTenantPrincipal,
    guards: readonly FactCommandV2[],
  ): Promise<WriteResult> {
    const operationRef = binding.operationRef
    const standing: StandingBinding = {
      version: 'standing/1',
      owner: 'human-intervention',
      operationId: operationRef.operationId,
      principalRef: operationRef.actorRef,
      destination: options.destination,
      scopeRef: operationRef.tenantRef,
      targetRef: canonical(operationRef),
      inputDigest: binding.inputDigest,
    }
    const reservation = await options.identity.reservations.reserve({
      principal,
      binding: standing,
      required,
    })
    switch (reservation.kind) {
      case 'denied':
        return { kind: 'denied', reason: 'qualification' }
      case 'blocked':
        return { kind: 'conflict', operationRef, reason: 'qualification-changing' }
      case 'operation-conflict':
        return { kind: 'conflict', operationRef, reason: 'operation-binding' }
      case 'unavailable':
        return { kind: 'unavailable', reason: `identity: ${reservation.diagnostic}` }
      case 'terminal':
        return sentOutcome(await operations.inspect(binding), operationRef)
      case 'held':
        return commitHeld(
          { options, operations },
          command,
          binding,
          reservation.reservation,
          guards,
        )
    }
  }
  return {
    qualify(principal: ActingForTenantPrincipal): Promise<HitlQualification> {
      return closing
        ? Promise.resolve({ kind: 'unavailable', reason: 'closing' })
        : track(() => qualify(principal))
    },
    execute(
      principal: ActingForTenantPrincipal,
      input: IdentityHitlCommand,
      guards: readonly FactCommandV2[] = [],
    ): Promise<WriteResult> {
      if (closing) return Promise.resolve({ kind: 'unavailable', reason: 'closing' })
      let parsed
      try {
        const payload = input.kind === 'request' ? input.input.command : input.command
        if (Buffer.byteLength(canonical(payload), 'utf8') > HITL_COMMAND_MAX_BYTES)
          return Promise.resolve({
            kind: 'limited',
            resource: 'command-bytes',
            limit: HITL_COMMAND_MAX_BYTES,
          })
        parsed = IndependentCommandSchema.safeParse(input)
      } catch {
        return Promise.resolve({ kind: 'invalid-input', reason: 'command' })
      }
      if (!parsed.success || parsed.data.kind === 'prepare')
        return Promise.resolve({ kind: 'invalid-input', reason: 'command' })
      const command = parsed.data
      return track(() =>
        execute(principal, command, guards).catch((): WriteResult => ({
          kind: 'unknown',
          operationRef: operation(command),
        })),
      )
    },
    inspect(
      principal: ActingForTenantPrincipal,
      input: HitlSqlBinding,
    ): Promise<HitlSqlOperationInspection> {
      if (closing) return Promise.resolve({ kind: 'unavailable', reason: 'closing' })
      const parsed = HitlSqlBindingSchema.safeParse(input)
      if (!parsed.success)
        return Promise.resolve({ kind: 'invalid-input', reason: 'operation-binding' })
      return track(() =>
        authorize(principal, parsed.data.operationRef).then(authorized =>
          authorized.kind === 'qualified' ? operations.inspect(parsed.data) : authorized,
        ),
      )
    },
    close() {
      closing = true
      return (closed ??= Promise.allSettled(active).then(() => undefined))
    },
  }
}

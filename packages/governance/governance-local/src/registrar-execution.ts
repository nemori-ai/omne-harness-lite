import type { CommitRequestV2, FactCommandV2 } from '@omne-harness/sql-contract'
import type {
  GovernanceDefinitionBundle,
  GovernanceDefinitionSource,
} from '@omne-harness/governance-contract'
import {
  MUTATION_PLANNER,
  ADOPTION_PLANNER,
  METADATA_PLANNER,
  controlRequestSchema,
} from './activation-schema.ts'
import { GOVERNANCE_OWNER } from './migration.ts'
import type { GovernanceAdmission } from './admission.ts'
import type { SqlOperationCoordinator } from './sql-coordinator.ts'
import { resolveDefinition } from './definition-source.ts'
import { canonical, digest, equal, json, operationIdentity } from './encoding.ts'
import {
  requestSchema,
  executionSchema,
  type GovernanceRequest,
  type Execution,
  type OperationRecord,
  type PublicOperationBinding as OperationBinding,
} from './operation-schema.ts'
import { qualificationsSchema } from './standing-schema.ts'

export type CommandRequest = GovernanceRequest
export type AdoptionProjection = (
  input: Readonly<{
    binding: OperationBinding
    epoch: string
    command: Extract<GovernanceRequest, { owner: 'adopt' }>['command']
  }>,
) => readonly FactCommandV2[]
export type Admitted = Extract<
  Awaited<ReturnType<GovernanceAdmission['check']>>,
  { kind: 'admitted' }
>
export type MutationCombination = Omit<Execution, 'authority'>
export const mutationCombinationSchema = executionSchema.omit({ authority: true })

export function captureCommand(input: CommandRequest) {
  try {
    if (Buffer.byteLength(canonical(input)) > 1024 * 1024)
      return { kind: 'limited' as const, resource: 'command-bytes' }
    const parsed = requestSchema.safeParse(input)
    if (parsed.success) {
      if (equal(input, parsed.data)) return { kind: 'captured' as const, request: parsed.data }
    } else {
      const issues = parsed.error.issues.filter(each =>
        equal(each.path, ['command', 'declarations']),
      )
      // The count is told before the identities: a repeat among too many declarations is still too many.
      if (issues.length > 0)
        return {
          kind: 'invalid-input' as const,
          field: 'declarations',
          reason: issues.every(each => each.code === 'custom') ? 'identity-repeated' : 'count',
        }
    }
  } catch {}
  return { kind: 'invalid-input' as const, field: 'command', reason: 'shape' }
}
function authority(request: CommandRequest, admitted: Admitted) {
  return {
    protocol: 'governance-admission/2',
    principalRef: admitted.principalRef,
    scope: admitted.request.scope,
    required: qualificationsSchema.parse(admitted.required),
    declarations:
      request.owner !== 'contribute'
        ? null
        : request.command.declarations.map(declaration => ({
            reference: declaration.reference,
            digest: digest(declaration),
          })),
  }
}
/** Each declaration against its original publication; the first that fails answers for the command. */
async function verifyDeclarations(
  source: GovernanceDefinitionSource,
  declarations: readonly GovernanceDefinitionBundle[],
) {
  const resolved = await Promise.all(
    declarations.map(declaration => resolveDefinition(source, declaration)),
  )
  for (const [member, definition] of resolved.entries())
    if (definition.kind !== 'verified') return { ...definition, member }
  return { kind: 'verified' as const }
}
async function savedExecution(
  sql: SqlOperationCoordinator,
  binding: OperationBinding,
  record: OperationRecord | null,
) {
  if (record === null) return { kind: 'unprepared' as const }
  if (record.execution !== null) return { kind: 'prepared' as const, execution: record.execution }
  const saved = await sql.readStage(binding, 'submit')
  if (saved.kind === 'unplanned') return { kind: 'unprepared' as const }
  if (saved.kind !== 'stored') return { kind: 'unavailable' as const, owner: 'sql-coordination' }
  const raw = saved.envelope.commands.find(command => command.participant === METADATA_PLANNER)
    ?.facts.request
  const parsed = controlRequestSchema.safeParse(raw)
  if (!parsed.success || parsed.data.kind !== 'submit' || !equal(parsed.data.binding, binding))
    return { kind: 'unavailable' as const, owner: 'sql-coordination' }
  return { kind: 'prepared' as const, execution: parsed.data.execution }
}
export async function registrarExecution(
  sql: SqlOperationCoordinator,
  binding: OperationBinding,
  record: OperationRecord | null,
  request: CommandRequest,
  admitted: Admitted,
  source: GovernanceDefinitionSource,
  combination: MutationCombination,
) {
  const expected = authority(request, admitted)
  const saved = await savedExecution(sql, binding, record)
  if (saved.kind === 'unavailable') return saved
  if (saved.kind === 'prepared')
    return equal(saved.execution.authority, expected)
      ? saved
      : { kind: 'conflict' as const, reason: 'basis' as const }
  if (request.owner === 'contribute') {
    const verified = await verifyDeclarations(source, request.command.declarations)
    if (verified.kind !== 'verified') return verified
  }
  return { kind: 'prepared' as const, execution: { ...combination, authority: expected } }
}
export async function reconcileExecution(
  sql: SqlOperationCoordinator,
  binding: OperationBinding,
  record: OperationRecord,
  candidate: Execution,
) {
  const saved = await savedExecution(sql, binding, record)
  if (saved.kind === 'unprepared') return { kind: 'prepared' as const, execution: candidate }
  if (saved.kind === 'unavailable') return saved
  return equal(saved.execution.authority, candidate.authority)
    ? saved
    : { kind: 'conflict' as const, reason: 'basis' as const }
}
export function mutationEnvelope(
  transactionDomain: string,
  binding: OperationBinding,
  execution: Execution,
): CommitRequestV2 {
  const request = { binding, execution }
  return {
    identity: operationIdentity(transactionDomain, binding.ref),
    combinationVersion: execution.combinationVersion,
    manifestDigest: execution.manifestDigest,
    commands: [
      { participant: MUTATION_PLANNER, facts: { request: json(request) } },
      { participant: GOVERNANCE_OWNER, facts: { requestDigest: digest(request) } },
    ],
  }
}

export function adoptionEnvelope(
  transactionDomain: string,
  binding: OperationBinding,
  execution: Execution,
  current: readonly FactCommandV2[],
): CommitRequestV2 {
  const request = { binding, execution }
  return {
    identity: operationIdentity(transactionDomain, binding.ref),
    combinationVersion: execution.combinationVersion,
    manifestDigest: execution.manifestDigest,
    commands: [
      ...current,
      { participant: ADOPTION_PLANNER, facts: { request: json(request) } },
      { participant: GOVERNANCE_OWNER, facts: { requestDigest: digest(request) } },
    ],
  }
}

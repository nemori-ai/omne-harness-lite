import {
  GovernanceIdSchema,
  GovernanceScopeSchema,
  type GovernanceScope,
} from '@omne-harness/governance-contract'
import type { DomainRef, ReadUnavailableReason, SqlStorage } from '@omne-harness/sql-contract'
import type {
  ParticipantPort,
  ReadPort,
  ReadHandlerModule,
} from '@omne-harness/sql-contract/worker'
import { z } from 'zod'
import { bootstrapSchema, type Bootstrap } from './operation-schema.ts'
import { digest, scopeKey, equal, json } from './encoding.ts'
import { ENDED_STAGES } from './sql-stage-schema.ts'
const stateSchema = z.tuple([
  z.string(),
  z.enum(['isolated', 'open', 'closed']),
  z.coerce.number().int().nonnegative(),
  z.coerce.number().int().nonnegative(),
  z.string(),
  z.string().nullable(),
])
export function readScope(port: ReadPort, scope: GovernanceScope) {
  const row = port.execute(
    'SELECT current_epoch,state,declaration_revision,adoption_revision,collection_digest,adoption_digest,tenant_ref,deployment_id,logical_service_id,visibility_kind,visibility_ref FROM gc_scope WHERE scope_key=? LIMIT 1',
    [scopeKey(scope)],
  ).rows[0]
  if (!row) return null
  const expectedVisibility =
    scope.visibility.kind === 'tenant'
      ? scope.visibility.tenantRef
      : scope.visibility.kind === 'organization'
        ? scope.visibility.organizationRef
        : scope.visibility.publisherRef
  if (
    !equal(row.slice(6), [
      scope.tenantRef,
      scope.deploymentId,
      scope.logicalServiceId,
      scope.visibility.kind,
      expectedVisibility,
    ])
  )
    throw new Error('Corrupt governance scope binding')
  const [epoch, state, declarationRevision, adoptionRevision, collectionDigest, adoptionDigest] =
    stateSchema.parse(row.slice(0, 6))
  return { epoch, state, declarationRevision, adoptionRevision, collectionDigest, adoptionDigest }
}
export function bootstrapScope(port: ParticipantPort, raw: Bootstrap) {
  const input = bootstrapSchema.parse(raw)
  const current = readScope(port, input.scope)
  if (current?.epoch === input.epoch) return { kind: 'observed' as const, ...current }
  if ((current?.epoch ?? null) !== input.previousEpoch)
    return { kind: 'conflict' as const, reason: 'basis' as const }
  const key = scopeKey(input.scope)
  if (current) {
    if (
      current.declarationRevision >= Number.MAX_SAFE_INTEGER - 1 ||
      current.adoptionRevision >= Number.MAX_SAFE_INTEGER - 1
    )
      return { kind: 'limited' as const, resource: 'revision' }
    port.execute(
      "UPDATE gc_scope SET current_epoch=?,state='open',declaration_revision=declaration_revision+1,adoption_revision=adoption_revision+1,collection_digest=?,adoption_digest=NULL WHERE scope_key=?",
      [input.epoch, digest([]), key],
    )
  } else {
    const { scope, epoch } = input
    const visibility =
      scope.visibility.kind === 'tenant'
        ? scope.visibility.tenantRef
        : scope.visibility.kind === 'organization'
          ? scope.visibility.organizationRef
          : scope.visibility.publisherRef
    port.execute("INSERT INTO gc_scope VALUES (?,?,?,?,?,?,?,'open',0,0,?,NULL)", [
      key,
      scope.tenantRef,
      scope.deploymentId,
      scope.logicalServiceId,
      scope.visibility.kind,
      visibility,
      epoch,
      digest([]),
    ])
  }
  return { kind: 'opened' as const, scope: input.scope, epoch: input.epoch }
}

export const closeScopeSchema = z.strictObject({
  scope: bootstrapSchema.shape.scope,
  epoch: bootstrapSchema.shape.epoch,
})
export function closeScope(port: ParticipantPort, raw: z.infer<typeof closeScopeSchema>) {
  const input = closeScopeSchema.parse(raw)
  const current = readScope(port, input.scope)
  if (current === null || current.epoch !== input.epoch)
    return { kind: 'obsolete' as const, ...input }
  if (current.state === 'closed') return { kind: 'closed' as const, ...input }
  const key = scopeKey(input.scope)
  port.execute('DELETE FROM gc_member_target WHERE scope_key=? AND epoch=?', [key, input.epoch])
  port.execute('DELETE FROM gc_member WHERE scope_key=? AND epoch=?', [key, input.epoch])
  port.execute('DELETE FROM gc_selected_target WHERE scope_key=? AND epoch=?', [key, input.epoch])
  port.execute('DELETE FROM gc_selected_definition WHERE scope_key=? AND epoch=?', [
    key,
    input.epoch,
  ])
  port.execute(
    "UPDATE gc_contribution SET state='released' WHERE scope_key=? AND epoch=? AND state IN ('active','closing')",
    [key, input.epoch],
  )
  port.execute(
    `DELETE FROM gc_sql_stage WHERE scope_key=? AND stage IN (${ENDED_STAGES.map(() => '?').join(',')}) AND (command_owner,principal_ref,operation_id) IN (
    SELECT command_owner,principal_ref,operation_id FROM gc_operation WHERE scope_key=? AND accepted_epoch=? AND state IN ('accepted','submitted'))`,
    [key, ...ENDED_STAGES, key, input.epoch],
  )
  port.execute(
    "UPDATE gc_operation SET state='aborted',result_json=? WHERE scope_key=? AND accepted_epoch=? AND state IN ('accepted','submitted')",
    ['{"kind":"sealed"}', key, input.epoch],
  )
  port.execute(
    `UPDATE gc_scope SET state='closed',
    declaration_revision=?,
    adoption_revision=?,
    collection_digest=?,adoption_digest=NULL WHERE scope_key=? AND current_epoch=?`,
    [
      Math.min(current.declarationRevision + 1, Number.MAX_SAFE_INTEGER - 1),
      Math.min(current.adoptionRevision + 1, Number.MAX_SAFE_INTEGER - 1),
      digest([]),
      key,
      input.epoch,
    ],
  )
  return { kind: 'closed' as const, ...input }
}

export const SCOPE_HANDLER = { handler: 'governance.scope', protocol: 'governance-scope-read/1' }
export default {
  ...SCOPE_HANDLER,
  read(raw, port) {
    const scope = GovernanceScopeSchema.parse(raw)
    return { kind: 'read', output: json({ scope, current: readScope(port, scope) }) }
  },
} satisfies ReadHandlerModule

const observedScopeSchema = z.object({
  scope: GovernanceScopeSchema,
  current: z
    .object({
      epoch: GovernanceIdSchema,
      state: z.enum(['isolated', 'open', 'closed']),
    })
    .nullable(),
})

export type ReadFault = ReadUnavailableReason | 'cancelled'
/** The closed reason of a read that gave nothing; what the store said of it stays with the store. */
export const readFault = (
  read: Exclude<Awaited<ReturnType<SqlStorage['read']>>, { kind: 'read' }>,
): ReadFault => (read.kind === 'cancelled' ? 'cancelled' : read.reason)

export type ObservedGovernanceScope =
  | Readonly<{ kind: 'open'; epoch: string }>
  | Readonly<{ kind: 'closed' }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'unavailable'; reason: ReadFault | 'malformed' }>

/** The scope as another process left it: the epoch it is open under, read without opening anything. */
export async function observeGovernanceScope(
  input: Readonly<{ storage: SqlStorage; domain: DomainRef; scope: GovernanceScope }>,
): Promise<ObservedGovernanceScope> {
  const scope = GovernanceScopeSchema.parse(input.scope)
  const read = await input.storage.read({
    domain: input.domain,
    ...SCOPE_HANDLER,
    requestKey: digest({ scope, observe: 'epoch' }),
    input: json(scope),
  })
  if (read.kind !== 'read') return { kind: 'unavailable', reason: readFault(read) }
  const parsed = observedScopeSchema.safeParse(read.output)
  if (!parsed.success || !equal(parsed.data.scope, scope))
    return { kind: 'unavailable', reason: 'malformed' }
  const { current } = parsed.data
  if (current === null) return { kind: 'absent' }
  return current.state === 'open' ? { kind: 'open', epoch: current.epoch } : { kind: 'closed' }
}

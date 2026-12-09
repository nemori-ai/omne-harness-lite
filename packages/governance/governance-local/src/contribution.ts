import type {
  GovernanceWithdrawalCommand,
  GovernanceScope,
} from '@omne-harness/governance-contract'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import { definitionKey, digest, scopeKey } from './encoding.ts'
import { insertDefinition, storedDefinition, validateBundle } from './definition.ts'
import { leasesOf, type Lease } from './leases.ts'
import {
  requestSchema,
  type OperationBinding,
  type StoredContribution,
} from './operation-schema.ts'
import { readScope } from './scope.ts'
import { CONTRIBUTION_LIMIT, REVISION_LIMIT } from './revision-budget.ts'
export function collectionDigest(port: ParticipantPort, scope: string, epoch: string) {
  const rows = port.execute(
    "SELECT c.registration_id,c.contributor_id,c.generation,d.owner_id,d.definition_id,d.version,d.digest FROM gc_contribution c JOIN gc_definition d ON d.definition_key=c.definition_key WHERE c.scope_key=? AND c.epoch=? AND c.state='active' ORDER BY c.definition_key,c.registration_id LIMIT 129",
    [scope, epoch],
  ).rows
  if (rows.length > 128) throw new Error('Governance scope lease budget violated')
  return digest(rows)
}
type Checked = Readonly<{ lease: Lease; key: string; itemCount: number; stored: boolean }>

/** Checks every declaration and the budgets of the scope, and writes nothing. */
function checkContributions(
  port: ParticipantPort,
  scope: string,
  epoch: string,
  leases: readonly Lease[],
) {
  const counted: Omit<Checked, 'stored'>[] = []
  for (const [member, lease] of leases.entries()) {
    const valid = validateBundle(lease.declaration)
    if (valid.kind !== 'valid') return { ...valid, member }
    const key = definitionKey(lease.declaration.reference)
    counted.push({ lease, key, itemCount: valid.itemCount })
  }
  const active = port.execute(
    "SELECT registration_id FROM gc_contribution WHERE scope_key=? AND epoch=? AND state='active' LIMIT 129",
    [scope, epoch],
  ).rows.length
  if (active + leases.length > CONTRIBUTION_LIMIT)
    return { kind: 'limited' as const, resource: 'contributions' }
  const held = new Map(
    port
      .execute(
        "SELECT DISTINCT c.definition_key,d.item_count FROM gc_contribution c JOIN gc_definition d ON d.definition_key=c.definition_key WHERE c.scope_key=? AND c.epoch=? AND c.state='active' LIMIT 129",
        [scope, epoch],
      )
      .rows.map(row => [String(row[0]), Number(row[1])]),
  )
  const added = counted.filter(each => !held.has(each.key))
  const items = [...held.values(), ...added.map(each => each.itemCount)]
  if (items.reduce((sum, count) => sum + count, 0) > 1024)
    return { kind: 'limited' as const, resource: 'active-items' }
  const checked: Checked[] = []
  for (const [member, each] of counted.entries()) {
    const stored = storedDefinition(port, each.lease.declaration)
    if (stored === 'different')
      return { kind: 'conflict' as const, reason: 'definition' as const, member }
    checked.push({ ...each, stored: stored === 'same' })
  }
  return { kind: 'checked' as const, checked }
}

/** One contribution registers a lease for each of its declarations, or none: every check comes
 * before the first write, so an aborted one leaves no lease and no copy of a declaration. */
export function registerContributions(
  port: ParticipantPort,
  binding: OperationBinding,
  epoch: string,
  command: StoredContribution,
) {
  const leases = leasesOf(binding.ref, command)
  const key = scopeKey(command.scope)
  const outcome = checkContributions(port, key, epoch, leases)
  if (outcome.kind !== 'checked') return outcome
  for (const { lease, key: definition, itemCount, stored } of outcome.checked) {
    if (!stored) insertDefinition(port, lease.declaration, itemCount)
    port.execute("INSERT INTO gc_contribution VALUES (?,?,?,?,?,?,?,'active',?)", [
      key,
      lease.contribution.registrationId,
      command.contributorId,
      command.generation,
      epoch,
      binding.ref.principalRef,
      definition,
      command.operationId,
    ])
  }
  port.execute(
    'UPDATE gc_scope SET declaration_revision=declaration_revision+1,collection_digest=? WHERE scope_key=?',
    [collectionDigest(port, key, epoch), key],
  )
  const current = readScope(port, command.scope)
  if (!current) throw new Error('Missing governance scope after contribution')
  return {
    kind: 'registered' as const,
    declarationRevision: current.declarationRevision,
    contributions: leases.map(({ contribution }) => ({ contribution, state: 'active' as const })),
  }
}
function removeSupport(
  port: ParticipantPort,
  key: string,
  registrationId: string,
  definition: string,
  epoch: string,
) {
  port.execute('DELETE FROM gc_member_target WHERE scope_key=? AND registration_id=?', [
    key,
    registrationId,
  ])
  port.execute('DELETE FROM gc_member WHERE scope_key=? AND registration_id=?', [
    key,
    registrationId,
  ])
  port.execute(
    `DELETE FROM gc_selected_target WHERE scope_key=? AND definition_key=? AND epoch=? AND NOT EXISTS (
    SELECT 1 FROM gc_member_target s WHERE s.scope_key=gc_selected_target.scope_key AND s.epoch=gc_selected_target.epoch AND s.definition_key=gc_selected_target.definition_key AND s.target_key=gc_selected_target.target_key LIMIT 1)`,
    [key, definition, epoch],
  )
  port.execute(
    `DELETE FROM gc_selected_definition WHERE scope_key=? AND definition_key=? AND epoch=? AND NOT EXISTS (
    SELECT 1 FROM gc_member m WHERE m.scope_key=gc_selected_definition.scope_key AND m.epoch=gc_selected_definition.epoch AND m.definition_key=gc_selected_definition.definition_key LIMIT 1)`,
    [key, definition, epoch],
  )
}
export function reclaimContributions(port: ParticipantPort, scope: GovernanceScope) {
  const current = readScope(port, scope)
  if (!current) return
  const key = scopeKey(scope)
  const withdrawn = new Set(
    port
      .execute(
        "SELECT request_json FROM gc_operation WHERE scope_key=? AND command_owner='withdraw'",
        [key],
      )
      .rows.map(row => requestSchema.parse(JSON.parse(String(row[0]))))
      .map(request =>
        request.owner === 'withdraw' ? request.command.contribution.registrationId : '',
      ),
  )
  const exited = port.execute(
    `SELECT c.registration_id FROM gc_contribution c WHERE c.scope_key=? AND c.epoch IS NOT ?
    AND NOT EXISTS (SELECT 1 FROM gc_operation o WHERE o.scope_key=c.scope_key AND o.command_owner='contribute' AND o.principal_ref=c.registrar_ref AND o.operation_id=c.registration_operation_id)`,
    [key, current.state === 'open' ? current.epoch : null],
  ).rows
  for (const registrationId of exited.map(row => String(row[0])))
    if (!withdrawn.has(registrationId))
      for (const table of ['gc_member_target', 'gc_member', 'gc_contribution'])
        port.execute(`DELETE FROM ${table} WHERE scope_key=? AND registration_id=?`, [
          key,
          registrationId,
        ])
}
export function adoptionDigest(port: ParticipantPort, key: string, epoch: string) {
  const members = port.execute(
    'SELECT registration_id,definition_key FROM gc_member WHERE scope_key=? AND epoch=? ORDER BY definition_key,registration_id LIMIT 129',
    [key, epoch],
  ).rows
  const targets = port.execute(
    'SELECT registration_id,definition_key,target_key FROM gc_member_target WHERE scope_key=? AND epoch=? ORDER BY definition_key,target_key,registration_id LIMIT 129',
    [key, epoch],
  ).rows
  if (members.length > 128 || targets.length > 128)
    throw new Error('Governance adoption budget violated')
  return digest({ members, targets })
}
export function releaseContribution(
  port: ParticipantPort,
  binding: OperationBinding,
  epoch: string,
  command: GovernanceWithdrawalCommand,
) {
  const ref = command.contribution,
    key = scopeKey(ref.scope)
  const row = port.execute(
    'SELECT contributor_id,generation,registrar_ref,definition_key,epoch,state FROM gc_contribution WHERE scope_key=? AND registration_id=? LIMIT 1',
    [key, ref.registrationId],
  ).rows[0]
  if (
    !row ||
    row[0] !== ref.contributorId ||
    row[1] !== ref.generation ||
    row[2] !== binding.ref.principalRef
  )
    return { kind: 'denied' as const }
  const current = readScope(port, ref.scope)
  if (!current) throw new Error('Missing governance scope')
  if (row[5] === 'released' || row[4] !== epoch)
    return {
      kind: 'already-released' as const,
      contribution: ref,
      adoptionRevision: current.adoptionRevision,
    }
  if (current.declarationRevision >= REVISION_LIMIT || current.adoptionRevision >= REVISION_LIMIT)
    return { kind: 'limited' as const, resource: 'revision' }
  removeSupport(port, key, ref.registrationId, String(row[3]), epoch)
  port.execute(
    "UPDATE gc_contribution SET state='released' WHERE scope_key=? AND registration_id=?",
    [key, ref.registrationId],
  )
  port.execute(
    'UPDATE gc_scope SET declaration_revision=declaration_revision+1,adoption_revision=adoption_revision+1,collection_digest=?,adoption_digest=? WHERE scope_key=?',
    [collectionDigest(port, key, epoch), adoptionDigest(port, key, epoch), key],
  )
  return {
    kind: 'released' as const,
    contribution: ref,
    adoptionRevision: current.adoptionRevision + 1,
  }
}

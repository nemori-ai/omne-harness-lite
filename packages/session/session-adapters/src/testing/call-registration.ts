import type { Authority, PendingCall } from '@omne-harness/agent-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { resolveModelInvocationRef } from '@omne-harness/model-contract'
import type {
  DurableEvidence,
  SessionAttemptRecord,
  SessionCallRegistration,
} from '@omne-harness/session-contract'
import { resolveToolInvocationRef } from '@omne-harness/tool-contract'
import { corrupt, unavailable } from './history-failure.ts'
import type { MemoryExecution } from './journal.ts'
import type { CommonRoot } from './root.ts'
import { canonical } from './session-values.ts'

export function executionKey(root: CommonRoot, execution: string): string {
  const tenant = root.session?.snapshot.tenant
  if (!tenant) unavailable('Session has not been initialized')
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) corrupt('tenant')
  return JSON.stringify([encoded.value, execution])
}
export function findGrantAttempt(
  root: CommonRoot,
  execution: string,
  grant: DurableEvidence,
): SessionAttemptRecord | undefined {
  const found = root.sources.grants.get(canonical(grant))
  return found?.execution === execution ? found : undefined
}
export function grantAttempt(
  root: CommonRoot,
  execution: string,
  grant: DurableEvidence | null,
): SessionAttemptRecord {
  if (grant === null) unavailable('original Session grant')
  return (
    findGrantAttempt(root, execution, grant) ?? unavailable('grant does not identify original SE15')
  )
}
export function authorityAttempt(
  root: CommonRoot,
  execution: string,
  authority: Authority,
): SessionAttemptRecord {
  const own = [...root.agent.executions.values()].find(item => item.id === execution)
  const text = canonical(authority)
  const attachment = own?.attachments.find(item => canonical(item.authority) === text)
  if (attachment === undefined) unavailable('original Authority to grant relationship')
  return grantAttempt(root, execution, attachment.grant)
}
function originalPending(
  root: CommonRoot,
  execution: MemoryExecution,
  pending: PendingCall,
): { pending: PendingCall; authority: Authority } {
  const originals = execution.effects.filter(
    effect => effect.pending.consumption === pending.consumption,
  )
  if (
    originals.some(
      effect =>
        effect.action !== pending.action ||
        canonical(effect.pending.position) !== canonical(pending.position) ||
        canonical(effect.pending.fixed) !== canonical(pending.fixed),
    )
  )
    corrupt('consumption changed its original action, consumer or request')
  const effects = originals.filter(effect => effect.action === pending.action)
  const effect = effects.find(
    effect =>
      canonical(effect.pending.position) === canonical(pending.position) &&
      canonical(effect.pending.fixed) === canonical(pending.fixed),
  )
  if (!effect) unavailable('original pending effect Authority')
  const initial = effect.pending
  if (initial.kind !== pending.kind || initial.purpose !== pending.purpose)
    corrupt('pending differs from original kind or purpose')
  if (
    initial.kind === 'model' &&
    (pending.kind !== 'model' || initial.reference !== pending.reference)
  )
    corrupt('Model invocation changed')
  if (initial.kind === 'tool' && initial.association === 'associated' && pending.kind !== 'tool')
    corrupt('Tool invocation changed')
  authorityAttempt(root, execution.id, effect.authority)
  return { pending, authority: effect.authority }
}
export function registration(
  root: CommonRoot,
  execution: MemoryExecution,
  pending: PendingCall,
): SessionCallRegistration {
  const original = originalPending(root, execution, pending)
  const attempt = authorityAttempt(root, execution.id, original.authority)
  if (pending.kind === 'tool' && pending.association === 'intent')
    return {
      kind: 'tool-intent',
      action: pending.action,
      consumer: pending.position,
      request: pending.fixed,
      initiatingAttempt: attempt.attempt,
      purpose: 'action',
    }
  const resolved =
    pending.kind === 'model'
      ? resolveModelInvocationRef(pending.reference, execution.tenant)
      : resolveToolInvocationRef(pending.reference, execution.tenant)
  if ('failure' in resolved) corrupt('pending.reference')
  const fixed = {
    action: pending.action,
    consumer: pending.position,
    request: pending.fixed,
    initiatingAttempt: attempt.attempt,
  }
  return pending.kind === 'model'
    ? {
        kind: 'associated',
        purpose: pending.purpose,
        binding: { ...fixed, producer: { kind: 'model', call: pending.reference } },
      }
    : {
        kind: 'associated',
        purpose: 'action',
        binding: { ...fixed, producer: { kind: 'tool', call: pending.reference } },
      }
}

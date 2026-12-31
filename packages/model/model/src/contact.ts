import { resolveModelInvocationRef } from '@omne-harness/model-contract'
import type {
  CallContact,
  DurableEvidence,
  ModelCallId,
  ModelReferenceAccess,
  Reply,
} from '@omne-harness/model-contract'
import { isUnreadable, type ModelCommands } from '@omne-harness/model-contract/provider'
import type { TenantId } from '@omne-harness/legal-identity'
import { referenceFailure } from './reference.ts'

/** What this process still has for a call: a drive now or owed, only a wake at a set instant, a push of its result. */
export type ModelHold = 'drive' | 'timed' | 'push'

export type ModelLiveness = Readonly<{
  holds(target: Readonly<{ tenant: TenantId; call: ModelCallId }>): readonly ModelHold[]
  lostContact(call: ModelCallId): DurableEvidence | null
}>

const ADVANCES_OPEN: readonly ModelHold[] = ['drive', 'timed']
const ADVANCES_SETTLED: readonly ModelHold[] = ['drive', 'push']

export async function contactOf<P>(
  commands: ModelCommands<P>,
  liveness: ModelLiveness | undefined,
  { principal, tenant, reference }: ModelReferenceAccess<P>,
): Reply<CallContact> {
  const resolved = resolveModelInvocationRef(reference, tenant)
  if ('failure' in resolved) return referenceFailure(resolved.failure)
  const found = await commands.recall({ principal, ...resolved.ok })
  const held = () => liveness?.holds(resolved.ok) ?? []
  if ('failure' in found)
    return isUnreadable(found.failure)
      ? { ok: held().length > 0 ? { kind: 'holding' } : unheld(liveness, resolved.ok.call) }
      : found
  if (found.ok.kind === 'not-accepted') return { ok: { kind: 'not-accepted' } }
  const { state } = found.ok
  const settled = state.phase === 'settled'
  if (settled && state.custody.kind === 'acknowledged') return { ok: { kind: 'settled' } }
  if (state.custody.kind === 'abandoned')
    return { ok: { kind: 'lost', evidence: structuredClone(state.custody.record) } }
  const advances = settled ? ADVANCES_SETTLED : ADVANCES_OPEN
  if (held().some(hold => advances.includes(hold)))
    return { ok: { kind: settled ? 'settled' : 'holding' } }
  return { ok: unheld(liveness, resolved.ok.call) }
}

function unheld(liveness: ModelLiveness | undefined, call: ModelCallId): CallContact {
  const evidence = liveness?.lostContact(call) ?? null
  return evidence === null ? { kind: 'unknown' } : { kind: 'lost', evidence }
}

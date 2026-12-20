import { replaySourceCall } from '@omne-harness/model-contract'
import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import { judgeMediaType } from '@omne-harness/modality'
import type { HeardBlock } from './representation.js'
import type { AdoptedRequestFact, ProjectedMessage, RepresentationChoice } from './values.js'

function isSound({ mediaType }: RepresentationChoice): boolean {
  const judged = judgeMediaType(mediaType)
  return 'ok' in judged && judged.ok.modality === 'voice'
}

// A main-loop call is adopted before it is sent and only it writes a reply:
// a reply after the prefix the adopted request sent answers that request.
export function heardBlocks(
  adopted: AdoptedRequestFact | null,
  history: readonly ProjectedMessage[],
  tenant: TenantId,
): readonly HeardBlock[] {
  if (adopted === null || adopted.inherited === true || !tenantEquals(adopted.call.tenant, tenant))
    return []
  const answered = answeredAfter(adopted, history, tenant)
  return adopted.coverage.representations
    .filter(
      each =>
        each.choice === 'heard-note' || (answered && each.choice === 'original' && isSound(each)),
    )
    .map(({ message, block }) => ({ message, block }))
}

function answeredAfter(
  adopted: AdoptedRequestFact,
  history: readonly ProjectedMessage[],
  tenant: TenantId,
): boolean {
  const sent = new Set<string>(adopted.continuation?.messagePrefix ?? [])
  const last = history.findLastIndex(item => sent.has(item.message.id))
  if (last < 0) return false
  return history.slice(last + 1).some(item => {
    if (item.message.role !== 'assistant') return false
    if (item.sourceCall !== undefined && !tenantEquals(item.sourceCall.tenant, tenant)) return false
    const named = item.sourceCall?.call ?? replaySourceCall(item.message)
    return named === null || named === adopted.call.call
  })
}

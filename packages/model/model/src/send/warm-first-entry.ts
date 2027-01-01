import { tenantCodec } from '@omne-harness/legal-identity'
import type { LayerMark, MaterializationReceipt } from '@omne-harness/model-contract'
import type { SendAttempt } from './attempt.ts'
import type { WarmFirstGate } from './warm-first.ts'

type Wire = NonNullable<MaterializationReceipt['wire']>

/** The beginning of a request that others will have too: the opening it declares, else its tools and its system. */
const sharedOf = (wire: Wire): LayerMark => wire.opening ?? wire.prefix.system

/** For how long the upstream keeps what the request wrote of it, in milliseconds; null where the request does not tell. */
function keptMsOf(wire: Wire): number | null {
  const marked = wire.prefix.marks.find(mark => mark.at === sharedOf(wire).blocks)
  const seconds = marked?.lifetime ?? wire.kept ?? null
  return seconds === null ? null : Number(seconds) * 1000
}

/** Lets a first request of a chain wait for another of its tenant that writes the same beginning to the same receiver; a gate that fails holds nothing. */
export async function passWarmFirst<P>(
  gate: WarmFirstGate | undefined,
  attempt: SendAttempt<P>,
  receipt: MaterializationReceipt,
): Promise<void> {
  const wire = receipt.wire
  if (gate === undefined || wire === undefined || wire.relation.kind !== 'first') return
  const shared = sharedOf(wire)
  if (attempt.lifetime.gate !== undefined || shared.blocks === 0) return
  if (attempt.input.batch === true) return
  const { supplier, dispatch } = attempt.input
  // A tenant is an object: joined as it is, every tenant would read the same and share one gate.
  const tenant = tenantCodec.encode(attempt.input.tenant)
  if (!tenant.ok) return
  const key = [
    tenant.value,
    supplier.provider,
    supplier.model,
    supplier.credential.layer,
    shared.digest,
  ].join('\n')
  const member = String(dispatch)
  const told = (tell: () => void) => (): void => {
    try {
      tell()
    } catch {}
  }
  attempt.lifetime.gate = {
    started: told(() => gate.started(key, member, keptMsOf(wire))),
    ended: told(() => gate.ended(key, member)),
  }
  try {
    await gate.enter(key, member, attempt.signal)
  } catch {}
}

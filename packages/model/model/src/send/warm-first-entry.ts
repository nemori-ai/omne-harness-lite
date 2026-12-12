import type { MaterializationReceipt } from '@omne-harness/model-contract'
import type { SendAttempt } from './attempt.ts'
import type { WarmFirstGate } from './warm-first.ts'

type Wire = NonNullable<MaterializationReceipt['wire']>

/** For how long the upstream keeps the two layers the request wrote, in milliseconds; null where the request does not tell. */
function keptMsOf(wire: Wire): number | null {
  const marked = wire.prefix.marks.find(mark => mark.at === wire.prefix.system.blocks)
  const seconds = marked?.lifetime ?? wire.kept ?? null
  return seconds === null ? null : Number(seconds) * 1000
}

/** Lets a first request of a chain wait for another of its tenant that writes the same two layers to the same receiver; a gate that fails holds nothing. */
export async function passWarmFirst<P>(
  gate: WarmFirstGate | undefined,
  attempt: SendAttempt<P>,
  receipt: MaterializationReceipt,
): Promise<void> {
  const wire = receipt.wire
  if (gate === undefined || wire === undefined || wire.relation.kind !== 'first') return
  if (attempt.lifetime.gate !== undefined) return
  const { tenant, supplier, dispatch } = attempt.input
  const key = [
    tenant,
    supplier.provider,
    supplier.model,
    supplier.credential.layer,
    wire.prefix.system.digest,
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

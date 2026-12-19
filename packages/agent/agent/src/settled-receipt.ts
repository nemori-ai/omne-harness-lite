import { createHash } from 'node:crypto'
import type { DurableEvidence } from '@omne-harness/model-contract'
import { succeed } from '@omne-harness/operation-result'
import { canonical } from './canonical.ts'

const digest = (text: string) => createHash('sha256').update(text).digest('hex')

export const SETTLED_RECORD = 'settled:'

/** The receipt a consumer gives in its own name for a delivery whose consuming execution has settled: it names the key and stands on the settlement. */
/** The answer to a push whose consuming execution has settled: saved, by the receipt above. */
export function settledSaved<
  D extends Readonly<{ consumer: Readonly<{ owner: string }>; key: object }>,
>(delivery: D, settlement: DurableEvidence) {
  const key: D['key'] = delivery.key
  const evidence = settledReceipt(delivery.consumer, key, settlement)
  return succeed(structuredClone({ key, evidence }))
}

export function settledReceipt(
  consumer: Readonly<{ owner: string }>,
  key: unknown,
  settlement: DurableEvidence,
): DurableEvidence {
  return {
    owner: consumer.owner,
    record: `${SETTLED_RECORD}${digest(canonical(key))}`,
    revision: settlement.revision,
    digest: digest(canonical({ consumer, key, settlement })),
  }
}

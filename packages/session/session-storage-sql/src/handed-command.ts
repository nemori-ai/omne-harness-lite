import { randomUUID } from 'node:crypto'
import type { TenantId } from '@omne-harness/legal-identity'
import type { FactCommandV2, JsonValue } from '@omne-harness/sql-contract'
import { blobDigest } from './codec.ts'
import { contentBatches } from './content-batches.ts'
import { blobRows, executionRecordBlobFacts, executionRecordDiscardFacts } from './participants.ts'
import { CHUNK_MEDIA } from './shared-content.ts'

const CHUNK_BYTES = 256 * 1024
const generation = randomUUID()

export type HandedCommand = Readonly<{
  command: FactCommandV2
  discard: () => Promise<void>
}>

/** Hands a command the storage refused as too large over by its content, in commits ahead of it. What a crash leaves waiting is swept with its generation. */
export async function handAhead(
  at: Readonly<{ tenant: TenantId; text: string }>,
  command: FactCommandV2,
  commit: (facts: FactCommandV2) => Promise<boolean>,
): Promise<HandedCommand | null> {
  const { tenant } = at
  const payload = JSON.stringify(command.facts)
  const digest = blobDigest(payload)
  const rows = blobRows({ digest, media: CHUNK_MEDIA, payload, shared: true }, CHUNK_BYTES)
  const discard = async (): Promise<void> => {
    await commit(
      executionRecordDiscardFacts(
        tenant,
        rows.map(row => row.digest),
      ),
    )
  }
  for (const blobs of contentBatches(rows, CHUNK_BYTES))
    if (!(await commit(executionRecordBlobFacts({ tenant, blobs, generation })))) {
      await discard()
      return null
    }
  const facts: Readonly<Record<string, JsonValue>> = {
    intent: 'handed',
    tenant: at.text,
    digest,
  }
  return { command: { participant: command.participant, facts }, discard }
}

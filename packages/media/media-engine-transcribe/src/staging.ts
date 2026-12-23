import { createHash, randomUUID } from 'node:crypto'
import type { TenantId } from '@omne-harness/legal-identity'
import { digestText, type ContentReference, type Uploads } from '@omne-harness/media-contract'

/**
 * Keeps a sound the engine made for as long as a call needs it: committed as an upload nobody holds, which the
 * custody deletes by itself once its staging time is over. Null: the custody did not take it.
 */
export async function stageSound(
  uploads: Pick<Uploads, 'begin' | 'append' | 'commit'> | undefined,
  tenant: TenantId,
  wav: Uint8Array,
): Promise<ContentReference | null> {
  const upload = `transcription-${randomUUID()}`
  const bytes = wav.byteLength
  const begun = await uploads?.begin({ tenant, upload, mediaType: 'audio/wav', bytes })
  if (uploads === undefined || begun === undefined || 'failure' in begun) return null
  if (begun.ok.kind === 'committed') return begun.ok.committed.ref
  const { partBytes } = begun.ok.ticket
  for (let sequence = 0; sequence * partBytes < bytes; sequence += 1) {
    const part = wav.subarray(sequence * partBytes, (sequence + 1) * partBytes)
    if ('failure' in (await uploads.append({ tenant, upload, sequence, part }))) return null
  }
  const digest = digestText(createHash('sha256').update(wav).digest('hex'))
  const committed = await uploads.commit({ tenant, upload, digest })
  return 'ok' in committed ? committed.ok.ref : null
}

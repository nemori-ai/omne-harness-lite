import type { PluginProtocol } from '@omne-harness/plugin-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'

export type KeptAmount =
  | Readonly<{ kind: 'read'; entries: number; bytes: number; updated: number | null }>
  | Readonly<{ kind: 'unavailable' }>
export type KeptCleared =
  | Readonly<{ kind: 'done'; deleted: number }>
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'refused'; outcome: string }>

/** What a plugin keeps in the tenant that is signed in, and the clear of it; a clear whose end is not known is unknown, never done. */
export type KeptDataFace = Readonly<{
  describe(name: string): Promise<KeptAmount>
  clear(name: string): Promise<KeptCleared>
}>

export function keptDataOf(
  client: ClientOf<PluginProtocol>,
  text: string,
): KeptDataFace | undefined {
  const tenant = readTenantText(text)
  if (tenant === undefined) return undefined
  return {
    async describe(name) {
      try {
        const answer = await client['describe-data']({ tenant, name })
        return answer.outcome === 'succeeded'
          ? { kind: 'read', ...answer.body }
          : { kind: 'unavailable' }
      } catch {
        return { kind: 'unavailable' }
      }
    },
    async clear(name) {
      try {
        const answer = await client['clear-data']({ tenant, name })
        if (answer.outcome === 'succeeded') return { kind: 'done', deleted: answer.body.deleted }
        return answer.outcome === 'unknown'
          ? { kind: 'unknown' }
          : { kind: 'refused', outcome: answer.outcome }
      } catch {
        return { kind: 'unknown' }
      }
    },
  }
}

const KIB = 1024
/** A size as a person reads it. */
export function sizeText(bytes: number): string {
  if (bytes < KIB) return `${String(bytes)} 字节`
  if (bytes < KIB * KIB) return `${(bytes / KIB).toFixed(1)} KB`
  return `${(bytes / KIB / KIB).toFixed(1)} MB`
}

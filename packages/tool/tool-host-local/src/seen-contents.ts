import type { FileContentDigest } from '@omne-harness/tool-contract'

export type SeenContents = Readonly<{
  keep(digest: FileContentDigest, bytes: Uint8Array): void
  of(digest: FileContentDigest): Uint8Array | undefined
}>

/** The contents seen last, of all tenants no more than so many bytes. One that is gone costs only the numbers of the lines. */
export function createSeenContents(keptBytes: number) {
  const kept = new Map<string, Uint8Array>()
  let held = 0
  const take = (key: string): Uint8Array | undefined => {
    const bytes = kept.get(key)
    if (bytes === undefined) return undefined
    kept.delete(key)
    held -= bytes.byteLength
    return bytes
  }
  const put = (key: string, bytes: Uint8Array) => {
    take(key)
    if (bytes.byteLength > keptBytes) return
    kept.set(key, bytes)
    held += bytes.byteLength
    for (const [oldest] of kept) {
      if (held <= keptBytes) return
      take(oldest)
    }
  }
  return {
    held: () => held,
    inTenant: (tenant: string): SeenContents => ({
      keep: (digest, bytes) => put(`${tenant} ${digest}`, bytes),
      of(digest) {
        const key = `${tenant} ${digest}`
        const bytes = take(key)
        if (bytes !== undefined) put(key, bytes)
        return bytes
      },
    }),
  }
}

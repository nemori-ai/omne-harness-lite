import type { FixedModelRequest } from '@omne-harness/model-contract'
import type { BodyManifest } from './write-facts.ts'

const HIGH_SURROGATE_FIRST = 0xd800
const HIGH_SURROGATE_LAST = 0xdbff

const encodedBytes = (text: string): number => Buffer.byteLength(JSON.stringify(text), 'utf8')

function sliceEnd(text: string, from: number, size: number): number {
  const end = Math.min(text.length, from + size)
  const last = text.charCodeAt(end - 1)
  const splits = end < text.length && last >= HIGH_SURROGATE_FIRST && last <= HIGH_SURROGATE_LAST
  return splits && end - 1 > from ? end - 1 : end
}

// Chunks of at most `bytes` encoded bytes; a chunk is at least one character, so `bytes` must
// hold the largest encoded character.
export function chunksOf(text: string, bytes: number): readonly string[] {
  const chunks: string[] = []
  for (let from = 0; from < text.length;) {
    let size = bytes
    let end = sliceEnd(text, from, size)
    for (let encoded = encodedBytes(text.slice(from, end)); encoded > bytes && size > 1;) {
      size = Math.max(1, Math.min(size - 1, Math.floor((size * bytes) / encoded)))
      end = sliceEnd(text, from, size)
      encoded = encodedBytes(text.slice(from, end))
    }
    chunks.push(text.slice(from, end))
    from = end
  }
  return chunks
}

export function requestChunks(request: FixedModelRequest, bytes: number): readonly string[] {
  return chunksOf(JSON.stringify(request), bytes)
}

export type RequestPiece = Readonly<{ seq: number; text: string; chunk: string }>

const KEPT_CHUNKS = 4096

export class StoredChunks {
  readonly #byTenant = new Map<string, Set<string>>()

  missing(tenant: string, pieces: readonly RequestPiece[]): readonly RequestPiece[] {
    const known = this.#byTenant.get(tenant)
    return known === undefined ? pieces : pieces.filter(piece => !known.has(piece.chunk))
  }

  keep(tenant: string, chunks: readonly string[]): void {
    const known = this.#byTenant.get(tenant)
    if (known === undefined || known.size + chunks.length > KEPT_CHUNKS) {
      this.#byTenant.set(tenant, new Set(chunks))
      return
    }
    for (const chunk of chunks) known.add(chunk)
  }

  forget(tenant: string): void {
    this.#byTenant.delete(tenant)
  }
}

export type BodyLimits = Readonly<{ bytes: number; graceMs: number; clock: () => number }>

/** What an admission writes of its body: the chunks it uploads first, and the list it commits. */
export class RequestBodies {
  readonly #stored = new StoredChunks()
  readonly #limits: BodyLimits
  readonly #digest: (piece: string) => string

  constructor(limits: BodyLimits, digest: (piece: string) => string) {
    this.#limits = limits
    this.#digest = digest
  }

  plan(
    tenant: string,
    body: Readonly<{ request: FixedModelRequest; digest: string }>,
    sweep: boolean,
  ): Readonly<{ uploads: readonly RequestPiece[]; manifest: BodyManifest }> {
    const pieces = requestChunks(body.request, this.#limits.bytes).map((text, seq) => ({
      seq,
      text,
      chunk: this.#digest(text),
    }))
    const missing = this.#stored.missing(tenant, pieces)
    const inline = missing.length <= 1
    const at = this.#limits.clock()
    return {
      uploads: inline ? [] : missing,
      manifest: {
        digest: body.digest,
        chunks: pieces.map(piece => piece.chunk),
        carried: inline ? missing.map(({ seq, text }) => ({ seq, text })) : [],
        sweep: sweep && inline,
        at,
        staleBefore: Math.max(0, at - this.#limits.graceMs),
      },
    }
  }

  settled(tenant: string, chunks: readonly string[], committed: boolean): void {
    if (committed) this.#stored.keep(tenant, chunks)
    else this.#stored.forget(tenant)
  }
}

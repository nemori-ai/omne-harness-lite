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

export type Cut = Readonly<{
  text: string
  pieces: readonly RequestPiece[]
  starts: readonly number[]
}>

// Piece k is cut alike when its window (start + bytes, one past) lies inside the old text and
// `text` begins with that much of it; true for k + 1 implies true for k.
function reusable(cut: Cut, text: string, bytes: number): number {
  const fits = (count: number): boolean => {
    const window = (cut.starts[count - 1] ?? 0) + bytes
    return window < cut.text.length && text.startsWith(cut.text.slice(0, window + 1))
  }
  let low = 0
  for (let high = cut.pieces.length; low < high;) {
    const middle = Math.ceil((low + high) / 2)
    if (fits(middle)) low = middle
    else high = middle - 1
  }
  return low
}

export function cutText(
  text: string,
  bytes: number,
  digest: (piece: string) => string,
  before: readonly Cut[],
): Cut {
  let from: Cut | null = null
  let count = 0
  for (const cut of before) {
    const found = reusable(cut, text, bytes)
    if (found > count) [from, count] = [cut, found]
  }
  const pieces = from === null ? [] : from.pieces.slice(0, count)
  const starts = from === null ? [] : from.starts.slice(0, count)
  let at = count === 0 ? 0 : (starts[count - 1] ?? 0) + (pieces[count - 1]?.text.length ?? 0)
  for (const piece of chunksOf(text.slice(at), bytes)) {
    starts.push(at)
    pieces.push({ seq: pieces.length, text: piece, chunk: digest(piece) })
    at += piece.length
  }
  return { text, pieces, starts }
}

const KEPT_CUTS = 4

class RequestCuts {
  readonly #byTenant = new Map<string, Cut[]>()
  readonly #bytes: number
  readonly #digest: (piece: string) => string

  constructor(bytes: number, digest: (piece: string) => string) {
    this.#bytes = bytes
    this.#digest = digest
  }

  of(tenant: string, request: FixedModelRequest): readonly RequestPiece[] {
    const before = this.#byTenant.get(tenant) ?? []
    const cut = cutText(JSON.stringify(request), this.#bytes, this.#digest, before)
    this.#byTenant.set(tenant, [cut, ...before].slice(0, KEPT_CUTS))
    return cut.pieces
  }
}

const KEPT_CHUNKS = 4096

class StoredChunks {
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
  readonly #cuts: RequestCuts
  readonly #limits: BodyLimits

  constructor(limits: BodyLimits, digest: (piece: string) => string) {
    this.#cuts = new RequestCuts(limits.bytes, digest)
    this.#limits = limits
  }

  plan(
    tenant: string,
    body: Readonly<{ request: FixedModelRequest; digest: string }>,
    sweep: boolean,
  ): Readonly<{ uploads: readonly RequestPiece[]; manifest: BodyManifest }> {
    const pieces = this.#cuts.of(tenant, body.request)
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

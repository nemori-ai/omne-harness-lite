import type { FixedModelRequest } from '@omne-harness/model-contract'
import { isJudgedModelMessage } from '@omne-harness/model-contract/provider'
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

type Digest = (piece: string) => string

/** One chunk of a request body; its digest is kept with it when the chunk is a run of messages. */
type Cut = Readonly<{ text: string; digestWith(digest: Digest): string }>

type Written = Readonly<{ text: string; encoded: number }>
const written = new WeakMap<object, Written>()

function writtenOf(message: unknown): Written {
  const key = typeof message === 'object' && message !== null ? message : null
  const known = key === null ? undefined : written.get(key)
  if (known !== undefined) return known
  const text = JSON.stringify(message)
  const made = { text, encoded: encodedBytes(text) }
  if (key !== null && isJudgedModelMessage(message)) written.set(key, made)
  return made
}

const once = (text: string): Cut => ({ text, digestWith: digest => digest(text) })

function kept(text: string): Cut {
  let digested: Readonly<{ by: Digest; value: string }> | null = null
  return {
    text,
    digestWith(digest) {
      if (digested?.by !== digest) digested = { by: digest, value: digest(text) }
      return digested.value
    },
  }
}

type Run = Readonly<{ members: readonly unknown[]; leading: boolean; bytes: number; cuts: readonly Cut[] }>
const runs = new WeakMap<object, Run>()

// A run of messages is the same chunk while the same judged messages start it, so a longer history
// writes and digests only the runs it adds.
function runOf(members: readonly unknown[], leading: boolean, bytes: number): readonly Cut[] {
  const [first] = members
  const key = typeof first === 'object' && first !== null ? first : null
  const known = key === null ? undefined : runs.get(key)
  if (
    known !== undefined &&
    known.leading === leading &&
    known.bytes === bytes &&
    known.members.length === members.length &&
    known.members.every((member, at) => member === members[at])
  )
    return known.cuts
  const text = members
    .map((member, at) => (leading || at > 0 ? ',' : '') + writtenOf(member).text)
    .join('')
  const cuts = chunksOf(text, bytes).map(kept)
  if (key !== null && members.every(isJudgedModelMessage))
    runs.set(key, { members, leading, bytes, cuts })
  return cuts
}

const MARK = '\u0000omne-request-messages\u0000'
const MARK_TEXT = JSON.stringify(MARK)

function envelopeOf(request: FixedModelRequest): Readonly<{ head: string; tail: string }> | null {
  const text = JSON.stringify({ ...request, messages: MARK })
  const at = text.indexOf(MARK_TEXT)
  if (at === -1 || text.includes(MARK_TEXT, at + 1)) return null
  return { head: `${text.slice(0, at)}[`, tail: `]${text.slice(at + MARK_TEXT.length)}` }
}

/** A part of the body text in order: the text before the messages, one message, the text after. */
type Part = Readonly<{ size: number; message: number | null; text: () => string }>

const QUOTES = 2

// The body is cut where its parts meet: the parts that fit a chunk go in it together, and a part
// that does not fit is cut alone. A chunk of whole messages is kept with its messages.
function cutRequest(request: FixedModelRequest, bytes: number): readonly Cut[] {
  const messages: readonly unknown[] | null = 'messages' in request ? request.messages : null
  const envelope = messages === null ? null : envelopeOf(request)
  if (messages === null || envelope === null)
    return chunksOf(JSON.stringify(request), bytes).map(once)
  const outer = (text: string): Part => ({
    size: encodedBytes(text) - QUOTES,
    message: null,
    text: () => text,
  })
  const parts: Part[] = [
    outer(envelope.head),
    ...messages.map((message, at): Part => {
      const { text, encoded } = writtenOf(message)
      const comma = at > 0 ? ',' : ''
      return { size: encoded - QUOTES + comma.length, message: at, text: () => comma + text }
    }),
    outer(envelope.tail),
  ]
  const groups: Part[][] = []
  let size = 0
  for (const part of parts) {
    const group = groups.at(-1)
    if (group === undefined || size + part.size + QUOTES > bytes) {
      groups.push([part])
      size = part.size
      continue
    }
    group.push(part)
    size += part.size
  }
  return groups.flatMap(group => {
    const first = group[0]?.message ?? null
    if (first !== null && group.every(part => part.message !== null))
      return runOf(messages.slice(first, first + group.length), first > 0, bytes)
    return chunksOf(group.map(part => part.text()).join(''), bytes).map(once)
  })
}

export function requestChunks(request: FixedModelRequest, bytes: number): readonly string[] {
  return cutRequest(request, bytes).map(cut => cut.text)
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
    const pieces = cutRequest(body.request, this.#limits.bytes).map((cut, seq) => ({
      seq,
      text: cut.text,
      chunk: cut.digestWith(this.#digest),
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

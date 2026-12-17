import { createHash } from 'node:crypto'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  MEASURED_IMAGE_TYPES,
  OFFICE_MEDIA_TYPES,
  acceptsMediaType,
  contentCheck,
  digestText,
  modalityOf,
  officePackageMatchesAt,
  type ByteStore,
  type ContentCheck,
  type Custody,
  type MediaFacts,
  type MediaUnavailable,
  type MediaUnknown,
  type PutFailure,
} from '@omne-harness/media-contract'
import { collect } from './bytes.ts'
import {
  later,
  tenantText,
  unavailable,
  unknownOutcome,
  writeFailure,
  type MediaDependencies,
} from './deps.ts'
import { UNTYPED, said, type Objects, type Placed } from './objects.ts'

/** The most one segment of a product holds: a store writes it as it comes, at most this much at a time. */
const PART_BYTES = 4 * 1024 * 1024
/** The start of bytes of no type that detection reads. */
const HEAD_BYTES = 1024 * 1024
const FILE_FACTS: MediaFacts = { kind: 'file' }

/** The source of a product failed; the put answers that `source` is unavailable, with this reason. */
class SourceFailed extends Error {}

const reasonOf = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).slice(0, 300)

/** The bytes of a put in the order they come: a start can be held back and is given again first. */
function arriving(chunks: AsyncIterable<Uint8Array>) {
  const iterator = chunks[Symbol.asyncIterator]()
  const held: Uint8Array[] = []
  let heldBytes = 0
  let done = false
  async function pull(): Promise<Uint8Array | null> {
    if (done) return null
    let step: IteratorResult<Uint8Array>
    try {
      step = await iterator.next()
    } catch (error) {
      done = true
      throw new SourceFailed(reasonOf(error))
    }
    if (step.done === true) done = true
    return step.done === true ? null : step.value
  }
  /** Every chunk once, the held ones first. */
  async function* all(): AsyncIterable<Uint8Array> {
    while (held.length > 0) {
      const chunk = held.shift()!
      heldBytes -= chunk.byteLength
      yield chunk
    }
    for (let chunk = await pull(); chunk !== null; chunk = await pull()) yield chunk
  }
  return {
    /** Holds back at least `size` bytes of the start, or all there are, and answers them. */
    async head(size: number): Promise<Uint8Array> {
      while (heldBytes < size) {
        const chunk = await pull()
        if (chunk === null) break
        // A source may fill the same buffer again: what is held is a copy.
        held.push(chunk.slice())
        heldBytes += chunk.byteLength
      }
      return new Uint8Array(Buffer.concat(held)).subarray(0, size)
    },
    /** All the bytes in one piece, or null as soon as they are more than `limit`. */
    async whole(limit: number): Promise<Uint8Array | null> {
      const taken: Uint8Array[] = []
      let size = 0
      for await (const chunk of all()) {
        size += chunk.byteLength
        if (size > limit) return null
        taken.push(chunk.slice())
      }
      return new Uint8Array(Buffer.concat(taken))
    },
    /** All the bytes in parts of exactly `size`, the last one shorter; a part is used before the next is made. */
    async *parts(size: number): AsyncIterable<Uint8Array> {
      let part = new Uint8Array(size)
      let filled = 0
      for await (const chunk of all())
        for (let at = 0; at < chunk.byteLength;) {
          if (filled === 0 && chunk.byteLength - at >= size) {
            yield chunk.subarray(at, at + size)
            at += size
            continue
          }
          const taken = Math.min(size - filled, chunk.byteLength - at)
          part.set(chunk.subarray(at, at + taken), filled)
          filled += taken
          at += taken
          if (filled === size) {
            yield part
            part = new Uint8Array(size)
            filled = 0
          }
        }
      if (filled > 0) yield part.subarray(0, filled)
    },
    /** Tells a source that was not read to its end that no more is wanted. */
    async close(): Promise<void> {
      if (done) return
      done = true
      try {
        await iterator.return?.()
      } catch {}
    },
  }
}
type Arriving = ReturnType<typeof arriving>

type Failed = PutFailure | MediaUnavailable | MediaUnknown
type Written = Outcome<Readonly<{ digest: string; bytes: number }>, Failed>

const measuredWhole = (mediaType: string): boolean =>
  modalityOf(mediaType) === 'voice' || MEASURED_IMAGE_TYPES.includes(mediaType)
const isOffice = (mediaType: string): boolean => OFFICE_MEDIA_TYPES.includes(mediaType)
/** Types whose bytes carry a signature at their start: all but text, Office and bytes of no type. */
const signed = (mediaType: string): boolean =>
  mediaType !== UNTYPED && contentCheck(mediaType) === null && !isOffice(mediaType)

type Put = Parameters<Custody['put']>[0]

export function createProducts(deps: MediaDependencies, objects: Objects) {
  const { index, config } = deps

  /** Writes all the parts while it counts them and takes their digest; every failure is an answer. */
  async function writeAll(
    target: ByteStore,
    key: string,
    source: Arriving,
    rule: Readonly<{ limit: number; declared: number | undefined; check: ContentCheck | null }>,
  ): Promise<Written> {
    const begun = await target.begin(key)
    if ('failure' in begun) return unavailable('store', said(begun.failure))
    const digest = createHash('sha256')
    let bytes = 0
    let sequence = 0
    try {
      for await (const part of source.parts(PART_BYTES)) {
        bytes += part.byteLength
        if (bytes > rule.limit) return fail({ kind: 'too-large', limit: rule.limit })
        if (rule.declared !== undefined && bytes > rule.declared)
          return unavailable('source', `more bytes came than the ${rule.declared} declared`)
        if (rule.check !== null && !rule.check.take(part)) return fail({ kind: 'type-mismatch' })
        const appended = await target.append(begun.ok.write, sequence, part)
        if ('failure' in appended) return unavailable('store', said(appended.failure))
        digest.update(part)
        sequence += 1
      }
    } catch (error) {
      if (error instanceof SourceFailed) return unavailable('source', error.message)
      throw error
    }
    if (rule.declared !== undefined && bytes !== rule.declared)
      return unavailable('source', `${bytes} bytes came, not the ${rule.declared} declared`)
    if (rule.check !== null && !rule.check.end()) return fail({ kind: 'type-mismatch' })
    const sealed = await target.seal(begun.ok.write, sequence)
    if ('failure' in sealed)
      return sealed.failure.kind === 'unknown'
        ? unknownOutcome
        : unavailable('store', said(sealed.failure))
    if (sealed.ok.bytes !== bytes)
      return unavailable('store', `the store sealed ${sealed.ok.bytes} bytes, not ${bytes}`)
    return succeed({ digest: digestText(digest.digest('hex')), bytes })
  }

  /** Whether the sealed object is the Office package its type names, read range by range. */
  async function officeFits(target: ByteStore, row: Placed, size: number) {
    let unread = false
    const fits = await officePackageMatchesAt(row.mediaType, size, async (offset, length) => {
      const opened = await target.open(row.key, { offset, length })
      if ('ok' in opened) return collect(opened.ok)
      unread = true
      return new Uint8Array(0)
    })
    return unread ? null : fits
  }

  /** Stores a product as it arrives, a segment at a time: a reference only once it is sealed and settled. */
  async function streamed(
    input: Put,
    source: Arriving,
    typed: Readonly<{ mediaType: string; recognized: boolean; limit: number }>,
  ): ReturnType<Custody['put']> {
    const tenant = tenantText(input.tenant)
    const target = objects.storeOf(deps.writeTo)
    if (target === undefined) return unavailable('store')
    const key = deps.newKey()
    const inserted = await index.insertUploading({
      key,
      tenant,
      storage: deps.writeTo,
      mediaType: typed.mediaType,
      bytes: input.declaredBytes ?? 0,
      upload: null,
      expiresAt: later(deps.clock, config.uploadTtlMs),
    })
    if ('failure' in inserted) return writeFailure('index', inserted.failure)
    const row: Placed = {
      key,
      tenant,
      storage: deps.writeTo,
      mediaType: typed.mediaType,
      write: null,
    }
    const given = async (answer: Outcome<never, Failed>) => {
      await objects.discard(row)
      return answer
    }
    const written = await writeAll(target, key, source, {
      limit: typed.limit,
      declared: input.declaredBytes,
      check: contentCheck(typed.mediaType),
    })
    if ('failure' in written) return given(written)
    let mediaType = typed.mediaType
    if (isOffice(mediaType)) {
      const fits = await officeFits(target, row, written.ok.bytes)
      if (fits === null) return given(unavailable('store'))
      if (!fits && !typed.recognized) return given(fail({ kind: 'type-mismatch' }))
      if (!fits) mediaType = UNTYPED
    }
    const settled = await objects.settle({
      row: { ...row, mediaType },
      digest: written.ok.digest,
      bytes: written.ok.bytes,
      facts: FILE_FACTS,
      holder: input.holder,
    })
    if ('ok' in settled) return settled
    return settled.failure.kind === 'not-uploading' ? unavailable('index') : fail(settled.failure)
  }

  /** A picture or a recording is measured: it is read whole, within the limit of its type. */
  async function measured(
    input: Put,
    source: Arriving,
    typed: Readonly<{ mediaType: string; shown: string | null; limit: number }>,
  ): ReturnType<Custody['put']> {
    const tenant = tenantText(input.tenant)
    const bytes = await source.whole(typed.limit)
    if (bytes === null) return fail({ kind: 'too-large', limit: typed.limit })
    if (input.declaredBytes !== undefined && bytes.byteLength !== input.declaredBytes)
      return unavailable(
        'source',
        `${bytes.byteLength} bytes came, not the ${input.declaredBytes} declared`,
      )
    const facts = await objects.measure(typed.mediaType, bytes, typed.shown ?? undefined)
    if ('ok' in facts)
      return objects.keep({
        tenant,
        mediaType: typed.mediaType,
        bytes,
        facts: facts.ok,
        holder: input.holder,
      })
    if (typed.shown === null) return facts
    const limit = config.productMaxBytes.file
    if (bytes.byteLength > limit) return fail({ kind: 'too-large', limit })
    return objects.keep({
      tenant,
      mediaType: UNTYPED,
      bytes,
      facts: FILE_FACTS,
      holder: input.holder,
    })
  }

  async function typedPut(input: Put, source: Arriving): ReturnType<Custody['put']> {
    const head = await source.head(HEAD_BYTES)
    const untyped = input.mediaType === UNTYPED
    const shown = untyped || signed(input.mediaType) ? await deps.detect(head) : null
    const recognized =
      untyped && shown !== null && shown !== UNTYPED && acceptsMediaType(shown) ? shown : null
    const mediaType = recognized ?? input.mediaType
    const limit = config.productMaxBytes[modalityOf(mediaType)]
    if (input.declaredBytes !== undefined && input.declaredBytes > limit)
      return fail({ kind: 'too-large', limit })
    if (measuredWhole(mediaType))
      return measured(input, source, { mediaType, shown: recognized, limit })
    if (!untyped && signed(mediaType) && shown !== mediaType) return fail({ kind: 'type-mismatch' })
    return streamed(input, source, { mediaType, recognized: recognized !== null, limit })
  }

  /** Stores a product a referrer inside the server brings and holds it for that referrer. */
  async function put(input: Put): ReturnType<Custody['put']> {
    if (!acceptsMediaType(input.mediaType)) return fail({ kind: 'unsupported-type' })
    const source = arriving(input.bytes)
    try {
      return await typedPut(input, source)
    } catch (error) {
      if (error instanceof SourceFailed) return unavailable('source', error.message)
      throw error
    } finally {
      await source.close()
    }
  }

  return { put }
}

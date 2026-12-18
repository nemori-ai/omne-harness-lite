import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ByteStore } from '@omne-harness/media-contract'
import { ProcessCrashed } from '@omne-harness/media-contract/testing'
import { MP4, T1, digestOf, failureOf, holder, ok, png, tenantText, world } from './world.ts'

const MIB = 1024 * 1024
/** The segment a server-side store writes, as the media specification gives it. */
const PART = 4 * MIB
const BIG = { image: 64, voice: 64, video: 16 * 1024 * MIB, file: 16 * 1024 * MIB }

function random(seed: number) {
  let state = seed >>> 0
  return (n: number) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    return Math.floor((state / 2 ** 32) * n)
  }
}
function filled(size: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(size)
  const next = random(seed)
  for (let at = 0; at < size; at += 4096) bytes[at] = next(256)
  return bytes
}
async function* cut(bytes: Uint8Array, sizes: () => number): AsyncIterable<Uint8Array> {
  for (let at = 0; at < bytes.byteLength;) {
    const size = Math.max(1, sizes())
    yield bytes.subarray(at, at + size)
    at += size
  }
}
/** `total` bytes in fresh chunks of `chunk`, starting with `head`; it throws when it reaches `failAt`. */
async function* generated(
  total: number,
  chunk: number,
  head = new Uint8Array(0),
  failAt = Infinity,
): AsyncIterable<Uint8Array> {
  let sent = 0
  if (head.byteLength > 0) {
    yield head
    sent += head.byteLength
  }
  while (sent < total) {
    if (sent >= failAt) throw new Error('the disk under the source went away')
    const size = Math.min(chunk, total - sent)
    yield new Uint8Array(size).fill(sent & 0xff)
    sent += size
  }
}

/** A store that keeps no bytes: it counts what it is given, and the largest piece it ever held. */
function countingStore(): ByteStore & { appended: number; largest: number; begun: number } {
  const sizes = new Map<string, number>()
  const store = {
    name: 'memory',
    appended: 0,
    largest: 0,
    begun: 0,
    async begin(key: string) {
      store.begun += 1
      sizes.set(`write:${key}`, 0)
      return succeed({ write: `write:${key}` })
    },
    async append(write: string, _sequence: number, part: Uint8Array) {
      store.appended += part.byteLength
      store.largest = Math.max(store.largest, part.byteLength)
      sizes.set(write, (sizes.get(write) ?? 0) + part.byteLength)
      return succeed(null)
    },
    async seal(write: string) {
      return succeed({ bytes: sizes.get(write) ?? 0 })
    },
    async open() {
      return fail({ kind: 'not-found' as const })
    },
    async remove() {
      return succeed(null)
    },
    async abort() {
      return succeed(null)
    },
  }
  return store
}

/** Nothing a referrer could name is left: no live row and no sealed bytes. */
async function nothingLeft(w: ReturnType<typeof world>) {
  expect(await w.liveKeys()).toEqual([])
  for (const row of ok(await w.index.listDeleting(tenantText(T1), 100)))
    expect(row.state).toBe('deleting')
  for (let key = 0; key < 16; key += 1)
    expect(
      failureOf(await w.index.readLive(key.toString(16).padStart(32, '0'), tenantText(T1))),
    ).toBe('not-found')
}

describe('a product is written as it arrives (C5)', () => {
  it('reads back the same bytes and digest, whatever its size and wherever the source cuts it', async () => {
    const next = random(2383)
    for (let n = 0; n < 12; n += 1) {
      const size = n < 3 ? [0, 1, PART][n]! : next(3 * PART)
      const bytes = filled(size, n)
      const w = world({ productMaxBytes: BIG })
      const sizes = n % 2 === 0 ? () => 1 + next(3 * MIB) : () => 1 + next(64 * 1024)
      const put = ok(
        await w.media.custody.put({
          tenant: T1,
          mediaType: 'application/octet-stream',
          bytes: cut(bytes, sizes),
          holder: holder(`call-${n}`),
        }),
      )
      expect(put.ref.bytes, `case ${n}`).toBe(String(size))
      expect(put.ref.digest, `case ${n}`).toBe(digestOf(bytes))
      const read = ok(await w.media.variants.open({ tenant: T1, ref: put.ref, target: null }))
      expect(Buffer.compare(read.bytes, bytes), `case ${n}`).toBe(0)
      expect(w.medium.writes.size).toBe(0)
    }
  }, 60_000)

  it(
    'writes segments of at most 4 MiB and holds a constant amount however large the video',
    {
      tags: ['slow'],
      timeout: 120_000,
    },
    async () => {
      // slow: half a gigabyte goes through the digest.
      const store = countingStore()
      const w = world({ productMaxBytes: BIG, stores: [store] })
      const total = 512 * MIB
      // What is held is what survives a collection: garbage the collector has not reached yet is not held.
      setFlagsFromString('--expose-gc')
      const collect = runInNewContext('gc') as () => void
      const held = () => {
        collect()
        const now = process.memoryUsage()
        return now.heapUsed + now.arrayBuffers
      }
      const before = held()
      let peak = 0
      let chunks = 0
      async function* sampled() {
        for await (const chunk of generated(total, MIB, MP4)) {
          chunks += 1
          if (chunks % 16 === 0) peak = Math.max(peak, held() - before)
          yield chunk
        }
      }
      const put = ok(
        await w.media.custody.put({
          tenant: T1,
          mediaType: 'video/mp4',
          bytes: sampled(),
          holder: holder('call-v'),
        }),
      )
      expect(put.ref.bytes).toBe(String(total))
      expect([store.appended, store.largest]).toEqual([total, PART])
      expect(peak).toBeLessThanOrEqual(64 * MIB)
    },
  )

  it('keeps an MP4 of 100 MiB that came as of no type as video/mp4, over the limit of a file', async () => {
    const store = countingStore()
    const w = world({ productMaxBytes: { ...BIG, file: 32 * MIB }, stores: [store] })
    const put = ok(
      await w.media.custody.put({
        tenant: T1,
        mediaType: 'application/octet-stream',
        bytes: generated(100 * MIB, MIB, MP4),
        holder: holder('call-u'),
      }),
    )
    expect([put.ref.mediaType, put.ref.bytes]).toEqual(['video/mp4', String(100 * MIB)])
  })

  it('refuses bytes of no type over the limit of the type they show, with that limit', async () => {
    const w = world({ productMaxBytes: { image: 8, voice: 64, video: 64, file: 64 } })
    expect(
      await w.media.custody.put({
        tenant: T1,
        mediaType: 'application/octet-stream',
        bytes: cut(png(4, 3, 7), () => 5),
        holder: holder('call-u'),
      }),
    ).toEqual({ failure: { kind: 'too-large', limit: 8 } })
    await nothingLeft(w)
  })

  it('refuses a declared count over the limit before it begins a write', async () => {
    const store = countingStore()
    const w = world({ productMaxBytes: { ...BIG, video: 10 * MIB }, stores: [store] })
    expect(
      await w.media.custody.put({
        tenant: T1,
        mediaType: 'video/mp4',
        bytes: generated(11 * MIB, MIB, MP4),
        declaredBytes: 11 * MIB,
        holder: holder('call-d'),
      }),
    ).toEqual({ failure: { kind: 'too-large', limit: 10 * MIB } })
    expect([store.begun, store.appended]).toEqual([0, 0])
  })

  it('stores nothing when the bytes that came are not the count declared', async () => {
    const w = world({ productMaxBytes: BIG })
    for (const declaredBytes of [5 * MIB, 7 * MIB]) {
      const answer = await w.media.custody.put({
        tenant: T1,
        mediaType: 'video/mp4',
        bytes: generated(6 * MIB, MIB, MP4),
        declaredBytes,
        holder: holder('call-d'),
      })
      expect(failureOf(answer), String(declaredBytes)).toBe('unavailable')
      expect(answer).toMatchObject({ failure: { dependency: 'source' } })
    }
    await nothingLeft(w)
  })

  it('uploads keep the limits of uploads: a product limit does not move them (I-3)', async () => {
    const w = world({ productMaxBytes: BIG })
    expect(
      await w.media.uploads.begin({
        tenant: T1,
        upload: 'up',
        mediaType: 'video/mp4',
        bytes: 65,
      }),
    ).toEqual({ failure: { kind: 'too-large', limit: 64 } })
  })

  it('checks text, JSON and Office as they arrive or once sealed, and never reads them whole', async () => {
    const w = world({ productMaxBytes: BIG })
    const put = (mediaType: string, bytes: Uint8Array) =>
      w.media.custody.put({
        tenant: T1,
        mediaType,
        bytes: cut(bytes, () => 4099),
        holder: holder('call-t'),
      })
    const json = new TextEncoder().encode(`[${'1,'.repeat(3 * MIB)}2]`)
    expect(ok(await put('application/json', json)).ref.bytes).toBe(String(json.byteLength))
    expect(failureOf(await put('application/json', json.subarray(0, -1)))).toBe('type-mismatch')
    expect(failureOf(await put('text/csv', new Uint8Array([0x61, 0xc3])))).toBe('type-mismatch')
    expect(
      failureOf(
        await put(
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          new Uint8Array([0x50, 0x4b, 3, 4, ...new Uint8Array(40)]),
        ),
      ),
    ).toBe('type-mismatch')
    expect(await w.liveKeys()).toHaveLength(1)
  })
})

describe('a product that fails on the way leaves nothing a referrer can name (C6)', () => {
  const PARTS = 3 * PART + 1

  it('a source that throws at its k-th chunk: unavailable with the reason, nothing left', async () => {
    for (const k of [0, 2, 9]) {
      const w = world({ productMaxBytes: BIG })
      const answer = await w.media.custody.put({
        tenant: T1,
        mediaType: 'video/mp4',
        bytes: generated(PARTS, MIB, MP4, k * MIB),
        holder: holder('call-s'),
      })
      expect(answer, `chunk ${k}`).toEqual({
        failure: {
          kind: 'unavailable',
          dependency: 'source',
          reason: 'the disk under the source went away',
        },
      })
      await nothingLeft(w)
      expect(w.medium.writes.size).toBe(0)
    }
  })

  it('an append that cannot be written at segment k (a full disk): unavailable with the reason of the store', async () => {
    for (const k of [0, 1, 3]) {
      const w = world({ productMaxBytes: BIG })
      let appends = 0
      w.faults.hooks.set('append', async (real, ...args) =>
        appends++ === k
          ? fail({ kind: 'unavailable', diagnostic: 'ENOSPC' })
          : real(...(args as never[])),
      )
      const answer = await w.media.custody.put({
        tenant: T1,
        mediaType: 'video/mp4',
        bytes: generated(PARTS, MIB, MP4),
        holder: holder('call-e'),
      })
      expect(answer, `segment ${k}`).toEqual({
        failure: { kind: 'unavailable', dependency: 'store', reason: 'ENOSPC' },
      })
      w.faults.hooks.clear()
      await nothingLeft(w)
      expect(w.medium.writes.size).toBe(0)
    }
  })

  it('a seal whose outcome is not known: unknown, and no reference', async () => {
    const w = world({ productMaxBytes: BIG })
    w.faults.methods.set('seal', 'unknown')
    expect(
      await w.media.custody.put({
        tenant: T1,
        mediaType: 'video/mp4',
        bytes: generated(PARTS, MIB, MP4),
        holder: holder('call-u'),
      }),
    ).toEqual({ failure: { kind: 'outcome-unknown' } })
    w.faults.methods.clear()
    await nothingLeft(w)
  })

  it('a count over the product limit: refused with the limit, the write given up', async () => {
    const w = world({ productMaxBytes: { ...BIG, video: 2 * PART } })
    expect(
      await w.media.custody.put({
        tenant: T1,
        mediaType: 'video/mp4',
        bytes: generated(PARTS, MIB, MP4),
        holder: holder('call-o'),
      }),
    ).toEqual({ failure: { kind: 'too-large', limit: 2 * PART } })
    await nothingLeft(w)
    expect(w.medium.writes.size).toBe(0)
  })

  it('a process that dies between two appends: the row stays uploading and the sweep takes it when its time is over', async () => {
    const w = world({ productMaxBytes: BIG })
    w.crash.at({ method: 'append', when: 'before', nth: 2 })
    await expect(
      w.media.custody.put({
        tenant: T1,
        mediaType: 'video/mp4',
        bytes: generated(PARTS, MIB, MP4),
        holder: holder('call-c'),
      }),
    ).rejects.toBeInstanceOf(ProcessCrashed)
    expect(w.medium.writes.size).toBe(1)
    const after = w.restart()
    await nothingLeft(w)
    w.advance(61_000)
    expect(ok(await after.custody.sweep({ tenant: T1, limit: 10 }))).toEqual({
      removed: 1,
      more: false,
      next: null,
    })
    expect([w.medium.writes.size, w.medium.sealed.size]).toEqual([0, 0])
    expect(ok(await w.index.listDeleting(tenantText(T1), 10))).toEqual([])
  })
})

describe('a page of a large original (C10 on the server side)', () => {
  it(
    'is read after a digest taken as the original streams by, never the original whole',
    {
      tags: ['slow'],
      timeout: 120_000,
    },
    async () => {
      // slow: a quarter of a gigabyte goes through the digest twice.
      setFlagsFromString('--expose-gc')
      const collect = runInNewContext('gc') as () => void
      const held = () => {
        collect()
        const now = process.memoryUsage()
        return now.heapUsed + now.arrayBuffers
      }
      const total = 256 * MIB
      const chunkAt = (at: number, size: number) => new Uint8Array(size).fill((at / MIB) & 0xff)
      async function* content(from: number, to: number) {
        for (let at = from; at < to; at += Math.min(MIB, to - at))
          yield chunkAt(at, Math.min(MIB, to - at))
      }
      const before = held()
      let peak = 0
      let chunks = 0
      const store: ByteStore = {
        ...countingStore(),
        async open(_key, range) {
          const from = range?.offset ?? 0
          const to = Math.min(total, from + (range?.length ?? total))
          async function* sampled() {
            for await (const chunk of content(from, to)) {
              chunks += 1
              if (chunks % 16 === 0) peak = Math.max(peak, held() - before)
              yield chunk
            }
          }
          return succeed(sampled())
        },
      }
      const w = world({ productMaxBytes: BIG, stores: [store] })
      const put = ok(
        await w.media.custody.put({
          tenant: T1,
          mediaType: 'application/octet-stream',
          bytes: content(0, total),
          holder: holder('call-p'),
        }),
      )
      const page = ok(
        await w.media.reads.page({
          tenant: T1,
          ref: put.ref,
          offset: 3 * MIB,
          limit: 64,
          target: null,
        }),
      )
      expect([page.part.byteLength, page.part[0], page.next]).toEqual([8, 3, 3 * MIB + 8])
      expect(chunks).toBeGreaterThan(200)
      expect(peak).toBeLessThanOrEqual(64 * MIB)
    },
  )
})

describe('the source of a product, as media reads it (C5)', () => {
  it('keeps what it holds of a source that fills the same buffer again', async () => {
    const bytes = filled(3 * MIB + 5, 9)
    async function* reused() {
      const buffer = new Uint8Array(256 * 1024)
      for (let at = 0; at < bytes.byteLength; at += buffer.byteLength) {
        const piece = bytes.subarray(at, at + buffer.byteLength)
        buffer.set(piece)
        yield buffer.subarray(0, piece.byteLength)
      }
    }
    for (const mediaType of ['application/octet-stream', 'image/png'] as const) {
      const w = world({
        productMaxBytes: BIG,
        maxBytes: { image: 64, voice: 64, video: 64, file: 64 },
      })
      const source = mediaType === 'image/png' ? png(4, 3, 7) : bytes
      async function* given() {
        if (mediaType === 'image/png') yield source
        else yield* reused()
      }
      const put = ok(
        await w.media.custody.put({ tenant: T1, mediaType, bytes: given(), holder: holder('c') }),
      )
      expect(put.ref.digest, mediaType).toBe(digestOf(source))
    }
  })

  it('tells a source it stopped reading that no more is wanted', async () => {
    const w = world({ productMaxBytes: { ...BIG, video: 2 * MIB } })
    let closed = false
    async function* watched() {
      try {
        yield* generated(8 * MIB, MIB, MP4)
      } finally {
        closed = true
      }
    }
    expect(
      failureOf(
        await w.media.custody.put({
          tenant: T1,
          mediaType: 'video/mp4',
          bytes: watched(),
          holder: holder('c'),
        }),
      ),
    ).toBe('too-large')
    expect(closed).toBe(true)
  })

  it('a store that cannot begin the write of a video: unavailable with its reason, nothing left', async () => {
    const w = world({ productMaxBytes: BIG })
    w.faults.methods.set('begin', 'unavailable')
    expect(
      await w.media.custody.put({
        tenant: T1,
        mediaType: 'video/mp4',
        bytes: generated(5 * MIB, MIB, MP4),
        holder: holder('c'),
      }),
    ).toEqual({ failure: { kind: 'unavailable', dependency: 'store', reason: 'begin is off' } })
    w.faults.methods.clear()
    await nothingLeft(w)
  })
})

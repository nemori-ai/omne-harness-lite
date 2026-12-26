import { describe, expect, it } from 'vitest'
import { ProcessCrashed } from '@omne-harness/media-contract/testing'
import {
  T1,
  MP4,
  digestOf,
  failureOf,
  holder,
  mp3,
  ok,
  pdf,
  png,
  tenantText,
  world,
} from './world.ts'

const IMAGE = png(4, 3, 7)
/** The instant this long after the clock of the world started. */
const after = (ms: number): string =>
  new Date(Date.parse('2026-10-19T00:00:00.000Z') + ms).toISOString()
async function* chunks(bytes: Uint8Array, size = 5): AsyncIterable<Uint8Array> {
  for (let at = 0; at < bytes.byteLength; at += size) yield bytes.subarray(at, at + size)
}

describe('a product a referrer puts', () => {
  it('is stored and held in one step, and read back the same', async () => {
    const w = world()
    const put = ok(
      await w.media.custody.put({
        tenant: T1,
        mediaType: 'image/png',
        bytes: chunks(IMAGE),
        holder: holder('call-1'),
      }),
    )
    expect(put.facts).toEqual({ kind: 'image', widthPixels: 4, heightPixels: 3 })
    expect(put.ref).toMatchObject({ storage: 'memory', bytes: '11', digest: digestOf(IMAGE) })
    expect(ok(await w.media.custody.describe({ tenant: T1, ref: put.ref })).state).toBe('held')
    expect(
      ok(await w.media.variants.open({ tenant: T1, ref: put.ref, target: null })).bytes,
    ).toEqual(IMAGE)
    w.advance(10 * 600_000)
    expect(ok(await w.media.custody.sweep({ tenant: T1, limit: 10 }))).toEqual({
      removed: 0,
      more: false,
      next: null,
    })
  })

  it('of the same bytes as a staged medium merges into it and holds it', async () => {
    const w = world()
    const staged = await w.staged(T1, 'up', IMAGE)
    const put = ok(
      await w.media.custody.put({
        tenant: T1,
        mediaType: 'image/png',
        bytes: chunks(IMAGE),
        holder: holder('call-1'),
      }),
    )
    expect(put.ref).toEqual(staged.ref)
    expect(await w.liveKeys()).toEqual([staged.ref.key])
    expect(ok(await w.index.readLive(staged.ref.key, tenantText(T1)))).toMatchObject({
      state: 'held',
      holderCount: 1,
    })
  })

  it('an upload of the same bytes merges into it, and its commit again recalls the reference of the product', async () => {
    const w = world()
    const product = ok(
      await w.media.custody.put({
        tenant: T1,
        mediaType: 'image/png',
        bytes: chunks(IMAGE),
        holder: holder('call-1'),
      }),
    )
    const first = await w.staged(T1, 'up', IMAGE)
    const again = ok(
      await w.media.uploads.commit({ tenant: T1, upload: 'up', digest: digestOf(IMAGE) }),
    )
    expect([first.ref, again.ref]).toEqual([product.ref, product.ref])
    expect(await w.liveKeys()).toEqual([product.ref.key])
  })

  it.each([
    ['delivered first', true],
    ['uploaded first', false],
  ])(
    'the same bytes under another type are another medium, each of its own type (%s)',
    async (_, first) => {
      const w = world()
      const bytes = new TextEncoder().encode('{"type":"excalidraw"}')
      const deliver = async () =>
        ok(
          await w.media.custody.put({
            tenant: T1,
            mediaType: 'application/octet-stream',
            bytes: chunks(bytes),
            holder: holder('call-1'),
          }),
        ).ref
      let ups = 0
      const upload = async () =>
        (await w.staged(T1, `up-${String((ups += 1))}`, bytes, 'text/plain')).ref
      const before = first ? await deliver() : await upload()
      const [delivered, uploaded] = first ? [before, await upload()] : [await deliver(), before]
      expect([delivered.mediaType, uploaded.mediaType]).toEqual([
        'application/octet-stream',
        'text/plain',
      ])
      expect(await w.liveKeys()).toHaveLength(2)
      expect([(await deliver()).key, (await upload()).key]).toEqual([delivered.key, uploaded.key])
      expect(await w.liveKeys()).toHaveLength(2)
    },
  )

  it('takes a video and puts it in a file block', async () => {
    const w = world()
    const video = ok(
      await w.media.custody.put({
        tenant: T1,
        mediaType: 'video/mp4',
        bytes: chunks(MP4),
        holder: holder('call-v'),
      }),
    )
    expect(video.facts).toEqual({ kind: 'file' })
  })

  it('takes an mp3 and puts it in a voice block with its length', async () => {
    const w = world({ productMaxBytes: { image: 64, voice: 65_536, video: 64, file: 64 } })
    const voice = ok(
      await w.media.custody.put({
        tenant: T1,
        mediaType: 'audio/mpeg',
        bytes: chunks(mp3()),
        holder: holder('call-s'),
      }),
    )
    expect(voice.facts).toEqual({
      kind: 'voice',
      durationMs: 1000,
      sampleRate: 44_100,
      channels: 2,
    })
  })

  const untyped = (w: ReturnType<typeof world>, bytes: Uint8Array) =>
    w.media.custody.put({
      tenant: T1,
      mediaType: 'application/octet-stream',
      bytes: chunks(bytes),
      holder: holder('call-u'),
    })
  const text = (value: string) => new TextEncoder().encode(value)

  it('keeps bytes that came as of no type as the type their signature shows, with its facts', async () => {
    const w = world()
    const video = ok(await untyped(w, MP4))
    expect(video.ref.mediaType).toBe('video/mp4')
    expect(video.facts).toEqual({ kind: 'file' })
    const image = ok(await untyped(w, IMAGE))
    expect(image.ref.mediaType).toBe('image/png')
    expect(image.facts).toEqual({ kind: 'image', widthPixels: 4, heightPixels: 3 })
  })

  it.each([
    ['show no type', text('plain words')],
    ['show a type this group does not take in', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1])],
    ['show a picture that is over what is decoded', png(201, 1)],
    ['show a picture that cannot be read', png(4, 255)],
  ])('keeps bytes of no type as they came when they %s', async (_, bytes) => {
    const w = world()
    const kept = ok(await untyped(w, bytes))
    expect(kept.ref.mediaType).toBe('application/octet-stream')
    expect(kept.facts).toEqual({ kind: 'file' })
  })

  it('takes a picture of a type it does not measure, and keeps it without a width and a height', async () => {
    const w = world()
    const gif = ok(
      await w.media.custody.put({
        tenant: T1,
        mediaType: 'image/gif',
        bytes: chunks(text('GIF89a moving')),
        holder: holder('call-g'),
      }),
    )
    expect(gif.ref.mediaType).toBe('image/gif')
    expect(gif.facts).toEqual({ kind: 'file' })
  })

  it('over the limit, of an unknown type or of another type than declared is refused and leaves nothing', async () => {
    const w = world()
    const put = (mediaType: string, bytes: Uint8Array) =>
      w.media.custody.put({ tenant: T1, mediaType, bytes: chunks(bytes), holder: holder('c') })
    expect(await put('application/pdf', pdf('x'.repeat(80)))).toEqual({
      failure: { kind: 'too-large', limit: 64 },
    })
    expect(failureOf(await put('audio/ogg', IMAGE))).toBe('unsupported-type')
    expect(failureOf(await put('video/mp4', IMAGE))).toBe('type-mismatch')
    expect(failureOf(await put('image/png', pdf('text')))).toBe('type-mismatch')
    expect(failureOf(await put('image/png', png(201, 1)))).toBe('over-budget')
    expect(await w.liveKeys()).toEqual([])
    expect(w.medium.writes.size).toBe(0)
  })
})

describe('a product put while a port does not answer', () => {
  const put = (w: ReturnType<typeof world>) =>
    w.media.custody.put({
      tenant: T1,
      mediaType: 'image/png',
      bytes: chunks(IMAGE),
      holder: holder('call-1'),
    })

  it.each(['begin', 'append', 'seal'])(
    'a store whose %s is off: unavailable, and neither bytes nor a row are left',
    async method => {
      const w = world()
      w.faults.methods.set(method, 'unavailable')
      expect(await put(w)).toEqual({
        failure: { kind: 'unavailable', dependency: 'store', reason: `${method} is off` },
      })
      w.faults.methods.clear()
      expect([w.medium.sealed.size, w.medium.writes.size]).toEqual([0, 0])
      expect(ok(await w.index.listDeleting(tenantText(T1), 10))).toEqual([])
      expect(ok(await put(w)).facts).toEqual({ kind: 'image', widthPixels: 4, heightPixels: 3 })
    },
  )

  it('takes exactly the limit of the medium', async () => {
    const w = world()
    const full = png(4, 3, 7).slice(0, 11)
    const padded = new Uint8Array(64)
    padded.set(full)
    async function* whole() {
      yield padded
    }
    const answer = await w.media.custody.put({
      tenant: T1,
      mediaType: 'image/png',
      bytes: whole(),
      holder: holder('call-1'),
    })
    expect(ok(answer).ref.bytes).toBe('64')
  })

  it('a row that was swept before the product was staged: unavailable, not a reference', async () => {
    const w = world()
    w.faults.methods.set('stageOrMerge', 'not-uploading')
    expect(await put(w)).toEqual({ failure: { kind: 'unavailable', dependency: 'index' } })
  })

  it('an index that is off or does not know: the answer says which, before and after the bytes are stored', async () => {
    const answers = {
      unavailable: { failure: { kind: 'unavailable', dependency: 'index' } },
      unknown: { failure: { kind: 'outcome-unknown' } },
    }
    for (const method of ['insertUploading', 'stageOrMerge'])
      for (const fault of ['unavailable', 'unknown'] as const) {
        const w = world()
        w.faults.methods.set(method, fault)
        expect(await put(w)).toEqual(answers[fault])
      }
  })
})

describe('hold and describe', () => {
  it('refuse a reference whose items are not those of the medium', async () => {
    const w = world()
    const { ref } = await w.staged(T1, 'up', IMAGE)
    for (const wrong of [
      { ...ref, digest: 'sha256:other' },
      { ...ref, bytes: '12' },
      { ...ref, mediaType: 'image/webp' },
      { ...ref, storage: 'elsewhere' },
      { ...ref, key: 'not-a-key' },
    ]) {
      expect(await w.media.custody.hold({ tenant: T1, ref: wrong, holder: holder('w') })).toEqual({
        failure: { kind: 'invalid-reference' },
      })
      expect(failureOf(await w.media.custody.describe({ tenant: T1, ref: wrong }))).toBe(
        'invalid-reference',
      )
    }
    expect(ok(await w.media.custody.describe({ tenant: T1, ref })).state).toBe('staged')
  })
})

describe('hold, describe and sweep while the index does not answer', () => {
  const staged = async () => {
    const w = world()
    return { w, ...(await w.staged(T1, 'up', IMAGE)) }
  }

  it('describe answers the name an upload was begun with; the same bytes begun under another name keep the first', async () => {
    const w = world()
    const bytes = pdf('季度报告')
    const first = await w.staged(T1, 'named-1', bytes, 'application/pdf', '季度报告.pdf')
    expect(ok(await w.media.custody.describe({ tenant: T1, ref: first.ref })).name).toBe(
      '季度报告.pdf',
    )
    const again = await w.staged(T1, 'named-2', bytes, 'application/pdf', '另一个名字.pdf')
    expect(again.ref).toEqual(first.ref)
    expect(ok(await w.media.custody.describe({ tenant: T1, ref: again.ref })).name).toBe(
      '季度报告.pdf',
    )
    const plain = await w.staged(T1, 'plain', png(2, 2, 1))
    expect(ok(await w.media.custody.describe({ tenant: T1, ref: plain.ref }))).not.toHaveProperty(
      'name',
    )
  })

  it('describe answers the state and the facts, and nothing else', async () => {
    const { w, ref } = await staged()
    const facts = { kind: 'image', widthPixels: 4, heightPixels: 3 }
    expect(await w.media.custody.describe({ tenant: T1, ref })).toEqual({
      ok: { state: 'staged', facts },
    })
    ok(await w.media.custody.hold({ tenant: T1, ref, holder: holder('s1') }))
    expect(await w.media.custody.describe({ tenant: T1, ref })).toEqual({
      ok: { state: 'held', facts },
    })
  })

  it.each([
    ['unavailable', { failure: { kind: 'unavailable', dependency: 'index' } }],
    ['unknown', { failure: { kind: 'outcome-unknown' } }],
  ])(
    'a hold the index answers %s: the answer says so, not that the reference is invalid',
    async (fault, answer) => {
      const { w, ref } = await staged()
      w.faults.methods.set('holdIfLive', fault)
      expect(await w.media.custody.hold({ tenant: T1, ref, holder: holder('s1') })).toEqual(answer)
    },
  )

  it.each([
    ['earliestExpiry', 'unavailable', { failure: { kind: 'unavailable', dependency: 'index' } }],
    [
      'markDeletingIfExpired',
      'unavailable',
      { failure: { kind: 'unavailable', dependency: 'index' } },
    ],
    ['markDeletingIfExpired', 'unknown', { failure: { kind: 'outcome-unknown' } }],
    ['listDeleting', 'unavailable', { failure: { kind: 'unavailable', dependency: 'index' } }],
  ])('a sweep while %s answers %s says so', async (method, fault, answer) => {
    const { w } = await staged()
    w.advance(601_000)
    w.faults.methods.set(method, fault)
    expect(await w.media.custody.sweep({ tenant: T1, limit: 10 })).toEqual(answer)
  })

  it('a sweep that finds nothing due yet does not ask for the conditional write', async () => {
    const { w } = await staged()
    w.advance(599_000)
    w.faults.methods.set('markDeletingIfExpired', 'unavailable')
    expect(await w.media.custody.sweep({ tenant: T1, limit: 10 })).toEqual({
      ok: { removed: 0, more: false, next: after(600_000) },
    })
  })
})

describe('the sweep and a hold at the same moment (ME-3, ME-4)', () => {
  it('whichever comes first, a medium that was held is never deleted', async () => {
    for (const first of ['hold', 'sweep'] as const) {
      const w = world()
      const { ref } = await w.staged(T1, 'up', IMAGE)
      w.advance(601_000)
      const hold = () => w.media.custody.hold({ tenant: T1, ref, holder: holder('w') })
      const sweep = () => w.media.custody.sweep({ tenant: T1, limit: 10 })
      const [held] =
        first === 'hold'
          ? await Promise.all([hold(), sweep()])
          : (await Promise.all([sweep(), hold()])).reverse()
      const read = await w.media.variants.open({ tenant: T1, ref, target: null })
      if ('ok' in held!) expect(ok(read).bytes, first).toEqual(IMAGE)
      else {
        expect(failureOf(held!), first).toBe('invalid-reference')
        expect(failureOf(read), first).toBe('invalid-reference')
      }
    }
  })

  it('a hold that ended before the sweep keeps the medium; a sweep that ended first refuses the hold', async () => {
    const kept = world()
    const first = await kept.staged(T1, 'up', IMAGE)
    kept.advance(601_000)
    ok(await kept.media.custody.hold({ tenant: T1, ref: first.ref, holder: holder('w') }))
    expect(ok(await kept.media.custody.sweep({ tenant: T1, limit: 10 }))).toEqual({
      removed: 0,
      more: false,
      next: null,
    })
    expect(
      ok(await kept.media.variants.open({ tenant: T1, ref: first.ref, target: null })).bytes,
    ).toEqual(IMAGE)

    const gone = world()
    const second = await gone.staged(T1, 'up', IMAGE)
    gone.advance(601_000)
    expect(ok(await gone.media.custody.sweep({ tenant: T1, limit: 10 }))).toEqual({
      removed: 1,
      more: false,
      next: null,
    })
    expect(
      await gone.media.custody.hold({ tenant: T1, ref: second.ref, holder: holder('w') }),
    ).toEqual({ failure: { kind: 'invalid-reference' } })
  })

  it('a sweep takes at most its limit and says that more is left', async () => {
    const w = world()
    for (const [n, name] of ['a', 'b', 'c'].entries()) await w.staged(T1, name, png(1, 1, n))
    w.advance(601_000)
    expect(ok(await w.media.custody.sweep({ tenant: T1, limit: 2 }))).toEqual({
      removed: 2,
      more: true,
      next: after(600_000),
    })
    expect(ok(await w.media.custody.sweep({ tenant: T1, limit: 2 }))).toEqual({
      removed: 1,
      more: false,
      next: null,
    })
    expect(await w.liveKeys()).toEqual([])
  })
})

describe('a crash of the process (C8)', () => {
  it('before the commit answers: after the restart no reference names bytes that cannot be read (ME-1)', async () => {
    for (const point of [
      { method: 'seal', when: 'before' },
      { method: 'seal', when: 'after' },
      { method: 'stageOrMerge', when: 'before' },
      { method: 'stageOrMerge', when: 'after' },
    ] as const) {
      const w = world()
      await w.upload(T1, 'up', IMAGE)
      w.crash.at(point)
      await expect(
        w.media.uploads.commit({ tenant: T1, upload: 'up', digest: digestOf(IMAGE) }),
      ).rejects.toBeInstanceOf(ProcessCrashed)
      const after = w.restart()
      const status = ok(await after.uploads.status({ tenant: T1, upload: 'up' }))
      if (status.kind === 'committed')
        expect(
          ok(await after.variants.open({ tenant: T1, ref: status.committed.ref, target: null }))
            .bytes,
        ).toEqual(IMAGE)
      const committed = ok(
        await after.uploads.commit({ tenant: T1, upload: 'up', digest: digestOf(IMAGE) }),
      )
      expect(
        ok(await after.variants.open({ tenant: T1, ref: committed.ref, target: null })).bytes,
        JSON.stringify(point),
      ).toEqual(IMAGE)
      expect(await w.liveKeys()).toEqual([committed.ref.key])
    }
  })

  it('between deleting the bytes and deleting the row: after the restart the sweep goes on (ME-2, ME-7)', async () => {
    for (const point of [
      { method: 'markDeletingIfExpired', when: 'after' },
      { method: 'remove', when: 'before' },
      { method: 'remove', when: 'after' },
      { method: 'dropRow', when: 'before' },
    ] as const) {
      const w = world()
      const { ref } = await w.staged(T1, 'up', IMAGE)
      w.advance(601_000)
      w.crash.at(point)
      await expect(w.media.custody.sweep({ tenant: T1, limit: 10 })).rejects.toBeInstanceOf(
        ProcessCrashed,
      )
      const rows = ok(await w.index.listDeleting(tenantText(T1), 10)).map(row => row.key)
      for (const key of await w.liveKeys()) expect(rows, JSON.stringify(point)).toContain(key)
      const after = w.restart()
      expect(failureOf(await after.variants.open({ tenant: T1, ref, target: null }))).toBe(
        'invalid-reference',
      )
      expect(ok(await after.custody.sweep({ tenant: T1, limit: 10 }))).toEqual({
        removed: 1,
        more: false,
        next: null,
      })
      expect(await w.liveKeys()).toEqual([])
      expect(ok(await w.index.listDeleting(tenantText(T1), 10))).toEqual([])
    }
  })

  it('while an upload begins: the row is there before any byte, and the upload goes on after the restart', async () => {
    for (const point of [
      { method: 'insertUploading', when: 'after' },
      { method: 'begin', when: 'after' },
    ] as const) {
      const w = world()
      w.crash.at(point)
      await expect(
        w.media.uploads.begin({ tenant: T1, upload: 'up', mediaType: 'image/png', bytes: 11 }),
      ).rejects.toBeInstanceOf(ProcessCrashed)
      expect(ok(await w.index.readUpload(tenantText(T1), 'up')).state).toBe('uploading')
      w.restart()
      expect((await w.staged(T1, 'up', IMAGE)).ref.digest).toBe(digestOf(IMAGE))
    }
  })

  it('while a product is put: what the crash left has a row and is swept once its time is over', async () => {
    const w = world()
    w.crash.at({ method: 'seal', when: 'after' })
    await expect(
      w.media.custody.put({
        tenant: T1,
        mediaType: 'image/png',
        bytes: chunks(IMAGE),
        holder: holder('c'),
      }),
    ).rejects.toBeInstanceOf(ProcessCrashed)
    expect(await w.liveKeys()).toHaveLength(1)
    const after = w.restart()
    w.advance(61_000)
    expect(ok(await after.custody.sweep({ tenant: T1, limit: 10 }))).toEqual({
      removed: 1,
      more: false,
      next: null,
    })
    expect(await w.liveKeys()).toEqual([])
  })
})

it('holds published UTF-8 files and opaque bytes without changing their content', async () => {
  for (const [mediaType, bytes] of [
    ['text/markdown', new TextEncoder().encode('# Report')],
    ['text/html', new TextEncoder().encode('<h1>Report</h1>')],
    ['application/octet-stream', new Uint8Array([0, 255, 1])],
  ] as const) {
    const w = world()
    const put = ok(
      await w.media.custody.put({
        tenant: T1,
        mediaType,
        bytes: chunks(bytes),
        holder: holder('published'),
      }),
    )
    expect(put.facts).toEqual({ kind: 'file' })
    expect(
      ok(await w.media.variants.open({ tenant: T1, ref: put.ref, target: null })).bytes,
    ).toEqual(bytes)
    expect(ok(await w.media.custody.describe({ tenant: T1, ref: put.ref })).state).toBe('held')
  }
})

it('refuses malformed UTF-8 and invalid JSON before publishing', async () => {
  const w = world()
  for (const [mediaType, bytes] of [
    ['text/markdown', new Uint8Array([255])],
    ['application/json', new TextEncoder().encode('{broken')],
  ] as const)
    expect(
      failureOf(
        await w.media.custody.put({
          tenant: T1,
          mediaType,
          bytes: chunks(bytes),
          holder: holder('published'),
        }),
      ),
    ).toBe('type-mismatch')
  expect(await w.liveKeys()).toEqual([])
})

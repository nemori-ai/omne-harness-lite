import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { retrieveMedium, type SaveFile } from '../src/model/retrieve.ts'
import { uploadMedium } from '../src/model/upload.ts'
import { fakeMedia, TENANT, type FakeMedia } from './fixtures/fake-media.ts'

const BYTES = new Uint8Array(Array.from({ length: 23 }, (_, at) => at * 7))
const digestOf = (bytes: Uint8Array) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`

async function delivered(media: FakeMedia) {
  const outcome = await uploadMedium({
    client: media.client,
    tenant: TENANT,
    upload: 'up-1',
    mediaType: 'video/mp4',
    size: BYTES.byteLength,
    read: async () => ({ kind: 'bytes', bytes: BYTES }),
    progress: () => undefined,
    cancelled: () => false,
  })
  if (outcome.kind !== 'committed') throw new Error(outcome.kind)
  return outcome.ref
}

/** A writer as a host gives it: it keeps the digest of what it was given and says what became of the file. */
function writer(fail: { write?: number; digest?: string } = {}) {
  const state = {
    written: [] as number[],
    hash: createHash('sha256'),
    fate: 'open' as 'open' | 'kept' | 'discarded',
    /** Pages the client read and had not yet given to the writer, at most. */
    ahead: 0,
  }
  const save: SaveFile = async () => ({
    async write(part) {
      if (state.written.length === fail.write) throw new Error('ENOSPC: no space left on device')
      state.written.push(part.byteLength)
      state.hash.update(part)
    },
    async digest() {
      return fail.digest ?? `sha256:${state.hash.digest('hex')}`
    },
    async keep() {
      state.fate = 'kept'
    },
    async discard() {
      state.fate = 'discarded'
    },
  })
  return { state, save }
}

function retrieve(media: FakeMedia, ref: Awaited<ReturnType<typeof delivered>>, save?: SaveFile) {
  const progress: number[] = []
  const done = retrieveMedium({
    client: media.client,
    tenant: TENANT,
    ref,
    name: 'film.mp4',
    save,
    wholeMaxBytes: 16,
    progress: written => progress.push(written),
  })
  return { done, progress }
}

describe('取回边读边写（C8）', () => {
  it('一页读完就交给宿主写，写完核摘要再落到选好的位置，手里从不多于一页', async () => {
    const media = fakeMedia(4)
    const ref = { ...(await delivered(media)), digest: digestOf(BYTES) }
    const { state, save } = writer()
    let read = 0
    const client = {
      ...media.client,
      'read-media-page': async (body: Parameters<FakeMedia['client']['read-media-page']>[0]) => {
        read += 1
        state.ahead = Math.max(state.ahead, read - state.written.length)
        return media.client['read-media-page'](body)
      },
    } as FakeMedia['client']
    const { done, progress } = retrieve({ ...media, client }, ref, save)
    expect(await done).toEqual({ kind: 'saved' })
    expect(state.written).toEqual([4, 4, 4, 4, 4, 3])
    expect(progress).toEqual([4, 8, 12, 16, 20, 23])
    expect([state.fate, state.ahead]).toEqual(['kept', 1])
  })

  it('摘要对不上就删掉写下的文件，写明取回的与交付的版本对不上', async () => {
    const media = fakeMedia(4)
    const ref = await delivered(media)
    const { state, save } = writer({ digest: `sha256:${'0'.repeat(64)}` })
    expect(await retrieve(media, ref, save).done).toEqual({
      kind: 'failed',
      reason: '取回的内容与交付的版本对不上',
      again: true,
    })
    expect(state.fate).toBe('discarded')
  })

  it('中途断开或写不进本机：删掉写了一半的文件，写明原因，可以重试', async () => {
    const media = fakeMedia(4)
    const ref = await delivered(media)
    const cut = writer()
    let pages = 0
    const offline = {
      ...media.client,
      'read-media-page': async (body: Parameters<FakeMedia['client']['read-media-page']>[0]) => {
        pages += 1
        if (pages === 3) throw new Error('offline')
        return media.client['read-media-page'](body)
      },
    } as FakeMedia['client']
    expect(await retrieve({ ...media, client: offline }, ref, cut.save).done).toEqual({
      kind: 'failed',
      reason: '连不上服务，没有取完',
      again: true,
    })
    expect([cut.state.fate, cut.state.written]).toEqual(['discarded', [4, 4]])
    const full = writer({ write: 2 })
    expect(await retrieve(media, ref, full.save).done).toEqual({
      kind: 'failed',
      reason: '写不进本机：ENOSPC: no space left on device',
      again: true,
    })
    expect(full.state.fate).toBe('discarded')
  })

  it('人取消选位置：什么都不读，什么都不写', async () => {
    const media = fakeMedia(4)
    const ref = await delivered(media)
    const before = media.calls.length
    expect(await retrieve(media, ref, async () => null).done).toEqual({ kind: 'cancelled' })
    expect(media.calls.length).toBe(before)
  })

  it('宿主不能边读边写时，预览预算以内整读后交给宿主存下，超过的不读并写明', async () => {
    const media = fakeMedia(4)
    const ref = await delivered(media)
    const small = { ...ref, bytes: '16' }
    const before = media.calls.length
    expect(await retrieve(media, ref).done).toEqual({
      kind: 'failed',
      reason: '这个文件有 23 B，这个客户端只能取回 16 B 以内的文件',
      again: false,
    })
    expect(media.calls.length).toBe(before)
    URL.createObjectURL = () => 'blob:whole'
    expect(await retrieve(media, small).done).toMatchObject({
      kind: 'downloaded',
      name: 'film.mp4',
    })
  })
})

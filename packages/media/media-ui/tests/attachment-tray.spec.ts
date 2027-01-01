import { describe, expect, it, vi } from 'vitest'
import { AttachmentTray, type DraftOffer, type PickedFile } from '../src/model/attachment-tray.ts'
import { statusOf } from '../src/view/attachment-tray.tsx'
import { fakeMedia, TENANT, type FakeMedia } from './fixtures/fake-media.ts'

const picked = (name: string, bytes: number[], type = 'image/png'): PickedFile => ({
  name,
  type,
  size: bytes.length,
  read: async upTo => new Uint8Array(bytes.slice(0, upTo)),
})
const A = picked('a.png', [1, 2, 3, 4, 5])
const B = picked('b.png', [6, 7, 8])
/** The same file, read a little later: its upload begins after the others. */
const late = (file: PickedFile): PickedFile => ({
  ...file,
  read: async () => {
    await new Promise(resolve => setTimeout(resolve, 1))
    return file.read()
  },
})

async function settled(): Promise<void> {
  // The digest of the bytes is computed off the microtask queue: wait for timers too.
  for (let round = 0; round < 6; round += 1) await new Promise(resolve => setTimeout(resolve, 0))
}

function trayOver(media: FakeMedia, holder: 'there' | 'absent' = 'there') {
  const offers: DraftOffer[] = []
  const released: string[] = []
  let ids = 0
  const tray = new AttachmentTray({
    client: media.client,
    tenant: TENANT,
    session: 'ses_a',
    draft: 'draft-1',
    drafts: () =>
      holder === 'absent'
        ? null
        : { offer: offer => offers.push(offer), holds: () => () => undefined },
    newId: () => `id-${String((ids += 1))}`,
    preview: file => `blob:${file.name}`,
    release: url => released.push(url),
  })
  const shown = () => tray.read().map(each => [each.name, each.state.kind, each.preview] as const)
  const last = () => offers.at(-1)
  return { tray, offers, released, shown, last }
}
const refOf = (upload: string, bytes: number) => ({
  storage: 'memory',
  key: `key-${upload}`,
  mediaType: 'image/png',
  bytes: String(bytes),
  digest: `sha256:${upload}`,
})

describe('一份草稿的附件区', () => {
  it('选中的图片立刻出现并上传；传完之前告诉宿主没备好，传完交回它的引用', async () => {
    const media = fakeMedia(2)
    const { tray, shown, last, offers } = trayOver(media)
    tray.add([A])
    expect(shown()).toEqual([['a.png', 'uploading', 'blob:a.png']])
    expect(last()).toEqual({
      session: 'ses_a',
      draft: 'draft-1',
      source: 'media',
      attachments: [],
      ready: false,
      unfinished: ['a.png'],
    })
    await settled()
    expect(shown()).toEqual([['a.png', 'ready', 'blob:a.png']])
    expect(last()).toEqual({
      session: 'ses_a',
      draft: 'draft-1',
      source: 'media',
      attachments: [{ kind: 'image', ref: refOf('id-1', 5) }],
      ready: true,
      unfinished: [],
    })
    expect(offers.every(offer => offer.ready === (offer === last()))).toBe(true)
    expect(media.calls[0]?.body).toMatchObject({ upload: 'id-1', mediaType: 'image/png', bytes: 5 })
  })

  it('上传中显示传了多少；变化通知订阅者', async () => {
    const media = fakeMedia(2)
    const { tray } = trayOver(media)
    const seen: (number | string)[] = []
    tray.subscribe(() => {
      const [only] = tray.read()
      seen.push(only?.state.kind === 'uploading' ? only.state.sent : (only?.state.kind ?? 'none'))
    })
    tray.add([A])
    await settled()
    expect(seen).toEqual([0, 2, 4, 5, 'preparing', 'ready'])
  })

  it.each([
    ['先选的先发起', [A, B]],
    ['后选的先发起', [late(A), B]],
  ])(
    '一份失败时整份草稿没备好，交回的只有备好的；去掉失败的那份就备好了（%s）',
    async (_, files) => {
      const media = fakeMedia(2)
      // The two uploads start in no fixed order: the answer goes by what is asked, not by who asks first.
      const overLimit = (body: { bytes: number }) =>
        body.bytes === B.size ? { outcome: 'limited', body: { limit: 2 } } : undefined
      media.once('begin-upload', overLimit)
      media.once('begin-upload', overLimit)
      const { tray, shown, last } = trayOver(media)
      tray.add(files)
      await settled()
      expect(shown()).toEqual([
        ['a.png', 'ready', 'blob:a.png'],
        ['b.png', 'failed', 'blob:b.png'],
      ])
      const [, failed] = tray.read()
      expect(failed?.state).toEqual({ kind: 'failed', reason: '超过大小上限（最多 2 B）' })
      expect(last()).toMatchObject({ attachments: [{ ref: refOf('id-1', 5) }], ready: false })
      tray.remove(failed?.id ?? '')
      expect(shown()).toEqual([['a.png', 'ready', 'blob:a.png']])
      expect(last()).toMatchObject({ attachments: [{ ref: refOf('id-1', 5) }], ready: true })
    },
  )

  it('不支持的附件不上传，并显示原因', async () => {
    const media = fakeMedia(2)
    const { tray, last } = trayOver(media)
    tray.add([picked('archive.zip', [0x50, 0x4b, 3, 4, 20, 0], 'application/zip')])
    await settled()
    expect(tray.read()[0]?.state).toEqual({
      kind: 'failed',
      reason: '此格式不能作为会话附件',
    })
    expect(media.calls).toEqual([])
    expect(last()).toMatchObject({ attachments: [], ready: false })
  })

  const textual = (name: string, text: string, type = '') =>
    picked(name, [...new TextEncoder().encode(text)], type)

  it.each([
    ['系统给不出类型的', textual('结算流程.excalidraw', '{"type":"excalidraw"}')],
    ['系统把类型认成视频的', textual('main.ts', 'export const a = 1\n', 'video/mp2t')],
    ['类型不在名单上的', textual('serve.yaml', '名: 值\n', 'application/yaml')],
  ])('%s，读出来是文字就按文字上传，名字原样', async (_, file) => {
    const media = fakeMedia(1000)
    const { tray, shown, last } = trayOver(media)
    tray.add([file])
    await settled()
    expect(shown()).toEqual([[file.name, 'ready', null]])
    expect(media.calls[0]?.body).toMatchObject({
      mediaType: 'text/plain',
      name: file.name,
      bytes: file.size,
    })
    expect(last()).toMatchObject({ attachments: [{ kind: 'file' }], ready: true })
  })

  it.each([
    ['开头就有空字符', [0x61, 0, 0x62]],
    ['空字符在开头一段之后', [...new Uint8Array(70_000).fill(0x61), 0]],
  ])('没有名字也没有类型的二进制照旧不收（%s）', async (_, bytes) => {
    const media = fakeMedia(100_000)
    const { tray } = trayOver(media)
    tray.add([picked('blob', bytes, '')])
    await settled()
    expect(tray.read()[0]?.state).toEqual({ kind: 'failed', reason: '此格式不能作为会话附件' })
    expect(media.stored.size).toBe(0)
  })

  it('超过上限的文字先问大小：不把整份读出来，写明上限，不能重试', async () => {
    const media = fakeMedia(2)
    media.once('begin-upload', () => ({ outcome: 'limited', body: { limit: 32 * 1024 * 1024 } }))
    const reads: (number | undefined)[] = []
    const { tray } = trayOver(media)
    tray.add([
      {
        name: 'huge.log',
        type: '',
        size: 40 * 1024 * 1024,
        read: async to => {
          reads.push(to)
          return new Uint8Array(to ?? 0).fill(0x61)
        },
      },
    ])
    await settled()
    expect(tray.read()[0]?.state).toEqual({
      kind: 'failed',
      reason: '超过大小上限（最多 32.0 MB）',
    })
    expect(reads).toEqual([64 * 1024])
  })

  it('存成「不知道是什么」又没有转换件的，写明模型读不了，不交给会话', async () => {
    const media = fakeMedia(100)
    const untyped = { ...refOf('id-1', 5), mediaType: 'application/octet-stream' }
    media.once('commit-upload', () => ({
      outcome: 'succeeded',
      body: { ref: untyped, facts: { kind: 'file' } },
    }))
    const { tray, last } = trayOver(media)
    tray.add([textual('a.excalidraw', 'abcde')])
    await settled()
    expect(tray.read()[0]?.state).toEqual({ kind: 'failed', reason: '模型读不了这种文件' })
    expect(last()).toMatchObject({ attachments: [], ready: false })
  })

  it('读不出来的写明，能重试', async () => {
    const media = fakeMedia(2)
    const { tray } = trayOver(media)
    tray.add([
      { name: '目录', type: '', size: 96, read: () => Promise.reject(new Error('NotReadable')) },
    ])
    await settled()
    expect(tray.read()[0]?.state).toEqual({
      kind: 'failed',
      reason: '这个文件读不出来',
      again: true,
    })
  })

  it('上传中去掉：不再发下一片，迟到的答复不让它回来，预览的地址还回去', async () => {
    const media = fakeMedia(2)
    const { tray, shown, last, released } = trayOver(media)
    tray.add([A])
    tray.remove(tray.read()[0]?.id ?? '')
    expect(shown()).toEqual([])
    expect(last()).toMatchObject({ attachments: [], ready: true })
    await settled()
    expect(shown()).toEqual([])
    expect(media.operations().filter(name => name === 'append-upload-part')).toEqual([])
    expect(released).toEqual(['blob:a.png'])
  })

  it('草稿换了（附件区收走）：在途的上传停下，不再交回，预览的地址都还回去', async () => {
    const media = fakeMedia(2)
    const { tray, offers, released } = trayOver(media)
    tray.add([A, B])
    const before = offers.length
    tray.dispose()
    await settled()
    expect(offers).toHaveLength(before)
    expect(released.toSorted()).toEqual(['blob:a.png', 'blob:b.png'])
    expect(media.operations()).not.toContain('commit-upload')
    tray.add([A])
    expect(tray.read()).toEqual([])
  })

  it('交回附件的口不在时照样选取与上传，只是没有人收', async () => {
    const media = fakeMedia(2)
    const { tray, shown, offers } = trayOver(media, 'absent')
    tray.add([A])
    await settled()
    expect(shown()).toEqual([['a.png', 'ready', 'blob:a.png']])
    expect(offers).toEqual([])
  })
})

describe('附件区的边角', () => {
  it('去掉的是点名的那一份：别的不动，只还它的预览地址；不认识的标识什么都不做', async () => {
    const media = fakeMedia(2)
    const { tray, shown, offers, released } = trayOver(media)
    tray.add([A, B])
    await settled()
    const [, second] = tray.read()
    tray.remove(second?.id ?? '')
    expect(shown()).toEqual([['a.png', 'ready', 'blob:a.png']])
    expect(released).toEqual(['blob:b.png'])
    const before = offers.length
    tray.remove('no-such-id')
    expect(offers).toHaveLength(before)
    expect(shown()).toEqual([['a.png', 'ready', 'blob:a.png']])
  })

  it('没有预览的一份去掉或随附件区收走时，不还什么地址', async () => {
    const media = fakeMedia(2)
    const { tray, released } = trayOver(media)
    tray.add([
      picked('notes.pdf', [1], 'application/pdf'),
      picked('more.pdf', [2], 'application/pdf'),
    ])
    tray.remove(tray.read()[0]?.id ?? '')
    tray.dispose()
    expect(released).toEqual([])
  })

  it('上传中去掉之后，迟到的进度与结果不再交回任何东西', async () => {
    const media = fakeMedia(2)
    const { tray, offers } = trayOver(media)
    tray.add([A])
    tray.remove(tray.read()[0]?.id ?? '')
    const before = offers.length
    await settled()
    expect(offers).toHaveLength(before)
  })

  it('失败的一份从不带着引用交回', async () => {
    const media = fakeMedia(2)
    media.once('begin-upload', () => ({ outcome: 'limited', body: { limit: 2 } }))
    const { tray, offers } = trayOver(media)
    tray.add([A])
    await settled()
    expect(offers.flatMap(offer => offer.attachments)).toEqual([])
    expect(offers.every(offer => !offer.ready)).toBe(true)
  })

  it('上传没有传完（连不上）：写明并可重试；重试换一个上传名重传同一份字节，传完交回引用', async () => {
    const media = fakeMedia(2)
    const { tray, last } = trayOver(media)
    media.once('append-upload-part', () => {
      throw new Error('offline')
    })
    tray.add([A])
    await settled()
    expect(tray.read()[0]?.state).toEqual({
      kind: 'failed',
      reason: '连不上服务，没有传完',
      again: true,
    })
    expect(statusOf(tray.read()[0]!)).toBe('连不上服务，没有传完')
    tray.retry(tray.read()[0]!.id)
    expect(tray.read()[0]?.state).toEqual({ kind: 'uploading', sent: 0 })
    await settled()
    expect(tray.read()[0]?.state.kind).toBe('ready')
    expect(statusOf(tray.read()[0]!)).toBeNull()
    const begun = media.calls.filter(call => call.operation === 'begin-upload')
    expect(begun.map(call => call.body['upload'])).toEqual(['id-1', 'id-2'])
    expect(last()).toMatchObject({ attachments: [{ kind: 'image' }], ready: true })
  })

  it('服务端拒收的上传不能重试：同一份字节再传还是被拒', async () => {
    const media = fakeMedia(2)
    const { tray } = trayOver(media)
    media.once('begin-upload', () => ({ outcome: 'limited', body: {} }))
    tray.add([A])
    await settled()
    expect(tray.read()[0]?.state).toEqual({ kind: 'failed', reason: '超过大小上限' })
    const calls = media.calls.length
    tray.retry(tray.read()[0]!.id)
    await settled()
    expect(media.calls).toHaveLength(calls)
  })

  it('文件读不出来：这一份失败并写明，一片也不上传', async () => {
    const media = fakeMedia(2)
    const { tray } = trayOver(media)
    const unreadable: PickedFile = { ...A, read: () => Promise.reject(new Error('gone')) }
    tray.add([unreadable])
    await settled()
    expect(tray.read()[0]?.state).toEqual({
      kind: 'failed',
      reason: '这个文件读不出来',
      again: true,
    })
    expect(media.operations()).toEqual(['begin-upload'])
  })

  it('退订之后不再收到变化', async () => {
    const media = fakeMedia(2)
    const { tray } = trayOver(media)
    let told = 0
    const stop = tray.subscribe(() => {
      told += 1
    })
    tray.add([picked('notes.pdf', [1], 'application/pdf')])
    expect(told).toBe(1)
    stop()
    tray.add([picked('more.pdf', [2], 'application/pdf')])
    expect(told).toBe(1)
  })
})

describe('附件的预处理', () => {
  const definition = { name: 'voice', revision: '1' }
  const engine = { name: 'voice.transcribe', revision: '1' }
  const SPEECH = picked('memo.wav', [1, 2, 3], 'audio/wav')
  const DOCUMENT = picked('report.pdf', [4, 5, 6], 'application/pdf')
  const preparing = (preprocess: unknown) => () => ({ outcome: 'succeeded', body: { preprocess } })
  const done = (representation: unknown) => preparing({ kind: 'done', representation })

  it('传完就请服务端备好表示：在转换时没备好，转出来的文字显示在附件上，按种类交回', async () => {
    const media = fakeMedia(2)
    media.once(
      'prepare-media',
      done({ outcome: 'converted', definition, engine, text: '今天下午三点开会', others: [] }),
    )
    const { tray, last } = trayOver(media)
    tray.add([SPEECH])
    await settled()
    expect(tray.read()[0]?.state).toEqual({
      kind: 'ready',
      ref: { ...refOf('id-1', 3), mediaType: 'audio/wav' },
      outcome: 'converted',
      text: '今天下午三点开会',
    })
    expect(tray.read()[0]?.preview).toBeNull()
    expect(last()).toMatchObject({ attachments: [{ kind: 'voice' }], ready: true })
    const prepared = media.calls.find(call => call.operation === 'prepare-media')
    expect(prepared?.body).toEqual({
      tenant: TENANT,
      ref: { ...refOf('id-1', 3), mediaType: 'audio/wav' },
    })
    expect(media.operations().indexOf('prepare-media')).toBeGreaterThan(
      media.operations().indexOf('commit-upload'),
    )
  })

  it('文字多到另存时只说转出来了；转不出也算备好；图片不需要转换', async () => {
    const media = fakeMedia(2)
    const words = { ...refOf('w', 9), mediaType: 'text/plain' }
    media.once(
      'prepare-media',
      done({ outcome: 'converted', definition, engine, text: words, others: [] }),
    )
    media.once('prepare-media', done({ outcome: 'inconvertible', definition, engine }))
    const { tray, last } = trayOver(media)
    tray.add([DOCUMENT])
    await settled()
    tray.add([picked('scan.pdf', [7], 'application/pdf')])
    await settled()
    tray.add([A])
    await settled()
    expect(
      tray.read().map(item => item.state.kind === 'ready' && [item.state.outcome, item.state.text]),
    ).toEqual([
      ['converted', null],
      ['inconvertible', null],
      ['none', null],
    ])
    expect(last()).toMatchObject({
      attachments: [{ kind: 'file' }, { kind: 'file' }, { kind: 'image' }],
      ready: true,
    })
  })

  it('转不出：附件条说读不出文字，服务端说了原因的带上原因', async () => {
    const media = fakeMedia(4)
    for (const reason of ['encrypted', 'damaged', 'no-text', 'too-large'] as const)
      media.once('prepare-media', done({ outcome: 'inconvertible', definition, engine, reason }))
    media.once('prepare-media', done({ outcome: 'inconvertible', definition, engine }))
    const { tray, last } = trayOver(media)
    for (const name of ['locked.pdf', 'broken.pdf', 'scan.pdf', 'huge.pdf', 'old.pdf']) {
      tray.add([picked(name, [7], 'application/pdf')])
      await settled()
    }
    expect(tray.read().map(statusOf)).toEqual([
      '读不出文字：文件加密了',
      '读不出文字：文件损坏了',
      '读不出文字：里面没有能提取的文字（例如扫描件）',
      '读不出文字：文件展开后太大',
      '读不出文字',
    ])
    expect(last()).toMatchObject({ ready: true })
  })

  it('开始上传时带上文件名；对方收不了名字（答不可用）时不带名字再开始一次，照样传完', async () => {
    const media = fakeMedia(4)
    const { tray } = trayOver(media)
    tray.add([picked('季度报告.pdf', [7], 'application/pdf')])
    await settled()
    const begins = () =>
      media.calls.filter(call => call.operation === 'begin-upload').map(call => call.body)
    expect(begins()).toEqual([expect.objectContaining({ name: '季度报告.pdf' })])
    media.once('begin-upload', () => ({ outcome: 'unavailable' }))
    tray.add([picked('旧服务端.pdf', [8], 'application/pdf')])
    await settled()
    expect(
      begins()
        .slice(1)
        .map(body => (body as { name?: string }).name),
    ).toEqual(['旧服务端.pdf', undefined])
    media.once('begin-upload', () => ({ outcome: 'protocol-rejected', body: {} }))
    tray.add([picked('不报修订的服务端.pdf', [9], 'application/pdf')])
    await settled()
    expect(
      begins()
        .slice(3)
        .map(body => (body as { name?: string }).name),
    ).toEqual(['不报修订的服务端.pdf', undefined])
    expect(tray.read().map(item => item.state.kind)).toEqual(['ready', 'ready', 'ready'])
  })

  it('文件名是空的，开始上传时就不带名字这一项', async () => {
    const media = fakeMedia(4)
    const { tray } = trayOver(media)
    tray.add([picked('', [7], 'application/pdf')])
    await settled()
    const [begin] = media.calls.filter(call => call.operation === 'begin-upload')
    expect(Object.keys(begin?.body ?? {}).sort()).toEqual([
      'bytes',
      'mediaType',
      'tenant',
      'upload',
    ])
    expect(tray.read().map(item => item.state.kind)).toEqual(['ready'])
  })

  it('转换失败时说原因，整份草稿没备好；重试一次再请服务端备好', async () => {
    const media = fakeMedia(2)
    media.once('prepare-media', preparing({ kind: 'failed', reason: 'engine-unavailable' }))
    const { tray, last } = trayOver(media)
    tray.add([SPEECH])
    await settled()
    const [item] = tray.read()
    expect(item?.state).toMatchObject({ kind: 'failed', reason: '转换的服务现在不可用' })
    expect(last()).toMatchObject({ attachments: [], ready: false })
    tray.retry(item?.id ?? '')
    expect(tray.read()[0]?.state.kind).toBe('preparing')
    await settled()
    expect(tray.read()[0]?.state).toMatchObject({ kind: 'ready', outcome: 'none' })
    expect(last()).toMatchObject({ ready: true })
    expect(media.operations().filter(name => name === 'prepare-media')).toHaveLength(2)
  })

  it.each([
    ['basis-unavailable', '现在查不到该怎么转换'],
    ['engine-error', '转换出错'],
    ['timeout', '转换超时'],
    ['invalid-result', '转换的结果不对'],
    ['outcome-unknown', '不知道转换有没有成功'],
    ['cancelled', '转换被取消'],
  ])('转换失败（%s）说「%s」', async (reason, words) => {
    const media = fakeMedia(2)
    media.once('prepare-media', preparing({ kind: 'failed', reason }))
    const { tray } = trayOver(media)
    tray.add([SPEECH])
    await settled()
    expect(tray.read()[0]?.state).toMatchObject({ kind: 'failed', reason: words })
  })

  it('答复丢了就照原样再请一次；一直不知道就停下，可以重试', async () => {
    const media = fakeMedia(2)
    media.once('prepare-media', () => ({ outcome: 'unknown', body: {} }))
    const { tray } = trayOver(media)
    tray.add([SPEECH])
    await settled()
    expect(tray.read()[0]?.state).toMatchObject({ kind: 'ready', outcome: 'none' })
    expect(media.operations().filter(name => name === 'prepare-media')).toHaveLength(2)
    const stuck = fakeMedia(2)
    for (let round = 0; round < 3; round += 1)
      stuck.once('prepare-media', () => ({ outcome: 'basis-unavailable' }))
    const other = trayOver(stuck)
    other.tray.add([SPEECH])
    await settled()
    expect(other.tray.read()[0]?.state).toMatchObject({
      kind: 'failed',
      reason: '服务端现在备不好这份附件',
    })
    expect(stuck.operations().filter(name => name === 'prepare-media')).toHaveLength(3)
  })

  it('请求本身没有送到（抛出）也照原样再请一次', async () => {
    const media = fakeMedia(2)
    media.once('prepare-media', () => {
      throw new Error('the link dropped')
    })
    const { tray } = trayOver(media)
    tray.add([SPEECH])
    await settled()
    expect(tray.read()[0]?.state).toMatchObject({ kind: 'ready', outcome: 'none' })
    expect(media.operations().filter(name => name === 'prepare-media')).toHaveLength(2)
  })

  it('服务端答还在转换（没有等到结果）：说备不好，可以重试', async () => {
    const media = fakeMedia(2)
    media.once('prepare-media', preparing({ kind: 'running' }))
    const { tray } = trayOver(media)
    tray.add([SPEECH])
    await settled()
    expect(tray.read()[0]?.state).toMatchObject({
      kind: 'failed',
      reason: '服务端现在备不好这份附件',
      ref: { mediaType: 'audio/wav' },
    })
  })

  it('服务端说这份媒体不在了，就不能重试；重试一份不在的或没有失败的什么都不做', async () => {
    const media = fakeMedia(2)
    media.once('prepare-media', () => ({ outcome: 'not-found', body: {} }))
    const { tray, offers } = trayOver(media)
    tray.add([SPEECH])
    await settled()
    const [item] = tray.read()
    expect(item?.state).toEqual({ kind: 'failed', reason: '这份附件在服务端已经不在了' })
    const before = offers.length
    tray.retry(item?.id ?? '')
    tray.retry('no-such-id')
    expect(offers).toHaveLength(before)
  })

  it('转换中去掉或草稿收走：迟到的结果不再交回', async () => {
    const media = fakeMedia(2)
    const gate = Promise.withResolvers<unknown>()
    media.once('prepare-media', () => gate.promise)
    const { tray, offers, shown } = trayOver(media)
    tray.add([SPEECH])
    await settled()
    expect(shown()).toEqual([['memo.wav', 'preparing', null]])
    tray.remove(tray.read()[0]?.id ?? '')
    const before = offers.length
    gate.resolve({ outcome: 'succeeded', body: { preprocess: { kind: 'not-needed' } } })
    await settled()
    expect(offers).toHaveLength(before)
    expect(shown()).toEqual([])
  })
})

describe('一份附件和话里的一枚互换', () => {
  const file = (name: string, type = 'image/png') => ({
    name,
    type,
    size: 2,
    from: `/shop/${name}`,
    read: async () => new Uint8Array([1, 2]),
  })

  it('传完、备好了才答它的标识；让出位置之后不再交回，要回来时在原来的位置，不重新上传', async () => {
    const media = fakeMedia()
    const { tray, shown, last, released } = trayOver(media)
    tray.add([file('one.png')])
    const done = await tray.attach(file('two.png'))
    tray.add([file('three.png')])
    await vi.waitFor(() => expect(last()?.ready).toBe(true))
    expect(done).toEqual({ id: 'id-2' })
    const uploads = media.operations().length
    tray.keep('id-2', false)
    tray.keep('id-2', false)
    expect(shown().map(([name]) => name)).toEqual(['one.png', 'three.png'])
    expect(last()?.attachments).toHaveLength(2)
    tray.keep('id-2', true)
    tray.keep('id-2', true)
    tray.keep('nobody', true)
    expect(shown().map(([name]) => name)).toEqual(['one.png', 'two.png', 'three.png'])
    expect(last()?.attachments).toHaveLength(3)
    expect(media.operations()).toHaveLength(uploads)
    tray.keep('id-1', false)
    tray.dispose()
    expect(released.toSorted()).toEqual(['blob:one.png', 'blob:three.png', 'blob:two.png'])
  })

  it('没传成的答原因，也不留在附件里；传的时候去掉、草稿收走的不说原因', async () => {
    const { tray, shown } = trayOver(fakeMedia())
    const broken = { ...file('a.png'), read: async () => Promise.reject(new Error('gone')) }
    expect(await tray.attach(broken)).toEqual({ reason: '这个文件读不出来' })
    expect(shown()).toEqual([])
    const removed = tray.attach(file('b.png'))
    tray.remove(tray.read()[0]!.id)
    expect(await removed).toEqual({ reason: null })
    const left = tray.attach(file('c.png'))
    tray.dispose()
    expect(await left).toEqual({ reason: null })
    expect(await tray.attach(file('d.png'))).toEqual({ reason: null })
  })
})

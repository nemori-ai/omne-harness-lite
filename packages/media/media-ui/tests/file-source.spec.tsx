// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { providedOn, serveProtocol, startShell } from '@omne-harness/shell-contract/testing'
import { mediaProtocol, referenceText } from '@omne-harness/media-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMediaUiModule, mediaFileSourcesKey } from '../src/cordis.tsx'
import { deliveredOpener } from '../src/model/delivered-opener.ts'
import { mediaFileSource } from '../src/model/file-source.ts'
import { fileSources } from '../src/view/file-sources.tsx'
import { fakeMedia, TENANT, TENANT_TEXT, type FakeMedia } from './fixtures/fake-media.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const openBeside = async () => ({ kind: 'opened' }) as const
const refTo = (key: string, mediaType: string, bytes: number) => ({
  storage: 'memory',
  key,
  digest: `sha256:${key}`,
  mediaType,
  bytes: String(bytes),
})
const sourceOf = (media: FakeMedia, given: Partial<Parameters<typeof mediaFileSource>[0]> = {}) =>
  mediaFileSource({
    client: media.client,
    tenant: TENANT,
    ref: refTo('v1', 'text/plain', 6),
    name: 'a.txt',
    delivered: true,
    openBeside,
    ...given,
  })
const keep = (media: FakeMedia, mediaType: string, text: string) =>
  media.stored.set('v1', { mediaType, bytes: new TextEncoder().encode(text) })

describe('交付的文件与附件，各是一个不能存的来源', () => {
  it('说得出是谁、哪一版、从哪来、为什么不能改；带脚本的文档交付的先运行，附件先阅读', () => {
    const media = fakeMedia()
    const delivered = sourceOf(media)
    expect(delivered.identity).toBe(JSON.stringify([TENANT, 'memory', 'v1', 'sha256:v1']))
    expect(delivered.facts()).toEqual({
      name: 'a.txt',
      origin: '这次对话交付的',
      mediaType: 'text/plain',
      bytes: 6,
      version: 'sha256:v1',
      scriptsOpen: 'running',
      access: { kind: 'read-only', reason: '这是交付时的那一版' },
    })
    expect(sourceOf(media, { delivered: false }).facts()).toMatchObject({
      origin: '附件',
      scriptsOpen: 'reading',
      access: { kind: 'read-only', reason: '附件是一份不变的拷贝' },
    })
    expect(media.calls).toEqual([])
  })

  it('没有类型的录像按名字说它是什么，读的时候照存下的类型核', async () => {
    const media = fakeMedia(64)
    keep(media, 'application/octet-stream', 'abcdef')
    const film = sourceOf(media, {
      ref: refTo('v1', 'application/octet-stream', 6),
      name: 'fat-fish.mp4',
    })
    expect(film.facts().mediaType).toBe('video/mp4')
    expect((await film.read()).kind).toBe('read')
  })

  it('块上没有名字时，有人看了才去问上传时的名字，只问一次；问到就说一声', async () => {
    const media = fakeMedia()
    const named = () => ({
      outcome: 'succeeded',
      body: { state: 'held', name: 'report.docx', preprocess: { kind: 'not-needed' } },
    })
    media.once('describe-media', named)
    const attached = sourceOf(media, {
      ref: refTo('v1', DOCX, 6),
      name: undefined,
      delivered: false,
    })
    const before = attached.facts()
    expect(before.name).toBe('附件.vnd.openxmlformats-officedocument.wordprocessingml.document')
    expect(attached.facts()).toBe(before)
    expect(media.operations()).toEqual([])
    const heard = vi.fn()
    const gone = vi.fn()
    attached.watch(gone)()
    attached.watch(heard)
    await waitFor(() => expect(attached.facts().name).toBe('report.docx'))
    expect(heard.mock.calls).toEqual([[{ kind: 'changed' }]])
    expect(gone).not.toHaveBeenCalled()
    expect(media.operations()).toEqual(['describe-media'])
  })

  it.each([
    ['答不出', () => ({ outcome: 'unavailable', body: {} })],
    [
      '没有发出去',
      () => {
        throw new Error('offline')
      },
    ],
  ])('问名字%s时，照旧写「附件」', async (_, answer) => {
    const media = fakeMedia()
    media.once('describe-media', answer)
    const attached = sourceOf(media, { name: undefined })
    attached.watch(() => undefined)
    await waitFor(() => expect(media.calls).toHaveLength(1))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(attached.facts().name).toBe('附件.plain')
  })

  it('整份一页接一页读完；只要一段时只读那一段，段比文件长就读到末尾', async () => {
    const media = fakeMedia(2)
    keep(media, 'text/plain', 'abcdef')
    const source = sourceOf(media)
    const text = async (range?: { from: number; to: number }) => {
      const answer = await source.read(range)
      return answer.kind === 'read' ? new TextDecoder().decode(answer.bytes) : answer
    }
    const asked = () => media.calls.map(call => [call.body['offset'], call.body['limit']])
    expect(await text()).toBe('abcdef')
    expect(media.calls.map(call => call.body['offset'])).toEqual([0, 2, 4])
    media.calls.length = 0
    expect(await text({ from: 1, to: 4 })).toBe('bcd')
    expect(asked()).toEqual([
      [1, 3],
      [3, 1],
    ])
    expect(await text({ from: 4, to: 100 })).toBe('ef')
  })

  it('读到的媒体类型或字节数与所选版本不同时不给内容，说明版本不符', async () => {
    for (const [held, said] of [
      ['text/html', 6],
      ['text/plain', 7],
    ] as const) {
      const media = fakeMedia(64)
      keep(media, held, 'abcdef')
      expect(await sourceOf(media, { ref: refTo('v1', 'text/plain', said) }).read()).toEqual({
        kind: 'unreadable',
        reason: '读取的文件与所选版本不符。',
      })
    }
  })

  it('服务端没有这一版时说不在了，空文件也一样；连不上时说连不上', async () => {
    const media = fakeMedia()
    expect(await sourceOf(media).read()).toEqual({ kind: 'gone' })
    expect(await sourceOf(media, { ref: refTo('v1', 'text/plain', 0) }).read()).toEqual({
      kind: 'gone',
    })
    media.once('read-media-page', () => {
      throw new Error('offline')
    })
    expect(await sourceOf(media).read()).toEqual({ kind: 'unreadable', reason: '连不上服务' })
  })
})

describe('从消息里的一块到来源', () => {
  const block = (content: object) => ({
    tenant: TENANT_TEXT,
    content,
    delivered: true,
    openBeside,
  })

  it('读不懂的块、读不懂的租户没有来源', () => {
    const { client } = fakeMedia()
    const { of } = fileSources({ client })
    expect(of(block({ kind: 'file', name: 'a.txt' }))).toBeNull()
    expect(of({ ...block({ ref: refTo('v1', 'text/plain', 6) }), tenant: '?' })).toBeNull()
  })

  it('取回的钮随来源交过去，存下的名字是来源此刻的名字；模块撤下时来源的口也收回', async () => {
    const media = fakeMedia(64)
    keep(media, 'text/plain', 'abcdef')
    let answer: (value: unknown) => void = () => undefined
    media.once('describe-media', () => new Promise(resolve => (answer = resolve)))
    Object.assign(URL, { createObjectURL: () => 'blob:kept', revokeObjectURL: () => undefined })
    const kept: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      kept.push(this.download)
    })
    const { root, shell } = await startShell()
    await serveProtocol(root, mediaProtocol, media.client)
    const module = root.plugin(createMediaUiModule())
    await module
    const sources = () => providedOn(shell, mediaFileSourcesKey)
    const file = sources()!.of(block({ kind: 'file', ref: refTo('v1', 'text/plain', 6) }))!
    render(<>{file.actions}</>)
    await act(async () => {
      answer({ outcome: 'succeeded', body: { state: 'held', name: '周报.txt' } })
    })
    fireEvent.click(screen.getByRole('button', { name: '取回' }))
    await waitFor(() => expect(kept).toEqual(['周报.txt']))
    await module.dispose()
    expect(sources()).toBeUndefined()
  })
})

describe('在说过的话里按一下交付的文件', () => {
  const FILE = refTo('v1', 'text/plain', 6) as Parameters<typeof referenceText>[0]
  const pressed = async (
    answer: () => unknown,
    identity = referenceText(FILE),
    left?: 'left' | null,
  ) => {
    const media = fakeMedia()
    media.once('describe-media', answer)
    const shown: string[] = []
    const place = {
      here: () =>
        left === null
          ? null
          : (file: { source: { facts: () => { name: string } } }) => (
              shown.push(file.source.facts().name),
              left ?? 'opened'
            ),
    } as const
    const opener = deliveredOpener(media.client, fileSources({ client: media.client }), () => place)
    const mention = { identity, shown: '@周报.txt' }
    return [await opener.open({ tenant: TENANT_TEXT, mention }), shown]
  }
  const held = (name?: string) => () => ({
    outcome: 'succeeded',
    body: { state: 'held', preprocess: { kind: 'not-needed' }, ...(name && { name }) },
  })

  it('在预览里打开它；没有存下名字的，用话里写的那个', async () => {
    expect(await pressed(held('report.txt'))).toEqual(['opened', ['report.txt']])
    expect(await pressed(held())).toEqual(['opened', ['周报.txt']])
  })

  it('不在了、答不出、认不得、没有地方放，各说各的', async () => {
    expect(await pressed(() => ({ outcome: 'not-found', body: {} }))).toEqual(['gone', []])
    expect(await pressed(() => ({ outcome: 'unavailable', body: {} }))).toEqual(['cannot', []])
    expect(await pressed(held(), 'x')).toEqual(['cannot', []])
    expect(await pressed(held(), undefined, null)).toEqual(['cannot', []])
    expect((await pressed(held(), undefined, 'left'))[0]).toBe('cannot')
  })

  it('要一份拷贝时给它存着的原件；不在了、认不得的没有', async () => {
    const media = fakeMedia()
    keep(media, 'text/plain', 'abcdef')
    media.once('describe-media', held('report.txt'))
    const opener = deliveredOpener(
      media.client,
      fileSources({ client: media.client }),
      () => undefined,
    )
    const copy = (identity: string) =>
      opener.copy({ tenant: TENANT_TEXT, mention: { identity, shown: '@周报.txt' } })
    const file = await copy(referenceText(FILE))
    expect([file?.name, file?.bytes]).toEqual(['report.txt', 6])
    expect(new TextDecoder().decode(await file!.read(3))).toBe('abc')
    expect(new TextDecoder().decode(await file!.read())).toBe('abcdef')
    media.once('describe-media', () => ({ outcome: 'not-found', body: {} }))
    expect(await copy(referenceText(FILE))).toBeNull()
    expect(await copy('x')).toBeNull()
  })
})

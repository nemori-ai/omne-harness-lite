// @vitest-environment happy-dom
import { mediaProtocol } from '@omne-harness/media-protocol'
import { definePoint, defineRenderPoint, partsOn } from '@omne-harness/shell-contract'
import { serviceKey } from '@omne-harness/shell-contract'
import type { Pointing } from '../src/model/dropped-files.ts'
import { provideOn, serveProtocol } from '@omne-harness/shell-contract/testing'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMediaUiModule,
  type MediaUiOptions,
  type DraftOffer,
  type FileHolder,
  type Drafts,
  type MediaBlockSubject,
  type MediaDraftSubject,
} from '../src/cordis.tsx'
import type { Microphone } from '../src/model/recorder.ts'
import type { ScreenAnswer, ScreenSource } from '../src/model/snapper.ts'
import { fakeMedia, TENANT, TENANT_TEXT, type FakeMedia } from './fixtures/fake-media.ts'
import { startShell as startBare } from './fixtures/reference-shell.ts'

const json = <S,>() => ({
  encode: (value: S) => JSON.stringify(value),
  decode: (text: string) => JSON.parse(text) as S,
})
const attachments = definePoint<MediaDraftSubject>({
  title: 'test',
  name: 'session.composer-attachments',
  subject: json(),
})
const block = defineRenderPoint<MediaBlockSubject>({
  title: 'test',
  name: 'session.block-render',
  key: 'the kind of the block',
  summary: 'How a block of a message that is not text is drawn, by its kind.',
})
const kindOf = (content: unknown): string => (content as { kind: string }).kind

/** The host of these points is not on this tree: the case stands in for it and declares them. */
async function startShell() {
  const started = await startBare()
  for (const point of [attachments, block]) point.declare(started.shell)
  return started
}
const all = (entries: readonly { id: string; node: React.ReactNode }[]) =>
  entries.map(entry => <div key={entry.id}>{entry.node}</div>)

let urls = 0
beforeEach(() => {
  urls = 0
  Object.assign(URL, {
    createObjectURL: () => `blob:made-${String((urls += 1))}`,
    revokeObjectURL: () => undefined,
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 6; round += 1) await new Promise(resolve => setTimeout(resolve, 0))
  })
}
const wordsOf = (line: Element): (string | null)[] =>
  [...line.querySelectorAll('.omne-media-words > span')].map(words => words.textContent)
const png = (name: string, bytes: number[]) =>
  new File([new Uint8Array(bytes)], name, { type: 'image/png' })

const draftsKey = serviceKey<Drafts>('test.drafts')

async function mounted(
  media: FakeMedia,
  microphone?: Microphone,
  screenSource?: ScreenSource,
  more: MediaUiOptions = {},
) {
  const { root, shell } = await startShell()
  shell.tenant = TENANT_TEXT
  await serveProtocol(root, mediaProtocol, media.client)
  await root.plugin(
    createMediaUiModule({
      composerAttachments: attachments,
      block,
      drafts: draftsKey,
      ...more,
      ...(microphone === undefined ? {} : { microphone }),
      ...(screenSource === undefined ? {} : { screen: screenSource }),
    }),
  )
  const offers: DraftOffer[] = []
  const holders: FileHolder[] = []
  const drafts: Drafts = {
    offer: offer => void offers.push(offer),
    holds: holder => (
      holders.unshift(holder),
      () => void holders.splice(holders.indexOf(holder), 1)
    ),
  }
  await provideOn(root, draftsKey, drafts)
  return { root, shell, offers, holders }
}

describe('界面模块', () => {
  it('协议客户端在时往草稿的拓展点放一项，往块的点上三种媒体各放一项；客户端不在时这些都不放', async () => {
    const { root, shell } = await startShell()
    await root.plugin(createMediaUiModule({ composerAttachments: attachments, block }))
    expect(shell.items('attached')).toEqual([])
    expect(shell.adoption('media-ui')).toMatchObject({ kind: 'unavailable' })
    await serveProtocol(root, mediaProtocol, fakeMedia().client)
    await settle()
    expect(shell.adoption('media-ui')).toMatchObject({
      kind: 'adopted',
      bindings: { media: { key: 'media/v1' } },
    })
    expect(shell.items('attached').map(item => [item.anchor, item.id])).toEqual([
      ['session.composer-attachments', 'media'],
    ])
    const put = (kind: string) =>
      block.draw(
        shell,
        kind,
        { session: 'ses_a', message: 'msg_1', block: 'blk_1', content: { kind } },
        () => 'generic',
      ) !== 'generic'
    expect(['image', 'file', 'voice', 'text'].map(put)).toEqual([true, true, true, false])
  })

  it('声明十一个部位，协议有没有服务都一样', async () => {
    const { root, shell } = await startShell()
    await root.plugin(createMediaUiModule({ composerAttachments: attachments, block }))
    const read = partsOn(shell.registry())
    expect(read.kind === 'read' && read.conflicts).toEqual([])
    expect(
      read.kind === 'read' && read.parts.map(part => [part.name, part.within ?? null]),
    ).toEqual([
      ['media.converters', 'assets.setting.control'],
      ['media.file', 'session.transcript'],
      ['media.intake', 'canvas.view'],
      ['media.object', 'canvas.view'],
      ['media.picture', 'session.transcript'],
      ['media.read', 'session.transcript'],
      ['media.tray', 'session.composer'],
      ['media.tray.attach', 'media.tray'],
      ['media.tray.chip', 'media.tray'],
      ['media.tray.record', 'media.tray'],
      ['media.tray.screenshot', 'media.tray'],
    ])
  })

  it('没给拓展点时什么都不放，照样加载', async () => {
    const { root, shell } = await startShell()
    await serveProtocol(root, mediaProtocol, fakeMedia().client)
    await root.plugin(createMediaUiModule())
    expect(shell.items('attached')).toEqual([])
  })
})

describe('输入框的附件区', () => {
  const tray = (
    shell: Awaited<ReturnType<typeof mounted>>['shell'],
    draft = 'draft-1',
    session = 'ses_a',
  ) => <form aria-label="composer">{attachments.slot(shell, { session, draft }, all)}</form>

  it('选文件：图片立刻显示名字与预览，传完不写字，并把引用交回这份草稿', async () => {
    const media = fakeMedia(2)
    const { shell, offers } = await mounted(media)
    render(tray(shell))
    await settle()
    const input = screen.getByLabelText('选择附件') as HTMLInputElement
    expect(input.accept).toBe('')
    const on = (name: string) => document.querySelectorAll(`[data-omne-part="${name}"]`)
    expect(on('media.tray')[0]?.classList.contains('omne-media-tray')).toBe(true)
    expect(on('media.tray.attach')[0]?.getAttribute('aria-label')).toBe('选择会话附件')
    expect(on('media.tray.record')[0]?.getAttribute('aria-label')).toBe('按住录音')
    expect(on('media.tray.chip')).toHaveLength(0)
    fireEvent.change(input, { target: { files: [png('a.png', [1, 2, 3, 4, 5])] } })
    expect(on('media.tray.chip')[0]?.tagName).toBe('LI')
    expect(on('media.tray.chip')[0]?.closest('[data-omne-part="media.tray"]')).not.toBeNull()
    expect(screen.getByText('a.png')).not.toBeNull()
    expect(screen.getByRole('img', { name: 'a.png 的预览' }).getAttribute('src')).toBe(
      'blob:made-1',
    )
    await settle()
    expect(on('media.tray.chip')[0]?.textContent).toBe('a.png')
    expect(
      on('media.tray.chip')[0]?.querySelector('[role="progressbar"], [role="status"]'),
    ).toBeNull()
    expect(offers.at(-1)).toMatchObject({
      session: 'ses_a',
      draft: 'draft-1',
      source: 'media',
      ready: true,
      attachments: [{ kind: 'image', ref: { mediaType: 'image/png', bytes: '5' } }],
    })
    expect(media.calls[0]?.body['tenant']).toEqual(TENANT)
  })

  it('附件区的图片点开是预览；几张连成一组翻着看', async () => {
    const media = fakeMedia(4)
    const { shell } = await mounted(media)
    render(tray(shell))
    await settle()
    fireEvent.change(screen.getByLabelText('选择附件'), {
      target: { files: [png('a.png', [1, 2, 3]), png('b.png', [4, 5, 6])] },
    })
    await settle()
    for (const image of screen.getAllByRole('img')) fireEvent.load(image)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '看大图：b.png 的预览' }))
    await settle()
    const preview = screen.getByRole('dialog', { name: 'b.png 的预览' })
    expect(preview.querySelector('.aimd-image-preview-progress')?.textContent).toBe('2 / 2')
    fireEvent.click(within(preview).getByRole('button', { name: '上一张' }))
    await settle()
    expect(preview.getAttribute('aria-label')).toBe('a.png 的预览')
  })

  it('点附加按钮打开选文件；去掉一份之后它不再交回', async () => {
    const media = fakeMedia(2)
    const { shell, offers } = await mounted(media)
    render(tray(shell))
    await settle()
    const input = screen.getByLabelText('选择附件') as HTMLInputElement
    let opened = 0
    input.click = () => {
      opened += 1
    }
    fireEvent.click(screen.getByRole('button', { name: '选择会话附件' }))
    expect(opened).toBe(1)
    fireEvent.change(input, { target: { files: [png('a.png', [1, 2, 3])] } })
    await settle()
    const remove = screen.getByRole('button', { name: '去掉 a.png' })
    expect(remove.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    fireEvent.click(remove)
    expect(screen.queryByText('a.png')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '选择会话附件' }))
    expect(offers.at(-1)).toMatchObject({ attachments: [], ready: true })
  })

  it('语音传完在转的时候是墨迹，转出来的几个字显示在附件上；转换失败时显示原因与重试', async () => {
    const media = fakeMedia(2)
    const gate = Promise.withResolvers<unknown>()
    const definition = { name: 'voice', revision: '1' }
    const engine = { name: 'voice.transcribe', revision: '1' }
    media.once('prepare-media', () => gate.promise)
    media.once('prepare-media', () => ({
      outcome: 'succeeded',
      body: { preprocess: { kind: 'failed', reason: 'timeout' } },
    }))
    const { shell, offers } = await mounted(media)
    render(tray(shell))
    await settle()
    const input = screen.getByLabelText('选择附件') as HTMLInputElement
    const wav = (name: string) => new File([new Uint8Array([1, 2, 3])], name, { type: 'audio/wav' })
    fireEvent.change(input, { target: { files: [wav('memo.wav')] } })
    await settle()
    const busy = screen.getByRole('status', { name: '在读 memo.wav' })
    expect([busy.textContent, busy.querySelector('[data-loading-indicator]') !== null]).toEqual([
      '',
      true,
    ])
    gate.resolve({
      outcome: 'succeeded',
      body: {
        preprocess: {
          kind: 'done',
          representation: {
            outcome: 'converted',
            definition,
            engine,
            text: '今天下午三点开会',
            others: [],
          },
        },
      },
    })
    await settle()
    expect(screen.getByText('今天下午三点开会').className).toBe('omne-media-chip-status')
    expect(offers.at(-1)).toMatchObject({ ready: true, attachments: [{ kind: 'voice' }] })
    fireEvent.change(input, { target: { files: [wav('late.wav')] } })
    await settle()
    expect(screen.getByText('转换超时')).not.toBeNull()
    expect(offers.at(-1)).toMatchObject({ ready: false })
    fireEvent.click(screen.getByRole('button', { name: '重试 late.wav' }))
    await settle()
    expect(screen.queryByRole('button', { name: '重试 late.wav' })).toBeNull()
    expect(offers.at(-1)).toMatchObject({ ready: true })
  })

  it('按住录音：松开后录下的话作为语音附件上传并显示转写；用不了麦克风时说出来', async () => {
    const media = fakeMedia(64)
    media.once('prepare-media', () => ({
      outcome: 'succeeded',
      body: {
        preprocess: {
          kind: 'done',
          representation: {
            outcome: 'converted',
            definition: { name: 'voice', revision: '1' },
            engine: { name: 'voice.transcribe', revision: '1' },
            text: '提醒我明天交周报',
            others: [],
          },
        },
      },
    }))
    let refuse = false
    const microphone: Microphone = {
      open: async () => {
        if (refuse) throw new Error('refused')
        return { finish: async () => new Float32Array([0.1, -0.1]), cancel: () => undefined }
      },
    }
    const { shell, offers } = await mounted(media, microphone)
    render(tray(shell))
    await settle()
    const button = screen.getByRole('button', { name: '按住录音' })
    fireEvent.pointerDown(button)
    await settle()
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('松开结束').getAttribute('role')).toBe('status')
    fireEvent.pointerUp(button)
    await settle()
    expect(screen.queryByText('松开结束')).toBeNull()
    expect(screen.getByText('录音 1.wav')).not.toBeNull()
    expect(screen.getByText('提醒我明天交周报')).not.toBeNull()
    expect(offers.at(-1)).toMatchObject({ ready: true, attachments: [{ kind: 'voice' }] })
    const begun = media.calls.find(call => call.operation === 'begin-upload')
    expect(begun?.body).toMatchObject({ mediaType: 'audio/wav', bytes: 48 })
    fireEvent.pointerDown(button)
    await settle()
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false)
    await settle()
    expect(button.getAttribute('aria-pressed')).toBe('false')
    fireEvent.pointerUp(button)
    await settle()
    expect(screen.queryByText('录音 2.wav')).toBeNull()
    refuse = true
    fireEvent.keyDown(button, { key: ' ' })
    await settle()
    fireEvent.keyUp(button, { key: ' ' })
    await settle()
    expect(screen.getByRole('status').textContent).toBe('用不了麦克风')
  })

  it('截图钮：宿主截得了屏才有；按下后草稿里多一张 PNG，照粘贴的图片上传；没权限时一行说明与「打开系统设置」；截失败说原因', async () => {
    const media = fakeMedia(2)
    const answers: ScreenAnswer[] = [
      { kind: 'not-authorized' },
      { kind: 'failed', reason: '屏幕后端出错' },
      {
        kind: 'shot',
        png: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        takenAt: new Date(2026, 10, 24, 13, 5, 9).getTime(),
      },
    ]
    const opened: string[] = []
    const screenSource: ScreenSource = {
      available: async () => true,
      capture: async () => answers.shift() ?? { kind: 'failed', reason: '没有了' },
      openSettings: () => void opened.push('settings'),
    }
    const { shell, offers } = await mounted(media, undefined, screenSource)
    render(tray(shell))
    await settle()
    const button = screen.getByRole('button', { name: '截一张屏幕，作为图片附件' })
    fireEvent.click(button)
    await settle()
    expect(screen.getByRole('status').textContent).toBe('还没有屏幕录制的权限')
    fireEvent.click(screen.getByRole('button', { name: '打开系统设置' }))
    expect(opened).toEqual(['settings'])
    fireEvent.click(button)
    await settle()
    expect(screen.getByRole('status').textContent).toBe('没截到屏幕：屏幕后端出错')
    expect(screen.queryByRole('button', { name: '打开系统设置' })).toBeNull()
    fireEvent.click(button)
    await settle()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByText('屏幕截图 13.05.09.png')).not.toBeNull()
    const begun = media.calls.find(call => call.operation === 'begin-upload')
    expect(begun?.body).toMatchObject({ mediaType: 'image/png', bytes: 4 })
    expect(offers.at(-1)).toMatchObject({ attachments: [{ kind: 'image' }] })
  })

  it('截图钮：宿主截不了屏，或没给截图的来源时，没有这个钮', async () => {
    const media = fakeMedia(2)
    const unable: ScreenSource = {
      available: async () => false,
      capture: async () => ({ kind: 'failed', reason: '不该被叫到' }),
    }
    const first = await mounted(media, undefined, unable)
    render(tray(first.shell))
    await settle()
    expect(screen.queryByRole('button', { name: '截一张屏幕，作为图片附件' })).toBeNull()
    cleanup()
    const second = await mounted(media)
    render(tray(second.shell))
    await settle()
    expect(screen.queryByRole('button', { name: '截一张屏幕，作为图片附件' })).toBeNull()
  })

  it('贴图与拖入：在输入框的表单上贴进或拖进的图片也附加上；只贴文字时不拦', async () => {
    const media = fakeMedia(2)
    const { shell } = await mounted(media)
    render(tray(shell))
    await settle()
    const form = screen.getByRole('form', { name: 'composer' })
    const pasted = fireEvent.paste(form, { clipboardData: { files: [png('pasted.png', [1, 2])] } })
    expect(pasted).toBe(false)
    expect(screen.getByText('pasted.png')).not.toBeNull()
    expect(fireEvent.paste(form, { clipboardData: { files: [] } })).toBe(true)
    const dropped = fireEvent.drop(form, { dataTransfer: { files: [png('dropped.png', [3])] } })
    expect(dropped).toBe(false)
    expect(screen.getByText('dropped.png')).not.toBeNull()
    expect(fireEvent.dragOver(form, { dataTransfer: { types: ['Files'] } })).toBe(false)
    expect(form.hasAttribute('data-media-drop')).toBe(true)
    const leave = (to: Element | null) =>
      form.dispatchEvent(new MouseEvent('dragleave', { bubbles: true, relatedTarget: to }))
    leave(form.querySelector('button'))
    expect(form.hasAttribute('data-media-drop')).toBe(true)
    leave(document.body)
    expect(form.hasAttribute('data-media-drop')).toBe(false)
    fireEvent.dragOver(form, { dataTransfer: { types: ['Files'] } })
    fireEvent.drop(form, { dataTransfer: { files: [png('again.png', [4])] } })
    expect(form.hasAttribute('data-media-drop')).toBe(false)
    expect(fireEvent.dragOver(form, { dataTransfer: { types: ['text/plain'] } })).toBe(true)
    expect(form.hasAttribute('data-media-drop')).toBe(false)
  })

  describe('从桌面拖进来的，照它在哪、是什么归位', () => {
    const pointingKey = serviceKey<Pointing>('test.pointing')
    const PATHS: Readonly<Record<string, string>> = {
      'cart.ts': '/srv/shop/cart.ts',
      docs: '/srv/shop/docs',
      'notes.txt': '/home/notes.txt',
      'shot.png': '/tmp/shot.png',
      'docs-site': '/srv/docs-site',
      'api-client': '/srv/api-client',
    }
    const DIRECTORIES = new Set(['docs', 'docs-site', 'api-client'])
    async function world({
      isPointing = true,
      hasPaths = true,
      point = true as true | string,
      attaches = true,
      isSlow = false,
    } = {}) {
      const media = fakeMedia(2)
      const { root, shell, offers, holders } = await mounted(media, undefined, undefined, {
        ...(isPointing ? { pointing: pointingKey } : {}),
        pathOf: file => (hasPaths ? (PATHS[file.name] ?? null) : null),
      })
      const pointed: string[] = []
      const asked: string[] = []
      const exchanged: unknown[][] = []
      const attached = new Set<string>()
      let isDown = false
      let release: () => void = () => undefined
      const known = isSlow ? new Promise<void>(resolve => (release = resolve)) : Promise.resolve()
      const places: unknown[] = []
      await provideOn(root, pointingKey, {
        locate: async at => {
          const path = typeof at === 'string' ? at : (at as { path: string }).path
          asked.push(path)
          await known
          if (isDown) throw new Error('down')
          return path.startsWith('/srv/shop/') || attached.has(path) ? { path } : null
        },
        point: (things, late) => {
          places.push(late)
          if (point === true) pointed.push(...things.map(({ path }: { path: string }) => path))
          return point
        },
        exchange: (...told) => (exchanged.push(told), true),
        attach: async directory => {
          if (attaches) attached.add(directory)
          return attaches
        },
      })
      const view = render(tray(shell))
      await settle()
      const drop = async (...names: string[]) => {
        fireEvent.drop(screen.getByRole('form', { name: 'composer' }), {
          dataTransfer: {
            files: names.map(name =>
              name.endsWith('.png') ? png(name, [1]) : new File(['x'], name),
            ),
            items: names.map(name => ({
              kind: 'file',
              webkitGetAsEntry: () => ({ isDirectory: DIRECTORIES.has(name) }),
            })),
          },
        })
        await settle()
        await settle()
      }
      const chips = () =>
        [...document.querySelectorAll('.omne-media-chip-name')].map(name => name.textContent)
      const outside = () =>
        [...document.querySelectorAll('.omne-media-outside')].map(each => each.textContent)
      const lose = () => (isDown = true)
      const answer = async () => {
        release()
        await settle()
        await settle()
      }
      const turnTo = async (draft: string, session: string) => {
        view.rerender(tray(shell, draft, session))
        await settle()
      }
      const seen = { pointed, asked, exchanged, places, offers, holders }
      return { ...seen, drop, chips, outside, lose, answer, turnTo }
    }
    const NOT_ATTACHED = '「docs-site」这个目录没挂上挂上它'

    it.each([
      ['工作区里的文件：成点名，不上传', ['cart.ts'], ['/srv/shop/cart.ts'], [], []],
      ['工作区里的目录：成点名', ['docs'], ['/srv/shop/docs'], [], []],
      ['工作区外的文件：成附件', ['notes.txt'], [], ['notes.txt'], []],
      ['截图：成附件', ['shot.png'], [], ['shot.png'], []],
      ['没挂上的目录：两样都不成，写明并给「挂上它」', ['docs-site'], [], [], [NOT_ATTACHED]],
      [
        '混着拖：各归各的，点名照拖的次序',
        ['shot.png', 'docs', 'docs-site', 'cart.ts', 'notes.txt'],
        ['/srv/shop/docs', '/srv/shop/cart.ts'],
        ['shot.png', 'notes.txt'],
        [NOT_ATTACHED],
      ],
    ])('%s', async (_what, names, things, files, directories) => {
      const w = await world()
      await w.drop(...names)
      expect([w.pointed, w.chips(), w.outside()]).toEqual([things, files, directories])
    })

    it.each([
      ['取不到路径（浏览器里）', { hasPaths: false }],
      ['没有人能指', { isPointing: false }],
    ])('%s：文件都成附件，目录写明没挂上', async (_what, given) => {
      const w = await world(given)
      await w.drop('cart.ts', 'shot.png', 'docs')
      expect([w.pointed, w.chips()]).toEqual([[], ['cart.ts', 'shot.png']])
      expect(w.outside()[0]).toContain('「docs」这个目录没挂上')
    })

    it('一时问不到在不在工作区里：成附件，不丢', async () => {
      const w = await world()
      w.lose()
      await w.drop('cart.ts')
      expect([w.pointed, w.chips()]).toEqual([[], ['cart.ts']])
    })

    it('还没分清时看得见「正在认」，这一句还不能发；分清之后各归各的', async () => {
      const w = await world({ isSlow: true })
      await w.drop('cart.ts', 'notes.txt', 'docs-site')
      expect(w.chips()).toEqual(['cart.ts', 'notes.txt', 'docs-site'])
      expect(screen.getAllByText('正在认')).toHaveLength(3)
      expect(w.offers.at(-1)).toMatchObject({
        ready: false,
        unfinished: ['cart.ts', 'notes.txt', 'docs-site'],
      })
      await w.answer()
      expect([w.pointed, w.chips(), w.outside()]).toEqual([
        ['/srv/shop/cart.ts'],
        ['notes.txt'],
        [NOT_ATTACHED],
      ])
      expect(w.offers.at(-1)).toMatchObject({ ready: true, unfinished: [] })
    })

    it('分清之前换了会话：点名仍归它当初那个会话，别的不落进眼前这个；去掉了的不再指', async () => {
      const w = await world({ isSlow: true })
      await w.drop('cart.ts', 'docs', 'notes.txt', 'docs-site')
      fireEvent.click(screen.getByRole('button', { name: '去掉 docs' }))
      await w.turnTo('draft-2', 'ses_b')
      expect(w.chips()).toEqual([])
      await w.answer()
      expect(w.pointed).toEqual(['/srv/shop/cart.ts'])
      expect(w.places).toEqual([{ tenant: TENANT_TEXT, session: 'ses_a', names: ['cart.ts'] }])
      expect([w.chips(), w.outside()]).toEqual([[], []])
      await w.turnTo('draft-3', 'ses_a')
      expect(w.outside()).toEqual([NOT_ATTACHED])
    })

    it('指不成的写明原因', async () => {
      const w = await world({ point: '一句话最多指 64 样' })
      await w.drop('cart.ts')
      expect(screen.getByText('一句话最多指 64 样')).toBeTruthy()
      expect(w.chips()).toEqual([])
    })

    it('「挂上它」：挂上之后指给它，那一行收掉，别的目录还在；没挂成就都不变', async () => {
      const w = await world()
      await w.drop('docs-site', 'api-client')
      fireEvent.click(screen.getAllByRole('button', { name: '挂上它' })[0]!)
      await settle()
      expect(w.pointed).toEqual(['/srv/docs-site'])
      expect(w.places).toEqual([{ tenant: TENANT_TEXT, session: 'ses_a', draft: 'draft-1' }])
      expect(w.outside()).toEqual(['「api-client」这个目录没挂上挂上它'])
      cleanup()
      const refused = await world({ attaches: false })
      await refused.drop('docs-site')
      fireEvent.click(screen.getByRole('button', { name: '挂上它' }))
      await settle()
      expect([refused.pointed, refused.outside()]).toEqual([[], [NOT_ATTACHED]])
    })

    it('附件换成点名：只在它此刻在挂着的工作区里时有这个钮；按下时已不在，写明，附件还在', async () => {
      const w = await world()
      const [holder] = w.holders
      const copy = (name: string) => ({
        name,
        bytes: 1,
        read: async () => new Uint8Array([1]),
      })
      let done: unknown
      await act(async () => {
        done = await holder!.attach(copy('cart.ts'), { path: '/srv/shop/cart.ts' })
        await holder!.attach(copy('old.ts'), { path: '/srv/gone/old.ts' })
      })
      await settle()
      expect(w.chips()).toEqual(['cart.ts', 'old.ts'])
      expect(screen.queryByRole('button', { name: '把 old.ts 换成点名' })).toBeNull()
      const button = screen.getByRole('button', { name: '把 cart.ts 换成点名' })
      fireEvent.click(button)
      await settle()
      const writing = { tenant: TENANT_TEXT, session: 'ses_a', draft: 'draft-1' }
      expect(w.exchanged).toEqual([
        [(done as { id: string }).id, { path: '/srv/shop/cart.ts' }, writing],
      ])
      w.lose()
      fireEvent.click(button)
      await settle()
      expect(screen.getByText('它现在不在挂着的工作区里')).toBeTruthy()
      expect(screen.queryByRole('button', { name: '把 cart.ts 换成点名' })).toBeNull()
      expect(w.exchanged).toHaveLength(1)
      expect(w.chips()).toEqual(['cart.ts', 'old.ts'])
    })
  })

  it('宿主重画（同一份草稿）时附件还在：不重新上传，也不丢', async () => {
    const media = fakeMedia(2)
    const { shell } = await mounted(media)
    const view = render(tray(shell))
    await settle()
    fireEvent.change(screen.getByLabelText('选择附件'), {
      target: { files: [png('kept.png', [1, 2, 3])] },
    })
    await settle()
    const before = media.calls.length
    view.rerender(tray(shell))
    await settle()
    view.rerender(tray(shell))
    await settle()
    expect(screen.getByText('kept.png').closest('li')?.getAttribute('data-state')).toBe('ready')
    expect(media.calls).toHaveLength(before)
  })

  it('失败的一份写出原因；草稿换了之后附件区是空的', async () => {
    const media = fakeMedia(2)
    media.once('begin-upload', () => ({ outcome: 'limited', body: { limit: 2 } }))
    const { shell } = await mounted(media)
    const view = render(tray(shell))
    await settle()
    fireEvent.change(screen.getByLabelText('选择附件'), {
      target: { files: [png('big.png', [1, 2, 3])] },
    })
    await settle()
    expect(screen.getByText('超过大小上限（最多 2 B）')).not.toBeNull()
    view.rerender(tray(shell, 'draft-2'))
    await settle()
    expect(screen.queryByText('big.png')).toBeNull()
  })
})

describe('消息里一块非文字内容', () => {
  const ref = {
    storage: 'memory',
    key: 'key-up',
    mediaType: 'image/png',
    bytes: '10',
    digest: 'sha256:up',
  }
  const picture = {
    kind: 'image',
    id: 'blk_picture',
    visibility: { toHuman: true, toModel: true },
    ref,
    transcript: null,
    facts: { kind: 'image', widthPixels: 64, heightPixels: 48 },
  }
  const drawn = (shell: Awaited<ReturnType<typeof mounted>>['shell'], content: unknown) =>
    block.draw(
      shell,
      kindOf(content),
      { session: 'ses_a', message: 'msg_1', block: 'blk_picture', content },
      () => null,
    )
  const stored = (media: FakeMedia) =>
    media.stored.set('key-up', {
      mediaType: 'image/png',
      bytes: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
    })
  const reads = (media: FakeMedia) =>
    media.calls.filter(call => call.operation === 'read-media-page').map(call => call.body)

  it('图片画成缩略图：带显示目标读一份小的；点开在预览里读原件，缩略图不换，关上焦点回到这张图', async () => {
    const media = fakeMedia(4)
    stored(media)
    const { shell } = await mounted(media)
    render(<>{drawn(shell, picture)}</>)
    expect(screen.getByText('正在读图片…')).not.toBeNull()
    await settle()
    const image = screen.getByRole('img', { name: '图片 64×48' })
    expect(image.getAttribute('src')).toBe('blob:made-1')
    expect(
      image.closest('[data-omne-part="media.picture"]')?.classList.contains('omne-media-picture'),
    ).toBe(true)
    expect(reads(media)).toEqual([
      {
        tenant: TENANT,
        ref,
        offset: 0,
        limit: 262_144,
        target: {
          mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
          maxBytes: 262_144,
          maxWidth: 480,
          maxHeight: 360,
        },
      },
    ])
    fireEvent.load(image)
    await settle()
    const picked = screen.getByRole('button', { name: '看大图：图片 64×48' })
    fireEvent.click(picked)
    await settle()
    expect(
      reads(media)
        .slice(1)
        .map(body => [body['offset'], 'target' in body]),
    ).toEqual([
      [0, false],
      [4, false],
      [8, false],
    ])
    const preview = screen.getByRole('dialog', { name: '图片 64×48' })
    fireEvent.load(preview.querySelector<HTMLImageElement>('img[hidden]')!)
    expect(preview.querySelector('.aimd-image-preview-img')?.getAttribute('src')).toBe(
      'blob:made-2',
    )
    expect(image.getAttribute('src')).toBe('blob:made-1')
    fireEvent.click(within(preview).getByRole('button', { name: '关闭预览' }))
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 400))
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(picked)
    fireEvent.click(picked)
    await settle()
    expect(reads(media)).toHaveLength(4)
    expect(
      screen.getByRole('dialog').querySelector('.aimd-image-preview-img')?.getAttribute('src'),
    ).toBe('blob:made-2')
  })

  it('原件读不到时预览写出原因；关上再点开重读一次，读到了就换上', async () => {
    const media = fakeMedia(4)
    stored(media)
    const { shell } = await mounted(media)
    render(<>{drawn(shell, picture)}</>)
    await settle()
    fireEvent.load(screen.getByRole('img', { name: '图片 64×48' }))
    await settle()
    const kept = media.stored.get(ref.key)
    media.stored.delete(ref.key)
    const picked = screen.getByRole('button', { name: '看大图：图片 64×48' })
    fireEvent.click(picked)
    await settle()
    expect(document.querySelector('.omne-picture-lost')?.textContent).toContain('原图读不出来：')
    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }))
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 400))
    })
    if (kept !== undefined) media.stored.set(ref.key, kept)
    fireEvent.click(picked)
    await settle()
    expect(document.querySelector('.omne-picture-lost')).toBeNull()
    expect(screen.getByRole('dialog').querySelector('img[hidden]')).not.toBeNull()
  })

  it('原件超过预览预算时大图层写明大小与上限，不去读原件；缩略图照画', async () => {
    const media = fakeMedia(4)
    stored(media)
    const { shell } = await mounted(media)
    const huge = { ...picture, ref: { ...ref, bytes: String(65 * 1024 * 1024) } }
    render(<>{drawn(shell, huge)}</>)
    await settle()
    fireEvent.load(screen.getByRole('img', { name: '图片 64×48' }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '看大图：图片 64×48' }))
    await settle()
    expect(document.querySelector('.omne-picture-lost')?.textContent).toContain(
      '这个文件有 65.0 MB，超过预览的上限 64.0 MB，可以用「取回」保存原件。',
    )
    expect(reads(media).every(body => 'target' in body)).toBe(true)
  })

  it('图片旁有「取回」：读原件，以「附件」加扩展名交给宿主存下', async () => {
    const media = fakeMedia(4)
    stored(media)
    const { shell } = await mounted(media)
    render(<>{drawn(shell, picture)}</>)
    await settle()
    const saved: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download)
    })
    fireEvent.click(screen.getByRole('button', { name: '取回' }))
    await settle()
    expect(saved).toEqual(['附件.png'])
  })

  it('宿主重画时不重读：同一块的图片只读一遍', async () => {
    const media = fakeMedia(4)
    stored(media)
    const { shell } = await mounted(media)
    const view = render(<>{drawn(shell, picture)}</>)
    await settle()
    const before = reads(media).length
    view.rerender(<>{drawn(shell, { ...picture })}</>)
    await settle()
    expect(reads(media)).toHaveLength(before)
    expect(screen.getByRole('img', { name: '图片 64×48' }).getAttribute('src')).toBe('blob:made-1')
  })

  it('读不出来时写出原因，不留一张破图', async () => {
    const media = fakeMedia(4)
    const { shell } = await mounted(media)
    render(<>{drawn(shell, picture)}</>)
    await settle()
    expect(screen.getByText('图片读不出来：这份内容不在了')).not.toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('块上写着模型这一次读的是哪一份：原件、缩小的图、转写、提取的文字；不知道时不写', async () => {
    const media = fakeMedia(4)
    stored(media)
    const { shell } = await mounted(media)
    const voice = { ...picture, kind: 'voice', ref: { ...ref, mediaType: 'audio/wav' } }
    const file = { ...picture, kind: 'file', ref: { ...ref, mediaType: 'application/pdf' } }
    const told = (content: unknown, read: string | undefined, id: string) =>
      block.draw(
        shell,
        kindOf(content),
        {
          session: 'ses_a',
          message: 'msg_1',
          block: id,
          content,
          ...(read === undefined ? {} : { read }),
        },
        () => null,
      )
    render(
      <>
        {told(voice, 'original', 'b1')}
        {told(picture, 'fitted', 'b2')}
        {told(voice, 'transcript', 'b3')}
        {told(file, 'transcript', 'b4')}
        {told(file, 'derived', 'b5')}
        {told(file, undefined, 'b6')}
      </>,
    )
    await settle()
    const voices = [...document.querySelectorAll('.omne-media-block')]
      .filter(each => each.querySelector('[data-icon="audio"]') !== null)
      .map(each => each.querySelector('.omne-media-read')?.textContent)
    expect(voices).toEqual(['模型读的是原件', '模型读的是转写'])
    const files = [...document.querySelectorAll('.omne-media-block')]
      .filter(each => each.querySelector('[data-icon="file"]') !== null)
      .map(each => each.querySelector('.omne-media-read')?.textContent)
    expect(files).toEqual(['模型读的是提取的文字', '模型读的是另一种表示'])
    expect(screen.getAllByText('模型读的是原件')).toHaveLength(1)
    expect(screen.getAllByText('模型读的是缩小的图')).toHaveLength(1)
    expect(screen.getAllByText('模型读的是转写')).toHaveLength(1)
    expect(screen.getAllByText('模型读的是提取的文字')).toHaveLength(1)
    expect(screen.getAllByText('模型读的是另一种表示')).toHaveLength(1)
    expect(document.querySelectorAll('.omne-media-read')).toHaveLength(5)
    expect(document.querySelectorAll('[data-omne-part="media.read"]')).toHaveLength(5)
    expect(
      document
        .querySelector('[data-omne-part="media.read"]')
        ?.classList.contains('omne-media-read'),
    ).toBe(true)
  })

  it('块上写着模型读到的是一行说明：媒体与读出的片段都一样', async () => {
    const media = fakeMedia(4)
    stored(media)
    const { shell } = await mounted(media)
    const told = (read: string, id: string) =>
      block.draw(
        shell,
        kindOf(picture),
        { session: 'ses_a', message: 'msg_1', block: id, content: picture, read },
        () => null,
      )
    render(
      <>
        {told('media-note', 'b1')}
        {told('slice-note', 'b2')}
        {told('heard-note', 'b3')}
      </>,
    )
    await settle()
    expect(screen.getAllByText('模型读的是一行说明')).toHaveLength(3)
  })

  it('转不出且有原因的文件，模型读到的是一句说明，块上照实这样写', async () => {
    const media = fakeMedia(4)
    const engine = { name: 'pdf.extract-text', revision: '2' }
    const representation = {
      outcome: 'inconvertible',
      definition: engine,
      engine,
      reason: 'encrypted',
    }
    media.once('describe-media', () => ({
      outcome: 'succeeded',
      body: { state: 'held', facts: {}, preprocess: { kind: 'done', representation } },
    }))
    const { shell } = await mounted(media)
    const file = { ...picture, kind: 'file', ref: { ...ref, mediaType: 'application/pdf' } }
    const told = (read: string, id: string) =>
      block.draw(
        shell,
        kindOf(file),
        { session: 'ses_a', message: 'msg_1', block: id, content: file, read },
        () => null,
      )
    render(<>{told('transcript', 'b1')}</>)
    await settle()
    expect(document.querySelector('.omne-media-read')?.textContent).toBe(
      '模型读的是一句说明（读不出文字：文件加密了）',
    )
  })

  const voice = {
    ...picture,
    kind: 'voice',
    ref: { ...ref, mediaType: 'audio/wav' },
    transcript: '今天下午三点开会',
    facts: { kind: 'voice', durationMs: 7000, sampleRate: 16000, channels: 1 },
  }
  const keptBlobs = () => {
    const blobs: Blob[] = []
    Object.assign(URL, {
      createObjectURL: (blob: Blob) => {
        blobs.push(blob)
        return `blob:made-${String(blobs.length)}`
      },
    })
    return blobs
  }

  it('文件块的类型是视频时放播放器，开头不自动播，读的是原件', async () => {
    const media = fakeMedia(4)
    media.stored.set('key-video', {
      mediaType: 'video/mp4',
      bytes: new Uint8Array([1, 2, 3]),
    })
    const blobs = keptBlobs()
    const { shell } = await mounted(media)
    const video = {
      ...picture,
      kind: 'file',
      id: 'blk_video',
      ref: { ...ref, key: 'key-video', mediaType: 'video/mp4', bytes: '3' },
      facts: { kind: 'file' },
    }
    render(<>{drawn(shell, video)}</>)
    await settle()
    const player = document.querySelector('video')
    expect(player?.getAttribute('src')).toBe('blob:made-1')
    expect(player?.hasAttribute('controls')).toBe(true)
    expect(player?.hasAttribute('autoplay')).toBe(false)
    expect(reads(media).every(body => !('target' in body))).toBe(true)
    expect([...new Uint8Array(await blobs[0]!.arrayBuffer())]).toEqual([1, 2, 3])
    expect(wordsOf(document.querySelector('[data-omne-part="media.file"]')!)).toEqual([
      '视频',
      '3 B',
    ])
  })

  it('文件块的视频超过预览预算时不放播放器、不读字节，写明大小并指向「取回」（C9）', async () => {
    const media = fakeMedia(4)
    media.stored.set('key-film', { mediaType: 'video/mp4', bytes: new Uint8Array([1, 2, 3]) })
    const { shell } = await mounted(media)
    const film = {
      ...picture,
      kind: 'file',
      id: 'blk_film',
      ref: { ...ref, key: 'key-film', mediaType: 'video/mp4', bytes: String(1024 ** 3) },
      facts: { kind: 'file' },
    }
    render(<>{drawn(shell, film)}</>)
    await settle()
    expect(document.querySelector('video')).toBeNull()
    expect(
      screen.getByText('这个文件有 1.0 GB，超过预览的上限 64.0 MB，可以用「取回」保存原件。'),
    ).not.toBeNull()
    expect(reads(media)).toEqual([])
  })

  it('交付的录音是一行「音频」，下面没有播放器', async () => {
    const media = fakeMedia(4)
    const { shell } = await mounted(media)
    const recording = {
      ...picture,
      kind: 'file',
      id: 'blk_wav',
      name: '会议.wav',
      ref: { ...ref, key: 'key-wav', mediaType: 'audio/wav', bytes: '3' },
      facts: { kind: 'file' },
    }
    render(<>{drawn(shell, recording)}</>)
    await settle()
    expect(screen.getByText('音频 · 3 B')).not.toBeNull()
    expect(document.querySelector('audio, video')).toBeNull()
    expect(screen.queryByRole('button', { name: '播放' })).toBeNull()
    expect(reads(media)).toEqual([])
  })

  it('没有类型的文件名字是视频的也放播放器，交给播放器的类型照名字', async () => {
    const media = fakeMedia(4)
    media.stored.set('key-untyped', {
      mediaType: 'application/octet-stream',
      bytes: new Uint8Array([1, 2, 3]),
    })
    const blobs = keptBlobs()
    const { shell } = await mounted(media)
    const file = {
      ...picture,
      kind: 'file',
      id: 'blk_untyped',
      name: 'fat-fish.mp4',
      ref: { ...ref, key: 'key-untyped', mediaType: 'application/octet-stream', bytes: '3' },
      facts: { kind: 'file' },
    }
    render(<>{drawn(shell, file)}</>)
    await settle()
    expect(document.querySelector('video')?.getAttribute('src')).toBe('blob:made-1')
    expect(blobs[0]!.type).toBe('video/mp4')
    expect(screen.getByText('视频 · 3 B')).not.toBeNull()
  })

  it('没有类型的文件名字不是视频的不放播放器', async () => {
    const media = fakeMedia(4)
    const { shell } = await mounted(media)
    const file = {
      ...picture,
      kind: 'file',
      id: 'blk_bin',
      name: 'data.bin',
      ref: { ...ref, key: 'key-bin', mediaType: 'application/octet-stream', bytes: '3' },
      facts: { kind: 'file' },
    }
    render(<>{drawn(shell, file)}</>)
    await settle()
    expect(document.querySelector('video')).toBeNull()
  })

  it('语音写时长与大小，旁边是转写；按「播放」之前不读字节，按了读原件交给播放器', async () => {
    const media = fakeMedia(4)
    stored(media)
    const blobs = keptBlobs()
    const { shell } = await mounted(media)
    render(<>{drawn(shell, voice)}</>)
    await settle()
    expect(screen.getByText('7 秒 · 10 B')).not.toBeNull()
    expect(screen.getByText('今天下午三点开会')).not.toBeNull()
    expect(media.calls).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: '播放' }))
    await settle()
    expect(reads(media).every(body => !('target' in body))).toBe(true)
    expect(reads(media).length).toBeGreaterThan(0)
    const audio = document.querySelector('audio')
    expect(audio?.getAttribute('src')).toBe('blob:made-1')
    expect([...new Uint8Array(await blobs[0]!.arrayBuffer())]).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ])
    expect(screen.queryByRole('button', { name: '播放' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '收起播放器' }))
    expect(document.querySelector('audio')).toBeNull()
    expect(screen.getByRole('button', { name: '播放' })).not.toBeNull()
    expect(screen.getByText('今天下午三点开会')).not.toBeNull()
  })

  it('块里没有转写时取描述里转出来的文字；转写另存的只写一句', async () => {
    const media = fakeMedia(4)
    const engine = { name: 'transcribe', revision: '1' }
    const said = (text: unknown) => () => ({
      outcome: 'succeeded',
      body: {
        state: 'held',
        facts: voice.facts,
        preprocess: {
          kind: 'done',
          representation: { outcome: 'converted', definition: engine, engine, text, others: [] },
        },
      },
    })
    media.once('describe-media', said('会议纪要在第二页'))
    media.once('describe-media', said({ ...ref, key: 'key-text', mediaType: 'text/plain' }))
    const { shell } = await mounted(media)
    render(
      <>
        {drawn(shell, { ...voice, id: 'blk_a', transcript: null })}
        {drawn(shell, { ...voice, id: 'blk_b', transcript: null })}
      </>,
    )
    await settle()
    expect(screen.getByText('会议纪要在第二页')).not.toBeNull()
    expect(screen.getByText('转写较长，已另存')).not.toBeNull()
  })

  it('语音的原件读不到时说读不到，不抛', async () => {
    const media = fakeMedia(4)
    const { shell } = await mounted(media)
    render(<>{drawn(shell, voice)}</>)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '播放' }))
    await settle()
    expect(screen.getByText(/^语音读不出来：/)).not.toBeNull()
    expect(document.querySelector('audio')).toBeNull()
  })

  it('语音满一分钟写分与秒，没有时长写媒体类型；按「播放」后先说正在读', async () => {
    const media = fakeMedia(4)
    stored(media)
    const { shell } = await mounted(media)
    const lasting = (durationMs: number | undefined, id: string) =>
      drawn(shell, {
        ...voice,
        id,
        facts: durationMs === undefined ? { kind: 'voice' } : { ...voice.facts, durationMs },
      })
    render(
      <>
        {lasting(60_000, 'blk_a')}
        {lasting(125_000, 'blk_b')}
        {lasting(undefined, 'blk_c')}
      </>,
    )
    await settle()
    const lines = [...document.querySelectorAll('[data-omne-part="media.file"]')]
    expect(lines.map(line => line.textContent)).toEqual([
      '1 分 0 秒 · 10 B',
      '2 分 5 秒 · 10 B',
      '音频 · 10 B',
    ])
    fireEvent.click(screen.getAllByRole('button', { name: '播放' })[0]!)
    expect(screen.getByText('正在读语音…')).not.toBeNull()
    await settle()
    expect(document.querySelectorAll('audio')).toHaveLength(1)
  })

  it('描述答不出、转写转不出时不写转写；读不懂的语音与文件照样说出来，不去问', async () => {
    const media = fakeMedia(4)
    const engine = { name: 'transcribe', revision: '1' }
    const representation = { outcome: 'inconvertible', definition: engine, engine }
    media.once('describe-media', () => ({
      outcome: 'succeeded',
      body: { state: 'held', facts: voice.facts, preprocess: { kind: 'done', representation } },
    }))
    media.once('describe-media', () => ({ outcome: 'basis-unavailable', body: {} }))
    const { shell } = await mounted(media)
    const file = { ...picture, kind: 'file', ref: { ...ref, mediaType: 'application/pdf' } }
    const told = (content: unknown, id: string) =>
      block.draw(
        shell,
        kindOf(content),
        { session: 'ses_a', message: 'msg_1', block: id, content, read: 'transcript' },
        () => null,
      )
    render(
      <>
        {drawn(shell, { ...voice, transcript: null })}
        {told(file, 'b2')}
        {told({ kind: 'file' }, 'b3')}
        {told({ kind: 'voice' }, 'b4')}
      </>,
    )
    await settle()
    expect(document.querySelector('.omne-media-transcript')).toBeNull()
    expect(screen.getAllByText('模型读的是提取的文字')).toHaveLength(2)
    expect(
      screen
        .getAllByText('这一块的内容读不懂')
        .map(line => line.querySelector('svg')?.dataset['icon']),
    ).toEqual(['file', 'audio'])
    expect(media.calls.filter(call => call.operation === 'describe-media')).toHaveLength(2)
  })

  const file = { ...picture, kind: 'file', ref: { ...ref, mediaType: 'application/pdf' } }
  const named = (name: string) => () => ({
    outcome: 'succeeded',
    body: { state: 'held', facts: { kind: 'file' }, preprocess: { kind: 'not-needed' }, name },
  })
  const handedOver = () => {
    const links: { download: string; href: string }[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      links.push({ download: this.download, href: this.href })
    })
    return links
  }

  it('文件写名字、类型与大小；按「取回」读原件，以名字交给宿主存下，取回中再按不算', async () => {
    const media = fakeMedia(4)
    stored(media)
    media.once('describe-media', named('季度报告.pdf'))
    const blobs = keptBlobs()
    const links = handedOver()
    const { shell } = await mounted(media)
    render(<>{drawn(shell, file)}</>)
    await settle()
    expect(screen.getByText('季度报告.pdf')).not.toBeNull()
    expect(screen.getByText('PDF 文档 · 10 B')).not.toBeNull()
    expect(reads(media)).toEqual([])
    const retrieve = screen.getByRole('button', { name: '取回 季度报告.pdf' })
    fireEvent.click(retrieve)
    fireEvent.click(retrieve)
    expect(retrieve.getAttribute('aria-busy')).toBe('true')
    await settle()
    expect(retrieve.getAttribute('aria-busy')).toBeNull()
    expect(blobs[0]?.type).toBe('image/png')
    expect(links).toEqual([{ download: '季度报告.pdf', href: 'blob:made-1' }])
    expect(reads(media).map(body => body['offset'])).toEqual([0, 4, 8])
    expect(reads(media).every(body => !('target' in body))).toBe(true)
    expect([...new Uint8Array(await blobs[0]!.arrayBuffer())]).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ])
  })

  it('文件行写人认得的类型，媒体类型一处也不写', async () => {
    const media = fakeMedia(4)
    const { shell } = await mounted(media)
    const office = [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/x-made-up',
    ]
    render(<>{office.map(mediaType => drawn(shell, { ...file, ref: { ...ref, mediaType } }))}</>)
    await settle()
    const lines = [...document.querySelectorAll('[data-omne-part="media.file"]')]
    expect(lines.map(wordsOf)).toEqual([
      ['Word 文档', '10 B'],
      ['Excel 表格', '10 B'],
      ['PowerPoint 演示文稿', '10 B'],
      ['文件', '10 B'],
    ])
    expect(document.body.innerHTML).not.toContain('application/')
  })

  it('块里没有名字的，先画类型与大小，问到名字就补上：行数不变，读屏念得出名字', async () => {
    const media = fakeMedia(4)
    const asked = Promise.withResolvers<unknown>()
    media.once('describe-media', () => asked.promise)
    const { shell } = await mounted(media)
    const untyped = { ...ref, mediaType: 'application/octet-stream', bytes: '20480' }
    render(<>{drawn(shell, { ...file, ref: untyped })}</>)
    await settle()
    const line = () => wordsOf(document.querySelector('[data-omne-part="media.file"]')!)
    expect(line()).toEqual(['文件', '20.0 KB'])
    asked.resolve({
      outcome: 'succeeded',
      body: {
        state: 'held',
        facts: { kind: 'file' },
        name: '算总价.excalidraw',
        preprocess: { kind: 'not-needed' },
      },
    })
    await settle()
    expect(line()).toEqual(['算总价.excalidraw', '文件 · 20.0 KB'])
    expect(screen.getByRole('button', { name: '取回 算总价.excalidraw' })).not.toBeNull()
  })

  it('没有名字的文件写类型，以「附件」加扩展名存', async () => {
    const media = fakeMedia(4)
    stored(media)
    const links = handedOver()
    const { shell } = await mounted(media)
    render(
      <>
        {drawn(shell, file)}
        {drawn(shell, { ...file, ref: { ...ref, mediaType: 'audio/mpeg' } })}
        {['image/jpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'application/x-made-up'].map(
          mediaType => drawn(shell, { ...file, ref: { ...ref, mediaType } }),
        )}
      </>,
    )
    await settle()
    expect(screen.getByText('PDF 文档')).not.toBeNull()
    for (const button of screen.getAllByRole('button', { name: '取回' })) {
      fireEvent.click(button)
      await settle()
    }
    expect(links.map(link => link.download)).toEqual([
      '附件.pdf',
      '附件.mp3',
      '附件.jpg',
      '附件.wav',
      '附件.wav',
      '附件.m4a',
      '附件.x-made-up',
    ])
  })

  it('再取一次时还回上一次的地址，块卸下时还回最后一次的；读到一半卸下的不交给宿主', async () => {
    const media = fakeMedia(4)
    stored(media)
    const links = handedOver()
    const revoked: string[] = []
    Object.assign(URL, { revokeObjectURL: (url: string) => void revoked.push(url) })
    const { shell } = await mounted(media)
    const view = render(<>{drawn(shell, file)}</>)
    await settle()
    for (let round = 0; round < 2; round += 1) {
      fireEvent.click(screen.getByRole('button', { name: '取回' }))
      await settle()
    }
    expect(links.map(link => link.href)).toEqual(['blob:made-1', 'blob:made-2'])
    expect(revoked).toEqual(['blob:made-1'])
    fireEvent.click(screen.getByRole('button', { name: '取回' }))
    view.unmount()
    await settle()
    expect(links).toHaveLength(2)
    expect(revoked).toEqual(['blob:made-1', 'blob:made-2'])
  })

  it('原件读不到时说取回失败，不交给宿主，可以再取', async () => {
    const media = fakeMedia(4)
    const links = handedOver()
    const { shell } = await mounted(media)
    render(<>{drawn(shell, file)}</>)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '取回' }))
    await settle()
    expect(screen.getByText(/^取回失败：/)).not.toBeNull()
    expect(links).toEqual([])
    stored(media)
    fireEvent.click(screen.getByRole('button', { name: '取回' }))
    await settle()
    expect(links.map(link => link.download)).toEqual(['附件.pdf'])
    expect(screen.queryByText(/^取回失败：/)).toBeNull()
  })

  it('语音与文件画成一行：种类、媒体类型与大小；读不懂的内容照样说出来', async () => {
    const media = fakeMedia(4)
    const { shell } = await mounted(media)
    const file = {
      ...picture,
      kind: 'file',
      ref: { ...ref, mediaType: 'application/pdf', bytes: '2048' },
    }
    render(
      <>
        {drawn(shell, file)}
        {drawn(shell, { kind: 'image' })}
      </>,
    )
    await settle()
    const lines = [...document.querySelectorAll('[data-omne-part="media.file"]')]
    expect(
      lines.map(line => [line.querySelector('svg')?.getAttribute('data-icon'), line.textContent]),
    ).toEqual([
      ['file', 'PDF 文档2.0 KB'],
      ['image', '这一块的内容读不懂'],
    ])
    expect(lines.every(line => line.classList.contains('omne-media-line'))).toBe(true)
    expect(reads(media)).toEqual([])
  })
})

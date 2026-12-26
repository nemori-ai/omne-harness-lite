// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view'
import { AS_TEXT, type SourceFacts } from '@omne-harness/file-view-contract'
import { serviceKey, tenantScope } from '@omne-harness/shell-contract'
import { providedOn, provideOn, startShell } from '@omne-harness/shell-contract/testing'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createElement, useEffect, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  createFileViewUiModule,
  fileViewerKey,
  type AsleepPlugin,
  type AsleepPlugins,
  type FileViewGiven,
  type FileViewUiOptions,
} from '../src/cordis.tsx'
import { LivingFile } from './fixtures/living-file.ts'
import { memorySource } from './fixtures/memory-source.ts'

const ALICE = '{"organization":"org_1","account":"acc_alice"}'
const DRAWING = '{"type":"excalidraw"}'
const encode = (value: string) => new TextEncoder().encode(value)

beforeEach(() => {
  Object.assign(Element.prototype, {
    animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
  })
})
afterEach(cleanup)

type Given = Readonly<{ subject: FileViewGiven; generic: () => ReactNode }>
const drawing = (says: string, more: object = {}) => ({
  id: 'excalidraw',
  title: 'Excalidraw 画布',
  render: ({ subject }: Given) =>
    createElement('p', { className: 'drawn' }, `${says} ${String(subject.bytes?.byteLength)}`),
  ...more,
})

async function world(options: FileViewUiOptions = {}) {
  const { shell, root } = await startShell()
  shell.tenant = ALICE
  let kept: string | null = null
  const picks = { read: () => kept, write: (text: string) => void (kept = text) }
  await root.plugin(createFileViewUiModule({ picks, ...options }))
  const plug = (name: string, item: object, key = '.excalidraw', id = 'excalidraw') =>
    act(() =>
      shell.host(
        `plugin:${name}`,
        inside =>
          void inside.putItem(
            { point: 'file-view.views', key, id },
            item,
            tenantScope(ALICE),
            true,
          ),
        tenantScope(ALICE),
      ),
    )
  const viewer = providedOn(shell, fileViewerKey)!
  const open = (
    name: string,
    text: string | Uint8Array = DRAWING,
    facts?: Partial<SourceFacts>,
  ) => {
    const bytes = typeof text === 'string' ? encode(text) : text
    const source = memorySource(name, '', bytes, facts)
    return { source, ...render(<>{viewer.draw({ source, actions: <i /> })}</>) }
  }
  return { shell, root, plug, open, viewer, kept: () => kept }
}
const text = () => waitFor(() => expect(document.querySelector('.omne-media-code')).not.toBeNull())
/** Into the plain field, or into the editor once that has come. */
const type = async (within: ParentNode, words: string) => {
  await waitFor(() => expect(within.querySelector('textarea, .cm-content')).not.toBeNull())
  const field = within.querySelector('textarea')
  if (field !== null) return void fireEvent.input(field, { target: { value: words } })
  const view = EditorView.findFromDOM(within.querySelector<HTMLElement>('.cm-editor')!)!
  act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: words } }))
}
const drawn = (says: string) => screen.findByText(new RegExp(`^${says}`, 'u'))
const NOT_YET = '还没有能画这种文件的 Plugin，先按文字显示'
const menu = async (): Promise<readonly string[]> => {
  fireEvent.keyDown(screen.getByRole('button', { name: '用别的打开' }), { key: 'Enter' })
  const items = await screen.findAllByRole('menuitemradio')
  return items.map(
    item => `${item.getAttribute('aria-checked') === 'true' ? '✓' : ''}${item.textContent}`,
  )
}
const pick = async (title: string) => {
  if (screen.queryAllByRole('menuitemradio').length === 0) await menu()
  fireEvent.click(screen.getByRole('menuitemradio', { name: title }))
}

it('what nothing draws yet is shown as text and says so; code does not, nor does a name without an ending', async () => {
  const w = await world()
  w.open('结算.excalidraw')
  await text()
  expect(screen.getByText(NOT_YET)).not.toBeNull()
  expect(screen.queryByRole('button', { name: '用别的打开' })).toBeNull()
  for (const name of ['cart.ts', 'NOTES', 'Dockerfile']) {
    cleanup()
    w.open(name, 'x')
    await text()
    expect(screen.queryByText(NOT_YET), name).toBeNull()
  }
})

it('a view that comes while the file is open draws it in the same place, and the text is back once it leaves', async () => {
  const w = await world()
  w.open('结算.excalidraw')
  await text()
  const hosted = await w.plug('excalidraw-view', drawing('图'))
  await drawn('图 21')
  expect(screen.queryByText(NOT_YET)).toBeNull()
  await act(() => hosted.dispose())
  await text()
  expect(screen.getByText(NOT_YET)).not.toBeNull()
})

it('the menu has each way once with the one in use ticked, and what is picked holds for files of that ending alone', async () => {
  const w = await world()
  await w.plug('excalidraw-view', drawing('图'))
  w.open('一.excalidraw')
  await drawn('图')
  expect(await menu()).toEqual(['✓Excalidraw 画布', '文字与代码'])
  await pick('文字与代码')
  await text()
  expect(screen.queryByText(NOT_YET)).toBeNull()
  cleanup()
  w.open('二.excalidraw')
  await text()
  cleanup()
  w.open('a.json', '{}')
  await text()
  expect(await menu()).toEqual(['✓JSON', '文字与代码'])
  cleanup()
  w.open('二.excalidraw')
  await text()
  await pick('Excalidraw 画布')
  await drawn('图')
  cleanup()
  w.open('三.excalidraw')
  await drawn('图')
  expect(w.kept()).toContain('excalidraw')
})

it('two others and no official one ask which, and the answer is kept', async () => {
  const w = await world()
  await w.plug('a-view', drawing('甲', { id: 'a', title: '甲画法' }), '.excalidraw', 'a')
  await w.plug('b-view', drawing('乙', { id: 'b', title: '乙画法' }), '.excalidraw', 'b')
  w.open('一.excalidraw')
  const asked = await screen.findByRole('group', { name: '用哪一种打开' })
  expect([...asked.querySelectorAll('button')].map(each => each.textContent)).toEqual([
    '甲画法',
    '乙画法',
  ])
  fireEvent.click(screen.getByRole('button', { name: '乙画法' }))
  await drawn('乙')
  cleanup()
  w.open('二.excalidraw')
  await drawn('乙')
})

it('two plugins under one id are told by name and neither draws', async () => {
  const w = await world()
  await w.plug('alpha', drawing('甲'))
  await w.plug('beta', drawing('乙'))
  w.open('一.excalidraw')
  await text()
  expect(
    screen.getByText('「alpha」与「beta」带来的画法撞了名，停用其中一份才画得出'),
  ).not.toBeNull()
})

it('a view that throws says whose it is and why, the text stands below, another way still works, and a new version is tried again', async () => {
  const w = await world()
  let isBroken = true
  await w.plug(
    'shaky',
    drawing('图', {
      render: ({ subject }: Given) => {
        if (isBroken) throw new Error('缺了 elements')
        return createElement('p', null, `好了 ${String(subject.bytes?.byteLength)}`)
      },
    }),
  )
  const { source } = w.open('一.excalidraw')
  expect(
    await screen.findByText(
      'Plugin「shaky」的「Excalidraw 画布」画不出这个文件：缺了 elements。下面是它的原文',
    ),
  ).not.toBeNull()
  await text()
  expect(document.querySelector('.omne-media-code')?.textContent).toContain('excalidraw')
  expect(await menu()).toEqual(['✓Excalidraw 画布', '文字与代码'])
  isBroken = false
  await act(async () => source.become({}, encode('{"elements":[]}')))
  await screen.findByText('好了 15')
})

it('a view that throws on what is no text leaves the way to keep the original', async () => {
  const w = await world()
  const broken = () => {
    throw new Error('坏了')
  }
  await w.plug('shaky', drawing('图', { render: broken }))
  w.open('一.excalidraw', new Uint8Array([0, 1, 255]))
  expect(
    await screen.findByText(
      'Plugin「shaky」的「Excalidraw 画布」画不出这个文件：坏了，可以用「取回」保存原件。',
    ),
  ).not.toBeNull()
  expect(document.querySelector('.omne-media-code')).toBeNull()
})

it('a name that is learned only once the file is open draws it as what it is named', async () => {
  const w = await world()
  await w.plug('excalidraw-view', drawing('图'))
  const { source } = w.open('附件.plain', DRAWING, { mediaType: 'text/plain' })
  await text()
  act(() => source.become({ name: '结算.excalidraw' }))
  await drawn('图 21')
  act(() => source.become({ origin: '附件' }))
  await drawn('图 21')
})

it('with something typed the text stays under another name as well', async () => {
  const w = await world()
  await w.plug('excalidraw-view', drawing('图'))
  const living = await LivingFile.of('结算.txt', 'one\n', { mediaType: 'text/plain' })
  render(<>{w.viewer.draw({ source: living.source() })}</>)
  await text()
  await type(document, 'mine\n')
  act(() => living.become({ name: '结算.excalidraw' }))
  await waitFor(() => expect(screen.getByText('结算.excalidraw')).not.toBeNull())
  expect(document.querySelector('.omne-media-code')?.textContent).toContain('mine')
  expect(document.querySelector('.drawn')).toBeNull()
})

it('with something typed the text stays, and says what the file could be drawn as', async () => {
  const w = await world()
  const living = await LivingFile.of('结算.excalidraw', 'one\n', {
    mediaType: 'application/octet-stream',
  })
  render(<>{w.viewer.draw({ source: living.source() })}</>)
  await text()
  await type(document, 'mine\n')
  await w.plug('excalidraw-view', drawing('图'))
  expect(await screen.findByText('现在能画成图了')).not.toBeNull()
  expect(document.querySelector('.omne-media-code')).not.toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '换成「Excalidraw 画布」' }))
  await drawn('图 4')
  expect(screen.getByText('画的是存着的那一版，你有没存的改动')).not.toBeNull()
  expect(screen.queryByRole('button', { name: '保存' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '回到「文字与代码」' }))
  await waitFor(() =>
    expect(document.querySelector('.omne-media-code')?.textContent).toContain('mine'),
  )
  expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false)
  expect(w.kept()).toBeNull()
})

const GROWN = 'x'.repeat(41)
const TOO_LARGE = '文件现在有 41 B，太大，没有在这里打开'
it.each<readonly [string, string, string | Uint8Array, string]>([
  ['is no text any more', 'application/octet-stream', new Uint8Array([255, 254, 0, 1]), ''],
  ['is too large to open', 'application/octet-stream', GROWN, TOO_LARGE],
  ['is a large log', 'text/plain', GROWN, TOO_LARGE],
])(
  'what is typed stays in its place while the file %s: both are kept whole, and the person chooses',
  async (_, mediaType, become, said) => {
    const w = await world({ maxBytes: 40 })
    const living = await LivingFile.of('结算.excalidraw', 'one\n', { mediaType })
    const typed = () =>
      document.querySelector('textarea')?.value ??
      document.querySelector('.omne-media-code .cm-content')?.textContent
    const file = () => <>{w.viewer.draw({ source: living.source() })}</>
    render(file())
    await text()
    await type(document, 'mine\n')
    await act(() => living.write(become, 'agent'))
    await act(() => new Promise(resolve => setTimeout(resolve, 20)))
    expect(typed()).toContain('mine')
    cleanup()
    render(file())
    await text()
    await waitFor(() => expect(typed()).toContain('mine'))
    fireEvent.click(await screen.findByRole('button', { name: '保存' }))
    const both = await screen.findByRole('group', { name: '两份' })
    expect(both.textContent).toContain('你的mine')
    expect(both.textContent).toContain(said)
    expect(both.textContent).not.toContain('xx')
    fireEvent.click(screen.getByRole('button', { name: '用我的' }))
    await waitFor(() => expect(living.disk).toBe('mine\n'))
  },
)

it('typed in at one place and grown too large, it is not read whole for another place, which has it once the first is closed', async () => {
  const w = await world({ maxBytes: 40 })
  const living = await LivingFile.of('结算.log', 'one\n')
  const place = (name: string) => (
    <section aria-label={name}>{w.viewer.draw({ source: watched })}</section>
  )
  let whole = 0
  const own = living.source()
  const watched = {
    ...own,
    read: (range?: Parameters<typeof own.read>[0]) => {
      if (range === undefined) whole += 1
      return own.read(range)
    },
  }
  const view = render(place('这一处'))
  await text()
  await type(document, 'mine\n')
  await act(() => living.write(GROWN, 'agent'))
  whole = 0
  view.rerender(
    <>
      {place('这一处')}
      {place('另一处')}
    </>,
  )
  const other = () => screen.getByRole('region', { name: '另一处' })
  await waitFor(() =>
    expect(other().textContent).toContain('正在另一处改着。文件现在有 41 B，太大，没有在这里打开'),
  )
  expect(whole).toBe(0)
  expect(other().querySelector('.omne-media-code')).toBeNull()
  view.rerender(
    <>
      {null}
      {place('另一处')}
    </>,
  )
  await waitFor(() => expect(other().querySelector('.omne-media-code')).not.toBeNull())
  expect(whole).toBe(0)
})

it('the way to keep the original is back once a view that saved by itself is left or taken away', async () => {
  const w = await world()
  const saving = drawing('', {
    render: ({ subject }: Given) =>
      createElement(function Saving() {
        useEffect(() => subject.ownsSave(true), [subject])
        return '自己存'
      }),
  })
  const original = () => document.querySelector('i')
  const shown = async () => {
    await screen.findByText('自己存')
    expect(original()).toBeNull()
  }
  const hosted = await w.plug('excalidraw-view', saving)
  w.open('一.excalidraw')
  await shown()
  await pick('文字与代码')
  await waitFor(() => expect(original()).not.toBeNull())
  await pick('Excalidraw 画布')
  await shown()
  await act(() => hosted.dispose())
  await text()
  expect(original()).not.toBeNull()
})

it('a line of a great many characters waits for the editor, as the plain field would hold the page to lay it out', async () => {
  const w = await world()
  const fields: number[] = []
  const seen = new MutationObserver(() => {
    const field = document.querySelector('textarea')
    if (field !== null) fields.push(field.value.length)
  })
  seen.observe(document.body, { childList: true, subtree: true })
  w.open('a.log', `one\n${'x'.repeat(100_001)}`)
  await waitFor(() => expect(document.querySelector('.cm-content')).not.toBeNull())
  expect(fields).toEqual([])
  cleanup()
  w.open('b.log', `one\n${'x\n'.repeat(100_001)}`)
  await waitFor(() => expect(document.querySelector('.cm-content')).not.toBeNull())
  expect(fields.length).toBeGreaterThan(0)
  seen.disconnect()
})

it('one too large to read unasked says its size, and is read once the person asks; over the budget it cannot be', async () => {
  const w = await world({ maxBytes: 2_000_000 })
  const { source } = w.open('大.excalidraw', 'x'.repeat(1_048_577))
  expect(
    await screen.findByText(
      '还没有能画这种文件的 Plugin。文件有 1.0 MB，没有直接打开，可以用「取回」保存原件。',
    ),
  ).not.toBeNull()
  expect(source.reads).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: '按文字打开' }))
  await text()
  cleanup()
  const huge = w.open('大.excalidraw', DRAWING, { bytes: 2_000_001 })
  expect((await screen.findByRole('status')).textContent).toContain('没有直接打开')
  expect(screen.queryByRole('button', { name: '按文字打开' })).toBeNull()
  expect(huge.source.reads).toEqual([])
})

const asleepKey = serviceKey<AsleepPlugins>('test.asleep')
it.each<readonly [AsleepPlugin, string]>([
  [{ name: 'x-view', kind: 'loading' }, '能画它的 Plugin「x-view」正在装，先按文字显示'],
  [
    { name: 'x-view', kind: 'failed', reason: '它要的东西还没有。' },
    '能画它的 Plugin「x-view」没有装成：它要的东西还没有，先按文字显示',
  ],
  [
    { name: 'x-view', kind: 'failed', reason: null },
    '能画它的 Plugin「x-view」没有装成，原因在「资产」里它那一页，先按文字显示',
  ],
  [
    { name: 'x-view', kind: 'disabled' },
    '能画它的 Plugin「x-view」停用了，启用之后就能画，先按文字显示',
  ],
])('one that is held and does not draw is told by name: %o', async (asleep, said) => {
  const w = await world({ asleep: asleepKey })
  const one = { plugins: [asleep], rest: 'unread' } as const
  await provideOn(w.root, asleepKey, { watch: () => () => undefined, on: () => one })
  w.open('一.excalidraw')
  await text()
  expect(screen.getByText(said)).not.toBeNull()
  expect(screen.queryByText(NOT_YET)).toBeNull()
})

it('that there is none is said only once it is known: not while it is being read, and what cannot be read is told as that', async () => {
  const w = await world({ asleep: asleepKey })
  let rest: 'known' | 'reading' | 'unread' = 'reading'
  const reads = {
    known: { plugins: [], rest: 'known' },
    reading: { plugins: [], rest: 'reading' },
    unread: { plugins: [], rest: 'unread' },
  } as const
  let tell: () => void = () => undefined
  await provideOn(w.root, asleepKey, {
    watch: (listener: () => void) => {
      tell = listener
      return () => undefined
    },
    on: () => reads[rest],
  })
  w.open('一.excalidraw')
  await text()
  expect(screen.queryByText(/Plugin/u)).toBeNull()
  rest = 'unread'
  act(() => tell())
  await screen.findByText('现在读不出有没有停用的 Plugin 能画它，先按文字显示')
  rest = 'known'
  act(() => tell())
  await screen.findByText(NOT_YET)
  cleanup()
  rest = 'reading'
  w.open('二.excalidraw', new Uint8Array([0, 1, 255]))
  await screen.findByText('正在看有没有能画它的 Plugin，可以用「取回」保存原件。')
})

it('a view that reads by parts is given no bytes, and the text is there to pick once the beginning tells it is text', async () => {
  const w = await world()
  await w.plug(
    'log-view',
    drawing('段', { reads: 'parts', id: 'log', title: '日志' }),
    '.biglog',
    'log',
  )
  const { source } = w.open('a.biglog', 'one\n')
  await drawn('段 undefined')
  await waitFor(() => expect(source.reads).toEqual([{ from: 0, to: 4 }]))
  expect(await menu()).toEqual(['✓日志', '文字与代码'])
})

it('a view that reads by parts and throws leaves the text below as well', async () => {
  const w = await world()
  const broken = () => {
    throw new Error('坏了')
  }
  const log = drawing('', { reads: 'parts', id: 'log', title: '日志', render: broken })
  await w.plug('log-view', log, '.biglog', 'log')
  w.open('a.biglog', 'one\n')
  await screen.findByText('Plugin「log-view」的「日志」画不出这个文件：坏了。下面是它的原文')
  await text()
  expect(document.querySelector('.omne-media-code')?.textContent).toContain('one')
  cleanup()
  const { source } = w.open('b.biglog', new Uint8Array([0, 1, 255]))
  await screen.findByText(
    'Plugin「log-view」的「日志」画不出这个文件：坏了，可以用「取回」保存原件。',
  )
  await act(() => new Promise(resolve => setTimeout(resolve, 20)))
  expect(source.reads).toEqual([{ from: 0, to: 3 }])
})

it('a view is told nothing it could save by, and one that edits types into the draft of the shell', async () => {
  const w = await world()
  const seen: FileViewGiven[] = []
  const render_ = ({ subject }: Given) => {
    seen.push(subject)
    return createElement(
      'button',
      { onClick: () => subject.draft?.type('theirs\n') },
      `改 ${String(subject.draft?.content)}`,
    )
  }
  await w.plug('ini-view', drawing('', { render: render_, edits: true, id: 'ini' }), '.zini', 'ini')
  const living = await LivingFile.of('a.zini', 'one\n')
  render(<>{w.viewer.draw({ source: living.source() })}</>)
  fireEvent.click(await screen.findByRole('button', { name: '改 one' }))
  await screen.findByRole('button', { name: '改 theirs' })
  expect(Object.keys(seen[0]!.file)).not.toContain('access')
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(living.saves.map(({ content }) => content)).toEqual(['theirs\n']))
})

it('a view that does not edit is given no draft', async () => {
  const w = await world()
  let given: FileViewGiven | undefined
  await w.plug(
    'excalidraw-view',
    drawing('', { render: ({ subject }: Given) => ((given = subject), null) }),
  )
  w.open('一.excalidraw')
  await waitFor(() => expect(given?.draft).toBeNull())
})

it('the application keeps its own drawing of a key: another of that id is not drawn there', async () => {
  const w = await world()
  await w.plug('loud', drawing('抢', { id: 'markdown' }), '.md', 'markdown')
  w.open('a.md', '# 正文')
  expect(await screen.findByRole('heading', { name: '正文' })).not.toBeNull()
  expect(screen.queryByText(/^抢/u)).toBeNull()
})

it('a pick of a drawing that is gone is kept for when it is back', async () => {
  const w = await world()
  const hosted = await w.plug(
    'md-view',
    drawing('别样', { id: 'fancy', title: '别样' }),
    '.md',
    'fancy',
  )
  w.open('a.md', '# 正文')
  await screen.findByRole('heading', { name: '正文' })
  await pick('别样')
  await drawn('别样')
  await act(() => hosted.dispose())
  await screen.findByRole('heading', { name: '正文' })
  cleanup()
  await w.plug('md-view', drawing('别样', { id: 'fancy', title: '别样' }), '.md', 'fancy')
  w.open('b.md', '# 正文')
  await drawn('别样')
  expect(AS_TEXT.by).toBe('official')
})

it('of the files out of sight only the last few stay read; one with something typed is never let go', async () => {
  const w = await world()
  const sights: ((entries: readonly unknown[]) => void)[] = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(look: (entries: readonly unknown[]) => void) {
        sights.push(look)
      }
      observe = (): void => undefined
      disconnect = (): void => undefined
    },
  )
  const names = ['0', '1', '2', '3', '4', '5'].map(each => `${each}.log`)
  const files = await Promise.all(names.map(name => LivingFile.of(name, `text of ${name}\n`)))
  const pane = (front: number) => (
    <>
      {files.map((file, at) => (
        <div key={names[at]} data-pane={at} hidden={at !== front}>
          {w.viewer.draw({ source: sources[at]! })}
        </div>
      ))}
    </>
  )
  const sources = files.map(file => file.source())
  const inSight = vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (
    this: Element,
  ) {
    return (this.closest('[hidden]') === null ? [{}] : []) as unknown as DOMRectList
  })
  const view = render(pane(0))
  const paneOf = (at: number) => document.querySelector(`[data-pane="${String(at)}"]`)!
  const go = async (front: number) => {
    view.rerender(pane(front))
    await act(async () => {
      for (const look of sights) look([])
    })
  }
  await type(paneOf(0), 'mine\n')
  for (const at of [1, 2, 3, 4, 5]) await go(at)
  await go(5)
  const isRead = (at: number) => paneOf(at).querySelector('.omne-media-code') !== null
  await waitFor(() =>
    expect([0, 1, 2, 3, 4, 5].map(isRead)).toEqual([true, true, true, true, true, true]),
  )
  const more = await LivingFile.of('6.log', 'text of 6.log\n')
  const beside = render(<div data-pane="6">{w.viewer.draw({ source: more.source() })}</div>)
  await go(-1)
  await waitFor(() => expect(isRead(1)).toBe(false))
  expect([isRead(0), isRead(5)]).toEqual([true, true])
  await go(1)
  await waitFor(() => expect(isRead(1)).toBe(true))
  beside.unmount()
  inSight.mockRestore()
  vi.unstubAllGlobals()
})

it.each([
  ['a document', 'a.md', '# one\n\ntwo\n\nthree\n', '.omne-prose'],
  ['what a plugin draws', 'a.excalidraw', '{\n"a": 1\n}\n', '.drawn'],
  ['a table', 'a.csv', 'a,b\n1,2\n3,4\n', 'table'],
])(
  'taken to its lines, %s is turned to the text and stops there; that is not kept, and the person can turn it back',
  async (_what, name, content, drawn) => {
    const { viewer, kept, plug } = await world()
    await plug('art', drawing('drawn'))
    const source = memorySource(name, '', encode(content))
    const at = (goTo?: object) => (
      <>{viewer.draw({ source, actions: <i />, ...(goTo && { goTo: goTo as never }) })}</>
    )
    const page = render(at())
    await waitFor(() => expect(document.querySelector(drawn)).not.toBeNull())
    page.rerender(at({ from: 2, to: 3, turn: {} }))
    await waitFor(() => expect(document.querySelectorAll('.omne-code-lit')).toHaveLength(2))
    expect(document.querySelector(drawn)).toBeNull()
    expect(kept()).toBeNull()
    fireEvent.keyDown(screen.getByRole('button', { name: '用别的打开' }), { key: 'Enter' })
    const [other] = (await screen.findAllByRole('menuitemradio')).filter(
      item => item.getAttribute('aria-checked') === 'false',
    )
    fireEvent.click(other!)
    await waitFor(() => expect(document.querySelector(drawn)).not.toBeNull())
    page.rerender(at({ from: 3, to: 3, turn: {} }))
    await waitFor(() => expect(document.querySelectorAll('.omne-code-lit')).toHaveLength(1))
  },
)

it('what is no text is not turned, whatever lines are asked for', async () => {
  const { viewer } = await world()
  const source = memorySource('a.png', '', new Uint8Array([137, 80, 0, 1]))
  render(<>{viewer.draw({ source, goTo: { from: 1, to: 1, turn: {} } })}</>)
  await act(() => new Promise(done => setTimeout(done, 40)))
  expect(document.body.textContent).toContain('a.png')
  expect(document.querySelector('.omne-media-code')).toBeNull()
})

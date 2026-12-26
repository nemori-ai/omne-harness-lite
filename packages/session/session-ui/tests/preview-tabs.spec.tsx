// @vitest-environment happy-dom
import type { FileSource } from '@omne-harness/file-view-contract'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useContext, useState } from 'react'
import {
  EMPTY_PREVIEWS,
  closePreview,
  movePreview,
  openPreview,
  previewKey,
  navigatePreview,
  type PreviewTarget,
} from '../src/model/preview-tabs.ts'
import { PreviewDoor } from '../src/model/preview-files.ts'
import { OpenPreview } from '../src/view/open-preview.tsx'
import { fileNote } from '../src/model/file-preview.ts'
import { PreviewBoundary, PreviewContext } from '../src/view/preview.tsx'
import { entryOf } from '../src/model/content.ts'
import { toPlain } from '../src/model/plain.ts'
import { messageEntry } from './fixtures/frames.ts'
import { blockOf, blockSources, testDrafts, testSource } from './fixtures/preview-files.ts'
import { userMessage } from '@omne-harness/session-protocol'
import type { BlockSource } from '../src/model/conversation.ts'

afterEach(cleanup)
const target = (n: number): PreviewTarget => ({ kind: 'web', url: `https://example.org/${n}` })
it('seed 20261201: 30000 open/close operations preserve unique identities, selection and neighboring closure', () => {
  let seed = 20261201,
    state = EMPTY_PREVIEWS
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed
  }
  for (let i = 0; i < 30000; i++) {
    const n = random() % 30,
      key = previewKey(target(n)),
      before = state
    if (random() % 3 !== 0) {
      state = openPreview(state, target(n))
      expect(state.active).toBe(key)
    } else {
      const index = before.tabs.findIndex(tab => tab.key === key)
      state = closePreview(state, key)
      if (index !== -1 && before.active === key)
        expect(state.active).toBe(state.tabs[Math.min(index, state.tabs.length - 1)]?.key ?? null)
      else expect(state.active).toBe(before.active)
    }
    expect(new Set(state.tabs.map(tab => tab.key)).size).toBe(state.tabs.length)
    expect(state.active === null).toBe(state.tabs.length === 0)
    if (state.active !== null) expect(state.tabs.some(tab => tab.key === state.active)).toBe(true)
  }
})
const entries = ['A', 'B'].map((name, index) => {
  const entry = messageEntry(String(index), String(index), 'assistant', [
    {
      kind: 'file',
      id: name,
      name: `${name}.pdf`,
      visibility: { toHuman: true, toModel: true },
      ref: {
        storage: 'media',
        key: name,
        digest: `sha256:${name}`,
        bytes: '1',
        mediaType: 'application/pdf',
      },
    },
  ])
  return entryOf(entry)
})
it('deduplicates a delivered version across receipts while separating source and revised content', () => {
  const file = (message: string, storage: string, digest: string): PreviewTarget => ({
    kind: 'file',
    file: blockSources.of({
      tenant: 'tenant',
      content: { id: message, name: 'report.pdf', ref: { storage, key: 'report', digest } },
      delivered: true,
      openBeside: async () => ({ kind: 'opened' }),
    })!,
  })
  let state = openPreview(EMPTY_PREVIEWS, file('message-a', 'media', 'sha256:one'))
  state = openPreview(state, file('message-b', 'media', 'sha256:one'))
  expect(state.tabs).toHaveLength(1)
  state = openPreview(state, file('message-c', 'media', 'sha256:two'))
  state = openPreview(state, file('message-d', 'other', 'sha256:two'))
  expect(state.tabs).toHaveLength(3)
})
function Actions() {
  const preview = useContext(PreviewContext)
  return (
    <>
      <button onClick={() => preview?.openLink('A.pdf')}>打开 A</button>
      <button onClick={() => preview?.openLink('B.pdf')}>打开 B</button>
      <button onClick={() => preview?.openLink('https://example.org')}>测试网页</button>
    </>
  )
}
function File({ name }: { name: string }) {
  const [page, setPage] = useState(1)
  return (
    <button onClick={() => setPage(page + 1)}>
      {name} page {page}
    </button>
  )
}
function Harness({ session }: { session: string }) {
  return (
    <PreviewBoundary
      key={session}
      scope="tenant"
      session={session}
      entries={entries}
      openedThrough="1"
      readThrough="1"
      sources={blockSources}
      viewer={{ draw: ({ source }) => <File name={blockOf(source)} />, drafts: testDrafts() }}
      webPreview={({ url, onNavigate }) => (
        <div data-testid="web">
          {url}
          <button onClick={() => onNavigate?.('https://example.org/final')}>跟随导航</button>
        </div>
      )}
    >
      {entry => (
        <>
          <OpenPreview />
          <Actions />
          {entry?.node}
        </>
      )}
    </PreviewBoundary>
  )
}
it('keeps A/B file pages, deduplicates reopen, unmounts inactive websites and clears on session change', () => {
  const view = render(<Harness session="one" />)
  fireEvent.click(screen.getByText('打开 A'))
  fireEvent.click(screen.getByText('A page 1'))
  fireEvent.click(screen.getByText('打开 B'))
  expect(screen.getAllByRole('tab')).toHaveLength(2)
  fireEvent.click(screen.getByText('测试网页'))
  expect(screen.getByTestId('web')).toBeTruthy()
  fireEvent.click(screen.getByRole('tab', { name: 'A.pdf' }))
  expect(screen.queryByTestId('web')).toBeNull()
  expect(screen.getByText('A page 2')).toBeTruthy()
  fireEvent.click(screen.getByText('打开 A'))
  expect(screen.getAllByRole('tab')).toHaveLength(3)
  fireEvent.click(screen.getByRole('button', { name: '关闭 B.pdf' }))
  expect(screen.getByRole('tab', { name: 'A.pdf' }).getAttribute('aria-selected')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: '关闭 A.pdf' }))
  expect(screen.getByTestId('web')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '关闭 example.org' }))
  expect(screen.queryByRole('tablist')).toBeNull()
  fireEvent.click(screen.getByText('打开 A'))
  view.rerender(<Harness session="two" />)
  expect(screen.queryByRole('tablist')).toBeNull()
})

it('hides the file that is not in front without taking it down: its page is the same one when it returns', () => {
  render(<Harness session="kept" />)
  fireEvent.click(screen.getByText('打开 A'))
  const page = screen.getByText('A page 1')
  const pane = page.closest<HTMLElement>('[role="tabpanel"]')!
  fireEvent.click(screen.getByText('打开 B'))
  expect(pane.hidden).toBe(true)
  expect(pane.contains(page) && page.isConnected).toBe(true)
  fireEvent.click(screen.getByRole('tab', { name: 'A.pdf' }))
  expect(pane.hidden).toBe(false)
  expect(screen.getByText('A page 1')).toBe(page)
})

it('opens from an empty tab set through the discoverable picker and returns to the last webpage URL', () => {
  render(<Harness session="entry" />)
  expect(screen.queryByRole('tablist')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '打开文件或网页' }))
  fireEvent.change(screen.getByRole('textbox', { name: '网页地址' }), {
    target: { value: 'https://name:password@example.org' },
  })
  fireEvent.click(screen.getByRole('button', { name: '打开网页' }))
  expect(screen.getByRole('alert').textContent).toContain('HTTP')
  fireEvent.change(screen.getByRole('textbox', { name: '网页地址' }), {
    target: { value: 'https://example.org' },
  })
  fireEvent.click(screen.getByRole('button', { name: '打开网页' }))
  expect(screen.getByTestId('web').textContent).toContain('https://example.org/')
  fireEvent.click(screen.getByText('跟随导航'))
  fireEvent.click(screen.getByRole('button', { name: '打开文件或网页' }))
  fireEvent.click(screen.getByRole('radio', { name: 'A.pdf' }))
  expect(screen.getByText('A page 1')).toBeTruthy()
  fireEvent.click(screen.getByRole('tab', { name: 'example.org' }))
  expect(screen.getByTestId('web').textContent).toContain('https://example.org/final')
  expect(screen.getAllByRole('tab')).toHaveLength(2)
})

it('seed 104729: 1000 navigation updates keep tab identity and ignore unsafe destinations', () => {
  let state = openPreview(EMPTY_PREVIEWS, target(0))
  const key = state.active!
  for (let i = 0; i < 1000; i++) {
    const url = `https://example.org/path/${(i * 104729) % 997}`
    state = navigatePreview(state, key, url)
    expect(state.tabs[0]?.key).toBe(key)
    expect(state.tabs[0]?.target).toEqual({ kind: 'web', url })
    expect(navigatePreview(state, key, 'file:///private')).toBe(state)
    expect(navigatePreview(state, key, 'javascript:alert(1)')).toBe(state)
    expect(openPreview(state, { kind: 'web', url }).tabs).toHaveLength(1)
  }
})

it('names each delivered version by its size, and numbers the versions of one name', () => {
  const file = (digest: string, bytes: string) => ({
    name: 'report.pdf',
    digest,
    source: { message: digest, block: 'file', content: { ref: { bytes, digest } } },
  })
  const one = file('sha256:one', '512')
  const two = file('sha256:two', '37173')
  expect(fileNote(one, [one])).toBe('512 B')
  expect(fileNote(two, [one, two])).toBe('36.3 KB · 第 2 版')
  render(<Harness session="sizes" />)
  fireEvent.click(screen.getByRole('button', { name: '打开文件或网页' }))
  expect(screen.getByRole('radio', { name: 'A.pdf' }).textContent).not.toContain('sha256')
  expect(screen.getByRole('radio', { name: 'A.pdf' }).textContent).toContain('1 B')
})

it('closes the focused tab with Delete, hands the focus to its neighbour, then back to the opener', () => {
  render(<Harness session="keys" />)
  fireEvent.click(screen.getByText('打开 A'))
  fireEvent.click(screen.getByText('打开 B'))
  expect(screen.getByRole('button', { name: '关闭 A.pdf' }).getAttribute('tabindex')).toBe('-1')
  const b = screen.getByRole('tab', { name: 'B.pdf' })
  b.focus()
  fireEvent.keyDown(b, { key: 'Delete' })
  expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'A.pdf' }))
  fireEvent.keyDown(screen.getByRole('tab', { name: 'A.pdf' }), { key: 'Backspace' })
  expect(screen.queryByRole('tablist')).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '打开文件或网页' }))
})

it('keeps a web tab without a way back unless a file preview opened it', () => {
  let state = openPreview(EMPTY_PREVIEWS, target(0))
  const file = state.active
  state = openPreview(state, target(1))
  expect(state.tabs[1]?.from).toBeNull()
  state = openPreview(state, target(2), file)
  expect(state.tabs[2]?.from).toBe(file)
})

it('a file the person attached is titled by the name its source knows, as it learns it, not by a name the block does not carry', async () => {
  const ref = {
    storage: 'media',
    key: 'k-report',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    bytes: '1709',
    digest: 'sha256:report',
  }
  const message = await userMessage({
    inputId: 'input-1',
    text: '看看这份文件',
    attachments: [{ kind: 'file', ref }],
  })
  const payload = toPlain({
    kind: 'object',
    entries: [
      { key: 'kind', value: { kind: 'string', value: 'message.user' } },
      { key: 'message', value: message },
    ],
  })
  const attached = { entryId: '0', revision: '0', kind: 'message.user', payload }
  const blocks = (payload as { message: { id: string; blocks: { id: string }[] } }).message
  const file = blocks.blocks[1]!
  const source: BlockSource = { message: blocks.id, block: file.id, content: file }
  const attachedFile = testSource('k-report', '附件.document')
  function Open() {
    const preview = useContext(PreviewContext)
    return <button onClick={() => preview?.openFile(source)}>预览文件</button>
  }
  render(
    <PreviewBoundary
      scope="tenant"
      session="one"
      entries={[attached]}
      openedThrough="0"
      readThrough="0"
      sources={{ of: () => ({ source: attachedFile }) }}
      viewer={{ draw: () => null, drafts: testDrafts() }}
    >
      {entry => (
        <>
          <Open />
          {entry?.node}
        </>
      )}
    </PreviewBoundary>,
  )
  fireEvent.click(screen.getByText('预览文件'))
  expect(screen.getByRole('tab').textContent).toBe('附件.document')
  act(() => attachedFile.rename('report.docx'))
  expect(screen.getByRole('tab').textContent).toBe('report.docx')
  expect(screen.getByRole('button', { name: '关闭 report.docx' })).toBeTruthy()
})

it('takes in a file from any other module while a session is open: one tab for one identity, named with where it is from while another has its name', () => {
  const door = new PreviewDoor()
  expect(door.here()).toBeNull()
  const drawn = vi.fn()
  const Page = ({ session }: { session: string | null }) => (
    <PreviewBoundary
      scope="tenant"
      session={session}
      entries={[]}
      openedThrough="0"
      readThrough="0"
      viewer={{
        draw: file => (drawn(file), (<p>{file.source.identity}</p>)),
        drafts: testDrafts(),
      }}
      door={door}
    >
      {entry => entry?.node}
    </PreviewBoundary>
  )
  const view = render(<Page session="one" />)
  const open = (...of: Parameters<typeof testSource>) => {
    const source = testSource(...of)
    act(() => expect(door.here()?.({ source, actions: '取回' })).toBe('opened'))
    return source
  }
  const titles = () => screen.getAllByRole('tab').map(tab => tab.textContent)
  const first = open('shop/src', 'index.ts', 'src/index.ts')
  expect(titles()).toEqual(['index.ts'])
  expect(drawn).toHaveBeenLastCalledWith(
    expect.objectContaining({ source: first, actions: '取回', openWeb: expect.any(Function) }),
  )
  const second = open('shop/docs', 'index.ts', 'docs/index.ts')
  expect(titles()).toEqual(['index.ts src/index.ts', 'index.ts docs/index.ts'])
  open('shop/src', 'index.ts', 'src/index.ts')
  expect(titles()).toHaveLength(2)
  expect(screen.getAllByRole('tab')[0]?.getAttribute('aria-selected')).toBe('true')
  act(() => second.rename('main.ts'))
  expect(titles()).toEqual(['index.ts', 'main.ts'])
  const asked = door.here()
  view.rerender(<Page key="two" session="two" />)
  expect(asked?.({ source: first })).toBe('left')
  expect(screen.queryByRole('tab')).toBeNull()
  view.rerender(<Page key="two" session={null} />)
  expect(door.here()).toBeNull()
  view.unmount()
  expect(door.here()).toBeNull()
})

it('a link in a file goes on from its tab: another file beside it, or the web with a way back', async () => {
  const sources = { of: vi.fn(blockSources.of) }
  render(
    <PreviewBoundary
      scope="tenant"
      session="links"
      entries={entries}
      openedThrough="1"
      readThrough="1"
      sources={sources}
      viewer={{
        drafts: testDrafts(),
        draw: ({ source, openWeb }) => (
          <button onClick={() => openWeb('https://example.org/')}>
            {blockOf(source)} 里的网页
          </button>
        ),
      }}
      webPreview={({ url }) => <p data-testid="web">{url}</p>}
    >
      {entry => (
        <>
          <Actions />
          {entry?.node}
        </>
      )}
    </PreviewBoundary>,
  )
  fireEvent.click(screen.getByText('打开 A'))
  const { openBeside } = sources.of.mock.results[0]!.value!.source
  let answer: unknown
  await act(async () => (answer = await openBeside!('B.pdf')))
  expect(answer).toEqual({ kind: 'opened' })
  expect(screen.getByRole('tab', { name: 'B.pdf' }).getAttribute('aria-selected')).toBe('true')
  await act(async () => (answer = await openBeside!('mailto:a@example.org')))
  expect(answer).toEqual({ kind: 'missing', reason: '这个链接没有指到一个文件。' })
  fireEvent.click(screen.getByText('A 里的网页'))
  expect(screen.getByTestId('web').textContent).toBe('https://example.org/')
  fireEvent.click(screen.getByRole('button', { name: '回到 A.pdf' }))
  expect(screen.getByText('A 里的网页')).toBeTruthy()
})

it('says so when nobody makes a source of the file, and when nobody draws one', () => {
  const Page = ({ made }: { made: boolean }) => (
    <PreviewBoundary
      scope="tenant"
      session="bare"
      entries={entries}
      openedThrough="1"
      readThrough="1"
      {...(made ? { sources: blockSources } : {})}
    >
      {entry => (
        <>
          <Actions />
          {entry?.node}
        </>
      )}
    </PreviewBoundary>
  )
  const view = render(<Page made={false} />)
  fireEvent.click(screen.getByText('打开 A'))
  expect(screen.getByRole('status').textContent).toBe('此文件没有可用的预览。')
  view.rerender(<Page made />)
  fireEvent.click(screen.getByText('打开 A'))
  expect(screen.getByRole('tab', { selected: true }).textContent).toBe('A.pdf')
  expect(screen.getByText('这里打不开文件预览。')).toBeTruthy()
})

describe('an open file with a draft', () => {
  const dotOf = (name: string) =>
    within(screen.getByRole('tab', { name: new RegExp(name) })).queryByRole('img', {
      name: '有没存的改动',
    })

  function opened(...names: readonly string[]) {
    const door = new PreviewDoor()
    const drafts = testDrafts()
    const moves = new Map<string, (to: FileSource) => void>()
    render(
      <PreviewBoundary
        scope="tenant"
        session="one"
        entries={[]}
        openedThrough="0"
        readThrough="0"
        viewer={{
          draw: ({ source, moved }) => {
            moves.set(source.identity, moved)
            return <File name={source.facts().origin} />
          },
          drafts,
        }}
        door={door}
      >
        {entry => entry?.node}
      </PreviewBoundary>,
    )
    const open = (name: string) =>
      act(() => void door.here()?.({ source: testSource(name, name, `src/${name}`) }))
    names.forEach(open)
    return {
      open,
      keepUntil: drafts.keepUntil,
      mark: (marks: Parameters<typeof drafts.mark>[0]) => act(() => drafts.mark(marks)),
      move: (from: string, to: FileSource) => act(() => moves.get(from)?.(to)),
    }
  }

  it('has a dot on its tab as long as the draft is there', () => {
    const { mark } = opened('a.ts', 'b.ts')
    expect(dotOf('a.ts')).toBeNull()
    mark(new Map([['a.ts', 'drafted']]))
    expect([dotOf('a.ts') === null, dotOf('b.ts')]).toEqual([false, null])
    mark(new Map())
    expect(dotOf('a.ts')).toBeNull()
  })

  it('is closed at once when this device has the draft, and after one question when only this window does', async () => {
    const { mark } = opened('a.ts', 'b.ts')
    const close = () =>
      act(async () => fireEvent.click(screen.getByRole('button', { name: '关闭 a.ts' })))
    mark(new Map([['a.ts', 'only-here']]))
    await close()
    const question = screen.getByRole('alertdialog', { name: '关掉 a.ts' })
    expect(document.activeElement).toBe(within(question).getByText('先不关'))
    fireEvent.click(within(question).getByText('先不关'))
    expect([screen.queryByRole('alertdialog'), screen.getAllByRole('tab').length]).toEqual([
      null,
      2,
    ])
    await close()
    fireEvent.click(screen.getByText('关掉标签'))
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['b.ts'])
    mark(new Map([['b.ts', 'drafted']]))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '关闭 b.ts' })))
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it('is closed once this device has all that was typed, and asks when it does not take it; tabs opened meanwhile stay', async () => {
    const { mark, open, keepUntil } = opened('a.ts', 'b.ts')
    const closeWhile = (name: string) => {
      const { promise, resolve } = Promise.withResolvers<void>()
      keepUntil(promise)
      mark(new Map([[name, 'drafted']]))
      fireEvent.click(screen.getByRole('button', { name: `关闭 ${name}` }))
      return () => act(async () => resolve())
    }
    const names = () => screen.getAllByRole('tab').map(tab => tab.textContent)
    const isKept = closeWhile('a.ts')
    await act(async () => undefined)
    expect(names()).toEqual(['a.ts', 'b.ts'])
    open('c.ts')
    await isKept()
    expect(names()).toEqual(['b.ts', 'c.ts'])
    const isOver = closeWhile('b.ts')
    mark(new Map([['b.ts', 'only-here']]))
    await isOver()
    expect(screen.getByRole('alertdialog', { name: '关掉 b.ts' })).toBeTruthy()
  })

  it('goes by its new name when it moved, and what is drawn of it stays the same', () => {
    const { mark, move } = opened('a.ts', 'b.ts')
    fireEvent.click(screen.getByText('src/a.ts page 1'))
    mark(new Map([['lib/c.ts', 'drafted']]))
    move('a.ts', testSource('lib/c.ts', 'c.ts', 'lib/c.ts'))
    expect(screen.getByText('lib/c.ts page 2')).toBeTruthy()
    expect(dotOf('c.ts')).not.toBeNull()
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['c.ts', 'b.ts'])
  })

  it('is open once: a tab the file had where it went gives way', () => {
    const tabOf = (name: string): PreviewTarget => ({
      kind: 'file',
      file: { source: testSource(name, name) },
    })
    let state = openPreview(openPreview(EMPTY_PREVIEWS, tabOf('a.ts')), tabOf('b.ts'))
    const [a] = state.tabs
    state = movePreview(state, a!.key, testSource('b.ts', 'b.ts'))
    expect([state.tabs.map(({ key }) => key), state.active]).toEqual([[a!.key], a!.key])
    // What is at the old place now is another file, and opens in a tab of its own.
    state = openPreview(state, tabOf('a.ts'))
    expect(new Set(state.tabs.map(({ key }) => key)).size).toBe(2)
    expect(openPreview(state, tabOf('b.ts')).active).toBe(a!.key)
  })
})

// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useContext, useState } from 'react'
import {
  EMPTY_PREVIEWS,
  closePreview,
  openPreview,
  previewKey,
  navigatePreview,
} from '../src/model/preview-tabs.ts'
import type { PreviewTarget } from '../src/model/file-preview.ts'
import { OpenPreview } from '../src/view/open-preview.tsx'
import { fileNote } from '../src/model/file-preview.ts'
import { PreviewBoundary, PreviewContext } from '../src/view/preview.tsx'
import { entryOf } from '../src/model/content.ts'
import { toPlain } from '../src/model/plain.ts'
import { messageEntry } from './fixtures/frames.ts'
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
    file: {
      name: 'report.pdf',
      digest,
      source: {
        message,
        block: 'file',
        content: {
          ref: { storage, key: 'report', digest },
        },
      },
    },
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
      renderFile={source => <File name={source.block} />}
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

it('a file the person attached is titled by the drawer of file blocks, the reader the bubble uses, not by a name the block does not carry', async () => {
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
  const uploaded: Readonly<Record<string, string>> = { 'k-report': 'report.docx' }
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
      renderFile={() => null}
      renderTitle={(drawn, fallback) => {
        const content = drawn.content as { ref: { key: string } }
        return uploaded[content.ref.key] ?? fallback
      }}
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
  expect(screen.getByRole('tab').textContent).toBe('report.docx')
  expect(screen.getByRole('button', { name: '关闭 report.docx' })).toBeTruthy()
})

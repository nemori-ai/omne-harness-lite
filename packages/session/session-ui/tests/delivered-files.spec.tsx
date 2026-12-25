// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useContext } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  listedFiles,
  mergedFiles,
  previewLink,
  type DeliveredFile,
  type ListedFiles,
} from '../src/model/file-preview.ts'
import { entryOf } from '../src/model/content.ts'
import { EMPTY_PREVIEWS, openPreview, settlePreview } from '../src/model/preview-tabs.ts'
import { OpenPreview } from '../src/view/open-preview.tsx'
import { PreviewBoundary, PreviewContext } from '../src/view/preview.tsx'
import { SessionDriver } from '../src/model/session-driver.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { messageEntry } from './fixtures/frames.ts'
import { blockOf, blockSources, testSource, testDrafts } from './fixtures/preview-files.ts'

afterEach(cleanup)

const block = (name: string, digest = `sha256:${name}`) => ({
  kind: 'file',
  id: name,
  name,
  visibility: { toHuman: true, toModel: false },
  ref: { storage: 'media', key: name, digest, bytes: '1', mediaType: 'text/markdown' },
})
const delivered = (name: string, message: string, digest?: string): DeliveredFile => ({
  name,
  digest: digest ?? `sha256:${name}`,
  source: { message, block: name, content: block(name, digest) },
})
/** The page holds only the newest part of the history: `late.md`, not `early.md`. */
const loaded = [entryOf(messageEntry('9', '9', 'tool', [block('late.md')]))]
const link = (name: string) => `#omne-file/${encodeURIComponent(`sha256:${name}`)}/${name}`

function Links({ hrefs }: { hrefs: readonly string[] }) {
  const preview = useContext(PreviewContext)
  return (
    <>
      {hrefs.map(href => (
        <button key={href} onClick={() => preview?.openLink(href)}>
          {href}
        </button>
      ))}
    </>
  )
}

function Page({
  listFiles,
  hrefs,
}: {
  listFiles?: () => Promise<ListedFiles>
  hrefs: readonly string[]
}) {
  return (
    <PreviewBoundary
      scope="tenant"
      session="s"
      entries={loaded}
      openedThrough="1"
      readThrough="1"
      sources={blockSources}
      viewer={{
        drafts: testDrafts(),
        draw: ({ source }) => (
          <p>
            画 {blockOf(source)} {source.facts().origin}
          </p>
        ),
      }}
      listFiles={listFiles}
    >
      {entry => (
        <>
          <OpenPreview />
          <Links hrefs={hrefs} />
          {entry?.node}
        </>
      )}
    </PreviewBoundary>
  )
}

it('opens a link to a file the page has not read by asking the server for what the session delivered', async () => {
  const listFiles = vi.fn(async () => [delivered('early.md', 'm1'), delivered('late.md', 'm9')])
  render(<Page listFiles={listFiles} hrefs={[link('early.md'), link('late.md')]} />)
  fireEvent.click(screen.getByText(link('late.md')))
  expect(screen.getByText('画 late.md 交付的')).not.toBeNull()
  expect(listFiles).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText(link('early.md')))
  expect(await screen.findByText('画 early.md 交付的')).not.toBeNull()
  expect(listFiles).toHaveBeenCalledTimes(1)
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['late.md', 'early.md'])
})

it('says which of three things is the matter when a link opens no file', async () => {
  const none = render(<Page listFiles={async () => []} hrefs={[link('gone.md')]} />)
  fireEvent.click(screen.getByText(link('gone.md')))
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toBe(
      '当前会话没有已交付的「gone.md」。文件地址不能授予读取权限。',
    ),
  )
  none.unmount()
  const unknown = render(<Page listFiles={async () => 'unavailable'} hrefs={[link('early.md')]} />)
  fireEvent.click(screen.getByText(link('early.md')))
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toBe(
      '现在读不到这个会话交付了哪些文件，没法打开「early.md」。稍后再试。',
    ),
  )
  unknown.unmount()
  const versions = async () => [
    delivered('plan.md', 'm1', 'sha256:one'),
    delivered('plan.md', 'm2', 'sha256:two'),
  ]
  render(<Page listFiles={versions} hrefs={['plan.md']} />)
  fireEvent.click(screen.getByText('plan.md'))
  expect(screen.getByRole('status').textContent).toBe('正在找「plan.md」…')
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toBe(
      '「plan.md」在这个会话里交付过几个版本，从「打开文件或网页」里挑一个。',
    ),
  )
})

it('a server that throws is one that cannot be read; without a server the page answers from what it holds', async () => {
  const thrown = render(
    <Page listFiles={() => Promise.reject(new Error('down'))} hrefs={[link('early.md')]} />,
  )
  fireEvent.click(screen.getByText(link('early.md')))
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('现在读不到'))
  thrown.unmount()
  render(<Page hrefs={[link('early.md')]} />)
  fireEvent.click(screen.getByText(link('early.md')))
  expect(screen.getByRole('status').textContent).toContain('当前会话没有已交付的「early.md」')
})

it('the picker lists every file the session delivered once it opens, not only what the page has read', async () => {
  const listFiles = vi.fn(async () => [delivered('early.md', 'm1'), delivered('late.md', 'm9')])
  render(<Page listFiles={listFiles} hrefs={[]} />)
  fireEvent.click(screen.getByRole('button', { name: '打开文件或网页' }))
  await waitFor(() => expect(screen.getByText('early.md')).not.toBeNull())
  expect(listFiles).toHaveBeenCalledTimes(1)
  expect(screen.getAllByRole('radio').map(row => row.textContent)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('early.md'),
      expect.stringContaining('late.md'),
    ]),
  )
})

it('reads what the server lists into files, and joins it with what has arrived, each file once', () => {
  const tree = (value: unknown): never =>
    (typeof value === 'string'
      ? { kind: 'string', value }
      : typeof value === 'boolean'
        ? { kind: 'boolean', value }
        : {
            kind: 'object',
            entries: Object.entries(value as object).map(([key, item]) => ({
              key,
              value: tree(item),
            })),
          }) as never
  const listed = listedFiles([
    { message: 'm1', block: 'early.md', content: tree(block('early.md')) },
    { message: 'm2', block: 'x', content: tree({ kind: 'file', id: 'x' }) },
  ])
  expect(listed).toEqual([delivered('early.md', 'm1')])
  const both = mergedFiles(listed, [delivered('early.md', 'm1'), delivered('late.md', 'm9')])
  expect(both.map(file => file.name)).toEqual(['early.md', 'late.md'])
  expect(previewLink(link('early.md'), both)).toMatchObject({ kind: 'file' })
})

it('the driver asks the server for the files of one session, and says apart a server that cannot answer from one that will not', async () => {
  const tenant = { organization: 'org_0', account: 'acc_0' } as never
  const fake = createFakeClient()
  const driver = new SessionDriver({ client: fake.client, tenant, newId: () => 'id' })
  const asked = driver.deliveredFiles('ses_1')
  const call = await fake.next('list-delivered-files')
  expect(call.body).toEqual({ tenant, session: 'ses_1' })
  call.answer({ outcome: 'succeeded', body: { upper: '9', files: [] } })
  expect(await asked).toEqual([])
  const refused = driver.deliveredFiles('ses_1')
  ;(await fake.next('list-delivered-files')).answer({ outcome: 'basis-unavailable' })
  expect(await refused).toBe('unavailable')
  const denied = driver.deliveredFiles('ses_1')
  ;(await fake.next('list-delivered-files')).answer({ outcome: 'denied' })
  expect(await denied).toBe('refused')
})

it('a name is settled against everything the session delivered, not against the pages the page holds', async () => {
  const older = async () => [delivered('late.md', 'm1', 'sha256:older'), delivered('late.md', 'm9')]
  render(<Page listFiles={older} hrefs={['late.md', link('late.md')]} />)
  fireEvent.click(screen.getByText('late.md'))
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('交付过几个版本'))
  fireEvent.click(screen.getByText(link('late.md')))
  expect(screen.getByText('画 late.md 交付的')).not.toBeNull()
})

it('asks the server once for several links pressed while it reads, and leaves a tab the person closed closed', async () => {
  let answer: (files: ListedFiles) => void = () => undefined
  const listFiles = vi.fn(() => new Promise<ListedFiles>(resolve => (answer = resolve)))
  render(<Page listFiles={listFiles} hrefs={[link('early.md'), link('other.md')]} />)
  fireEvent.click(screen.getByText(link('early.md')))
  fireEvent.click(screen.getByText(link('other.md')))
  expect(listFiles).toHaveBeenCalledTimes(1)
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['early.md', 'other.md'])
  fireEvent.click(screen.getByRole('button', { name: '关闭 other.md' }))
  answer([delivered('early.md', 'm1'), delivered('other.md', 'm2')])
  expect(await screen.findByText('画 early.md 交付的')).not.toBeNull()
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['early.md'])
})

it('a server that will not say leaves the page with what it holds', async () => {
  render(<Page listFiles={async () => 'refused'} hrefs={[link('early.md')]} />)
  fireEvent.click(screen.getByText(link('early.md')))
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toContain('当前会话没有已交付的「early.md」'),
  )
})

it('the picker opens a file the page has not read, and says what it does not know instead of «none»', async () => {
  const listFiles = vi.fn<() => Promise<ListedFiles>>(async () => [delivered('early.md', 'm1')])
  const view = render(<Page listFiles={listFiles} hrefs={[]} />)
  fireEvent.click(screen.getByRole('button', { name: '打开文件或网页' }))
  fireEvent.click(await screen.findByRole('radio', { name: /early\.md/ }))
  expect(await screen.findByText('画 early.md 交付的')).not.toBeNull()
  view.unmount()
  listFiles.mockResolvedValue('unavailable')
  render(<Page listFiles={listFiles} hrefs={[]} />)
  fireEvent.click(screen.getByRole('button', { name: '打开文件或网页' }))
  expect((await screen.findByRole('status')).textContent).toContain(
    '现在读不到这个会话交付了哪些文件',
  )
})

it('a tab that could not be placed takes the newer reason, and a waiting tab turns into the file it was waiting for', () => {
  const missing = (why: 'unknown' | 'none' | 'reading') =>
    ({ kind: 'missing', label: 'a.md', why }) as const
  const again = openPreview(openPreview(EMPTY_PREVIEWS, missing('unknown')), missing('none'))
  expect(again.tabs.map(tab => tab.target)).toEqual([missing('none')])
  const waiting = openPreview(EMPTY_PREVIEWS, missing('reading'))
  const file = { kind: 'file', file: { source: testSource('a', 'a.md') } } as const
  const settled = settlePreview(waiting, waiting.tabs[0]!.key, file)
  expect(settled.tabs.map(tab => tab.target.kind)).toEqual(['file'])
  expect(settled.active).toBe(settled.tabs[0]?.key)
  const twice = settlePreview(openPreview(settled, missing('reading')), waiting.tabs[0]!.key, file)
  expect(twice.tabs).toHaveLength(1)
  expect(settlePreview(EMPTY_PREVIEWS, waiting.tabs[0]!.key, file)).toBe(EMPTY_PREVIEWS)
})

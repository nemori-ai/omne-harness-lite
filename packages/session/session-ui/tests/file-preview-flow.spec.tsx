// @vitest-environment happy-dom
import type { Context } from '@deepseek-ai/cordis'
import type { ReactNode } from 'react'
import type { FileViewer } from '../src/cordis.ts'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionBlockRender, sessionSide } from '../src/cordis.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import {
  assistantEntry,
  listed,
  listPage,
  messageEntry,
  page,
  stateFrame,
  toolCallBlock,
} from './fixtures/frames.ts'
import { blockOf, blockSources, testDrafts } from './fixtures/preview-files.ts'
import { stubRoom } from './fixtures/room.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
/** What the assembly hands the session to see files with. */
function seeing(root: Context, draw: (file: Parameters<FileViewer['draw']>[0]) => ReactNode) {
  providerOf(root, TAKEN.fileSources).attach(blockSources)
  providerOf(root, TAKEN.fileViewer).attach({ draw, drafts: testDrafts() })
}
const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 30))
  })

it.each([1440, 600])(
  'opens delivered files and websites in the current session, returns to the same file, and clears on session change at width %s',
  async width => {
    stubRoom(width)
    const fake = createFakeClient()
    const mounted = await mountModule(fake.client, TENANT, {
      webPreview: ({ url, scope }) => (
        <div data-testid="web-preview">
          {url}|{scope}
        </div>
      ),
    })
    await act(async () => {
      await mounted.root.plugin({
        name: 'file-renderer',
        inject: ['shell'],
        apply(ctx: Context) {
          sessionBlockRender.put(ctx.shell, 'file', ({ subject }) => (
            <button onClick={subject.openPreview}>预览已交付文件</button>
          ))
        },
      })
      seeing(mounted.root, ({ source, openWeb }) => (
        <div data-testid="file-preview">
          {blockOf(source)}
          <button onClick={() => openWeb('https://example.org/source')}>文中来源</button>
        </div>
      ))
    })
    ;(await fake.next('list-sessions')).answer(
      listPage([listed('session-a', '甲'), listed('session-b', '乙')]),
    )
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '甲' }))
    await settle()
    ;(await fake.next('read-history')).answer({
      outcome: 'succeeded',
      body: page(
        [
          messageEntry(
            '1',
            '1',
            'tool',
            [
              {
                kind: 'tool_result',
                id: 'result',
                callId: 'call',
                visibility: { toHuman: true, toModel: true },
              },
              {
                kind: 'file',
                id: 'file-1',
                name: 'report.pdf',
                visibility: { toHuman: true, toModel: true },
                ref: {
                  storage: 'media',
                  key: 'one',
                  digest: 'sha256:one',
                  bytes: '42',
                  mediaType: 'application/pdf',
                },
              },
            ],
            'message-file',
          ),
          assistantEntry(
            '2',
            '2',
            '[阅读报告](#omne-file/sha256%3Aone/report.pdf) 与 [网页](https://example.org/other)',
          ),
        ],
        '2',
      ),
    })
    await settle()
    const beforeNavigation = [...mounted.shell.navigated]
    const card = screen.getByRole('button', { name: '预览已交付文件' })
    fireEvent.click(card)
    await settle()
    expect(screen.getByTestId('file-preview').textContent).toContain('file-1')
    expect(screen.getAllByRole('button', { name: '预览已交付文件', hidden: true })).toHaveLength(1)
    fireEvent.click(screen.getByRole('link', { name: '阅读报告' }))
    await settle()
    expect(screen.getByTestId('file-preview').textContent).toContain('file-1')
    const side = document.querySelector('.omne-session-side')
    expect(side?.getAttribute('data-presentation')).toBe(width === 600 ? 'bubble' : 'docked')
    expect(mounted.shell.navigated).toEqual(beforeNavigation)
    fireEvent.click(screen.getByRole('button', { name: '文中来源' }))
    await settle()
    expect(screen.getByTestId('web-preview').textContent).toContain('https://example.org/source')
    fireEvent.click(screen.getByRole('button', { name: '回到 report.pdf' }))
    await settle()
    expect(screen.getByTestId('file-preview').textContent).toContain('file-1')
    fireEvent.click(screen.getByRole('link', { name: '网页' }))
    await settle()
    expect(screen.getByTestId('web-preview').textContent).toContain('session-a')
    expect(screen.queryByRole('button', { name: /^回到/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '乙' }))
    await settle()
    ;(await fake.next('read-history')).answer({
      outcome: 'succeeded',
      body: page([assistantEntry('1', '1', '另一个会话')], '1'),
    })
    await settle()
    expect(screen.queryByTestId('web-preview')).toBeNull()
    expect(screen.queryByTestId('file-preview')).toBeNull()
  },
)

it('opens new preview receipts, skips publish and history, and does not replay on return', async () => {
  stubRoom(1440)
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT)
  await act(async () => {
    await mounted.root.plugin({
      name: 'auto-renderer',
      inject: ['shell'],
      apply(ctx: Context) {
        sessionBlockRender.put(ctx.shell, 'file', ({ subject }) => (
          <button onClick={subject.openPreview}>打开回执</button>
        ))
      },
    })
    seeing(mounted.root, ({ source }) => <div data-testid="auto-preview">{blockOf(source)}</div>)
  })
  ;(await fake.next('list-sessions')).answer(
    listPage([listed('session-a', '甲'), listed('session-b', '乙')]),
  )
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  const call = messageEntry('1', '1', 'assistant', [toolCallBlock('call', 'Files', {})])
  const receipt = (id: string, preview: boolean) =>
    messageEntry(id, id, 'tool', [
      {
        kind: 'tool_result',
        id: `result-${id}`,
        callId: 'call',
        visibility: { toHuman: true, toModel: true },
      },
      {
        kind: 'file',
        id: `file-${id}`,
        name: 'report.html',
        ...(preview ? { presentation: 'preview' } : {}),
        visibility: { toHuman: true, toModel: false },
        ref: {
          storage: 'media',
          key: id,
          digest: `sha256:${id}`,
          bytes: '1',
          mediaType: 'text/html',
        },
      },
    ])
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([call, receipt('2', true)], '2'),
  })
  await settle()
  expect(screen.queryByTestId('auto-preview')).toBeNull()
  fake.observations[0]?.push(stateFrame(null, '3'))
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([receipt('3', false)], '3'),
  })
  await settle()
  expect(screen.queryByTestId('auto-preview')).toBeNull()
  fake.observations[0]?.push(stateFrame(null, '4'))
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([receipt('4', true)], '4'),
  })
  await settle()
  expect(screen.getByTestId('auto-preview').textContent).toBe('file-4')
  fake.observations[0]?.push(stateFrame(null, '5'))
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([assistantEntry('5', '5', '[网页](https://example.org)')], '5'),
  })
  await settle()
  fireEvent.click(screen.getByRole('link', { name: '网页' }))
  await settle()
  expect(screen.getByText('这里打不开网页预览。')).toBeTruthy()
  fake.observations[0]?.push(stateFrame(null, '6'))
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([receipt('4', true)], '6'),
  })
  await settle()
  expect(screen.getByTestId('auto-preview').closest('[hidden]')).not.toBeNull()
  expect(screen.getByText('这里打不开网页预览。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '乙' }))
  await settle()
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page([], '0') })
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page(
      [
        call,
        receipt('2', true),
        receipt('3', false),
        receipt('4', true),
        assistantEntry('5', '5', '[旧回执](#omne-file/sha256%3A2/report.html)'),
      ],
      '5',
    ),
  })
  await settle()
  expect(screen.queryByTestId('auto-preview')).toBeNull()
  fireEvent.click(screen.getByRole('link', { name: '旧回执' }))
  await settle()
  expect(screen.getByTestId('auto-preview').textContent).toBe('file-2')
  await mounted.withdraw()
})

it.each([
  ['folded', false],
  ['open on another page', true],
])(
  'closing the last preview puts the side area back as it was before the first one opened: %s',
  async (_, shown) => {
    stubRoom(1440)
    const fake = createFakeClient()
    const mounted = await mountModule(fake.client, TENANT)
    await act(async () => {
      await mounted.root.plugin({
        name: 'file-and-status',
        inject: ['shell'],
        apply(ctx: Context) {
          sessionBlockRender.put(ctx.shell, 'file', ({ subject }) => (
            <button onClick={subject.openPreview}>预览已交付文件</button>
          ))
          for (const [order, id] of ['status', 'notes'].entries())
            sessionSide.contribute(ctx.shell, {
              id,
              order,
              label: id,
              render: () => <p data-testid={id}>{id}</p>,
            })
        },
      })
      seeing(mounted.root, ({ source }) => <p data-testid="file-preview">{blockOf(source)}</p>)
    })
    ;(await fake.next('list-sessions')).answer(listPage([listed('session-a', '甲')]))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '甲' }))
    await settle()
    ;(await fake.next('read-history')).answer({
      outcome: 'succeeded',
      body: page(
        [
          messageEntry(
            '1',
            '1',
            'tool',
            [
              {
                kind: 'file',
                id: 'file-1',
                name: 'report.pdf',
                visibility: { toHuman: true, toModel: true },
                ref: {
                  storage: 'media',
                  key: 'one',
                  digest: 'sha256:one',
                  bytes: '42',
                  mediaType: 'application/pdf',
                },
              },
            ],
            'message-file',
          ),
        ],
        '1',
      ),
    })
    await settle()
    const side = () => document.querySelector<HTMLElement>('.omne-session-side')
    if (shown) {
      fireEvent.click(screen.getByRole('button', { name: 'Agent' }))
      await settle()
      fireEvent.click(screen.getByText('notes', { selector: '.omne-session-side-label' }))
    }
    await settle()
    expect(side()?.dataset['open']).toBe(String(shown))
    fireEvent.click(screen.getByRole('button', { name: '预览已交付文件' }))
    await settle()
    expect(side()?.dataset['open']).toBe('true')
    expect(screen.getByTestId('file-preview').textContent).toBe('file-1')
    fireEvent.click(screen.getByRole('button', { name: '关闭 report.pdf' }))
    await settle()
    expect(screen.queryByTestId('file-preview')).toBeNull()
    expect(side()?.dataset['open']).toBe(String(shown))
    if (shown)
      expect(screen.getByTestId('notes').closest('[data-side-pane]')?.hasAttribute('hidden')).toBe(
        false,
      )
  },
)

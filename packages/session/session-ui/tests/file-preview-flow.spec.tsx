// @vitest-environment happy-dom
import type { Context } from '@deepseek-ai/cordis'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionBlockRender } from '../src/cordis.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { assistantEntry, listed, listPage, messageEntry, page } from './fixtures/frames.ts'
import { stubRoom } from './fixtures/room.ts'
import { mountModule } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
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
          sessionBlockRender.put(ctx.shell, 'file', ({ subject }) =>
            subject.preview ? (
              <div data-testid="file-preview">
                {subject.message}|{subject.block}
                <button onClick={() => subject.openWeb?.('https://example.org/source')}>
                  文中来源
                </button>
              </div>
            ) : (
              <button onClick={subject.openPreview}>预览已交付文件</button>
            ),
          )
        },
      })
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
    fireEvent.click(screen.getByRole('link', { name: '阅读报告' }))
    await settle()
    expect(screen.getByTestId('file-preview').textContent).toContain('message-file|file-1')
    const side = document.querySelector('.omne-session-side')
    expect(side?.getAttribute('data-presentation')).toBe(width === 600 ? 'bubble' : 'docked')
    expect(mounted.shell.navigated).toEqual(beforeNavigation)
    fireEvent.click(screen.getByRole('button', { name: '文中来源' }))
    await settle()
    expect(screen.getByTestId('web-preview').textContent).toContain('https://example.org/source')
    fireEvent.click(screen.getByRole('button', { name: '返回报告' }))
    await settle()
    expect(screen.getByTestId('file-preview').textContent).toContain('message-file|file-1')
    fireEvent.click(screen.getByRole('link', { name: '网页' }))
    await settle()
    expect(screen.getByTestId('web-preview').textContent).toContain('session-a')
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

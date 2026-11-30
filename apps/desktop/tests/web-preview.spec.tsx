/** @vitest-environment happy-dom */
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DesktopWebPreview } from '../src/page/web-preview.tsx'
import type { WebPreviewCommand } from '../src/shared/preview-bridge.ts'
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.omneDesktop
})
it('hides native content under dialogs and closes the old session scope', async () => {
  const requests: WebPreviewCommand[] = []
  const bridge = vi.fn(async (command: WebPreviewCommand) => {
    requests.push(command)
    return { kind: 'unavailable' as const }
  })
  Object.assign(window, { omneDesktop: { webPreview: bridge } })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    width: 200,
    height: 200,
    top: 0,
    left: 0,
    right: 200,
    bottom: 200,
    toJSON() {},
  })
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(
    () => ({ length: 1 }) as DOMRectList,
  )
  const view = render(<DesktopWebPreview url="https://example.com" scope="tenant/session-a" />)
  await waitFor(() => expect(requests.some(command => command.action === 'open')).toBe(true))
  const opened = requests.find(command => command.action === 'open')!
  const dialog = document.createElement('div')
  dialog.setAttribute('role', 'dialog')
  document.body.append(dialog)
  await waitFor(() =>
    expect(requests.filter(command => command.action === 'layout').at(-1)).toMatchObject({
      visible: false,
    }),
  )
  dialog.remove()
  await waitFor(() =>
    expect(requests.filter(command => command.action === 'layout').at(-1)).toMatchObject({
      visible: true,
    }),
  )
  view.rerender(<DesktopWebPreview url="https://example.com" scope="tenant/session-b" />)
  await waitFor(() => expect(requests).toContainEqual({ action: 'close', id: opened.id }))
  expect(requests.filter(command => command.action === 'open')).toHaveLength(2)
})

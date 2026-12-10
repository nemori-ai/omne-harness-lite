/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DesktopDocumentRun } from '../src/page/document-run.tsx'
import { DesktopWebPreview } from '../src/page/web-preview.tsx'
import type { WebPreviewCommand } from '../src/shared/preview-bridge.ts'
const READY = {
  kind: 'ready' as const,
  url: 'https://example.com/',
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  failure: null,
  notice: null,
}
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.omneDesktop
})
it('hides native content under dialogs and closes the old session scope', async () => {
  const requests: WebPreviewCommand[] = []
  const bridge = vi.fn(async (command: WebPreviewCommand) => {
    requests.push(command)
    return READY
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
  const containingBubble = document.createElement('section')
  containingBubble.className = 'omne-ink-bubble'
  view.container.parentElement?.append(containingBubble)
  containingBubble.append(view.container)
  await waitFor(() =>
    expect(requests.filter(command => command.action === 'layout').at(-1)).toMatchObject({
      visible: true,
    }),
  )
  const transparent = document.createElement('div')
  transparent.setAttribute('role', 'dialog')
  transparent.style.opacity = '0'
  document.body.append(transparent)
  await waitFor(() =>
    expect(requests.filter(command => command.action === 'layout').at(-1)).toMatchObject({
      visible: true,
    }),
  )
  transparent.remove()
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

it('offers the system browser through a labelled icon when a site needs permission', async () => {
  const bridge = vi.fn(async (_command: WebPreviewCommand) => ({
    kind: 'ready' as const,
    url: 'https://example.com/',
    title: 'Example',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    failure: null,
    notice: '此权限请在系统浏览器中使用。',
  }))
  Object.assign(window, { omneDesktop: { webPreview: bridge } })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  render(<DesktopWebPreview url="https://example.com" scope="tenant/session" />)
  const button = await screen.findByRole('button', { name: '在系统浏览器打开' })
  expect(button.querySelector('svg')).not.toBeNull()
  fireEvent.click(button)
  await waitFor(() =>
    expect(bridge).toHaveBeenCalledWith(expect.objectContaining({ action: 'external' })),
  )
})

it('submits an address in the existing native view, keeps drafts through updates and cancels with Escape', async () => {
  let location = 'https://example.test/'
  const bridge = vi.fn(async (command: WebPreviewCommand) => {
    if (command.action === 'navigate') location = command.url
    return {
      kind: 'ready' as const,
      url: location,
      title: 'Source',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      failure: null,
      notice: null,
    }
  })
  Object.assign(window, { omneDesktop: { webPreview: bridge } })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  const notify = vi.fn()
  const view = render(<DesktopWebPreview url={location} scope="report" onNavigate={notify} />)
  const address = screen.getByRole('textbox', { name: '网页地址' }) as HTMLInputElement
  await waitFor(() => expect(notify).toHaveBeenCalledWith(location))
  fireEvent.change(address, { target: { value: 'example.org/evidence' } })
  fireEvent.submit(address.form!)
  await waitFor(() => expect(notify).toHaveBeenCalledWith('https://example.org/evidence'))
  view.rerender(<DesktopWebPreview url={location} scope="report" onNavigate={notify} />)
  expect(bridge.mock.calls.filter(([c]) => c.action === 'open')).toHaveLength(1)
  fireEvent.change(address, { target: { value: 'file:///tmp/user-private' } })
  fireEvent.submit(address.form!)
  expect(address.getAttribute('aria-invalid')).toBe('true')
  expect(bridge.mock.calls.filter(([c]) => c.action === 'navigate')).toHaveLength(1)
  fireEvent.keyDown(address, { key: 'Escape' })
  expect(address.value).toBe(location)
})

it('gives a document to run with its scope, and says so where there is no desktop to run it', async () => {
  const requests: WebPreviewCommand[] = []
  const bridge = vi.fn(async (command: WebPreviewCommand) => {
    requests.push(command)
    return READY
  })
  Object.assign(window, { omneDesktop: { webPreview: bridge } })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  const view = render(<DesktopDocumentRun html="<p>a</p>" name="a.html" scope="file-1" />)
  await waitFor(() =>
    expect(requests.find(command => command.action === 'run')).toMatchObject({
      scope: 'file-1',
      html: '<p>a</p>',
    }),
  )
  fireEvent.click(screen.getByRole('button', { name: '重新运行' }))
  await waitFor(() => expect(requests.some(command => command.action === 'reload')).toBe(true))
  view.unmount()
  delete window.omneDesktop
  render(<DesktopDocumentRun html="<p>a</p>" name="a.html" scope="file-1" />)
  expect(screen.getByRole('status').textContent).toBe('运行网页需要桌面应用。')
})

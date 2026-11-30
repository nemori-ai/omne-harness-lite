import { printDocument } from '../src/main/preview-print.ts'
import { describe, expect, it, vi } from 'vitest'
import type { Session, WebContents } from 'electron'
vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  WebContentsView: vi.fn(),
  dialog: {},
  session: {},
}))
import {
  clippedBounds,
  restrictPreviewContents,
  restrictPreviewSession,
} from '../src/main/preview-policy.ts'
import { previewCommand, printInput, webUrl } from '../src/shared/preview-bridge.ts'

describe('untrusted web preview inputs', () => {
  it('accepts only credential-free HTTP URLs and finite bounded rectangles', () => {
    for (const url of [
      'file:///etc/passwd',
      'omne-app://app/',
      'javascript:alert(1)',
      'https://user:secret@example.com',
    ])
      expect(webUrl(url)).toBeUndefined()
    expect(webUrl('https://example.com/a')).toBe('https://example.com/a')
    const command = {
      action: 'open',
      id: 'view',
      scope: 'session',
      url: 'https://example.com',
      bounds: { x: 0, y: 20, width: 200, height: 300 },
    }
    expect(previewCommand(command)?.action).toBe('open')
    expect(
      previewCommand({ ...command, bounds: { ...command.bounds, width: NaN } }),
    ).toBeUndefined()
    expect(previewCommand({ ...command, scope: '' })).toBeUndefined()
    expect(clippedBounds({ x: -10, y: 30, width: 500, height: 500 }, [400, 300])).toEqual({
      x: 0,
      y: 30,
      width: 400,
      height: 270,
    })
  })
  it('bounds print content and places a deny-by-default policy before document bytes', () => {
    expect(printInput({ html: '<p>report</p>', displayName: 'report' })).toEqual({
      html: '<p>report</p>',
      displayName: 'report',
    })
    expect(
      printInput({ html: 'a'.repeat(8 * 1024 * 1024 + 1), displayName: 'report' }),
    ).toBeUndefined()
    expect(printDocument('<script>bad()</script>', 'Report')).toMatch(
      /^<!doctype html>.*default-src 'none'.*<script>/,
    )
  })
})

it('denies permission requests, devices, downloads, and non-web protocols in a separate session', () => {
  const handlers: Record<string, Function> = {}
  const target = {
    setPermissionRequestHandler: vi.fn(handler => {
      handlers.permission = handler
    }),
    setPermissionCheckHandler: vi.fn(handler => {
      handlers.check = handler
    }),
    setDisplayMediaRequestHandler: vi.fn(),
    setDevicePermissionHandler: vi.fn(handler => {
      handlers.device = handler
    }),
    on: vi.fn((name, handler) => {
      handlers[name] = handler
    }),
    webRequest: {
      onBeforeRequest: vi.fn(handler => {
        handlers.request = handler
      }),
    },
  }
  restrictPreviewSession(target as unknown as Session, true)
  const permission = vi.fn(),
    cancel = vi.fn(),
    preventDefault = vi.fn()
  handlers.permission!({ getURL: () => 'https://example.com' }, 'media', permission)
  expect(permission).toHaveBeenCalledWith(false)
  expect(handlers.check!()).toBe(false)
  expect(handlers.device!()).toBe(false)
  const setSaveDialogOptions = vi.fn()
  handlers['will-download']!(
    { preventDefault },
    { setSaveDialogOptions, getFilename: () => 'report.pdf' },
  )
  expect(preventDefault).not.toHaveBeenCalled()
  expect(setSaveDialogOptions).toHaveBeenCalledWith({
    title: '保存网页下载',
    defaultPath: 'report.pdf',
  })
  for (const url of [
    'file:///secret',
    'omne-app://app/bridge/login-standing',
    'chrome://settings',
  ]) {
    handlers.request!({ url }, cancel)
    expect(cancel).toHaveBeenLastCalledWith({ cancel: true })
  }
  for (const url of ['https://example.com', 'wss://example.com/socket']) {
    handlers.request!({ url }, cancel)
    expect(cancel).toHaveBeenLastCalledWith({ cancel: false })
  }
  restrictPreviewSession(target as unknown as Session, false)
  handlers.request!({ url: 'https://example.com' }, cancel)
  expect(cancel).toHaveBeenLastCalledWith({ cancel: true })
})

it('allows bounded isolated web popups but denies privileged navigation', () => {
  const handlers: Record<string, Function> = {}
  const contents = {
    setWindowOpenHandler: vi.fn(handler => {
      handlers.popup = handler
    }),
    on: vi.fn((name, handler) => {
      handlers[name] = handler
    }),
  }
  restrictPreviewContents(contents as unknown as WebContents)
  expect(handlers.popup!({ url: 'https://example.com' })).toMatchObject({
    action: 'allow',
    overrideBrowserWindowOptions: { webPreferences: { sandbox: true, nodeIntegration: false } },
  })
  expect(handlers.popup!({ url: 'file:///secret' })).toEqual({ action: 'deny' })
  const preventDefault = vi.fn()
  handlers['will-navigate']!({ preventDefault }, 'file:///secret')
  handlers['will-redirect']!({ preventDefault }, 'omne-app://app/')
  handlers['will-attach-webview']!({ preventDefault })
  expect(preventDefault).toHaveBeenCalledTimes(3)
})

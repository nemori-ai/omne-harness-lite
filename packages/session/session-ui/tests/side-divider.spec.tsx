// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SideDivider } from '../src/view/side-divider.tsx'

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    get length() {
      return values.size
    },
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function dock(preview: boolean) {
  return render(
    <div className="omne-session-body">
      <SideDivider controls="right-panel" preview={preview} />
      <aside id="right-panel" />
    </div>,
  )
}

it('opens a wider reading area and remembers keyboard sizing across reopen', () => {
  const view = dock(true)
  const handle = screen.getByRole('separator')
  expect(handle.getAttribute('aria-valuenow')).toBe('42')
  expect(handle.getAttribute('aria-controls')).toBe('right-panel')
  fireEvent.keyDown(handle, { key: 'End' })
  fireEvent.keyDown(handle, { key: 'ArrowLeft' })
  expect(handle.getAttribute('aria-valuenow')).toBe('70')
  fireEvent.keyDown(handle, { key: 'Home' })
  fireEvent.keyDown(handle, { key: 'ArrowLeft' })
  expect(handle.parentElement?.style.getPropertyValue('--omne-session-side-width')).toBe('26%')
  view.unmount()
  dock(false)
  expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe('26')
})

it.each(['pointerUp', 'lostPointerCapture'] as const)(
  'remembers the last rendered width on %s',
  end => {
    dock(false)
    const handle = screen.getByRole('separator')
    const layout = handle.parentElement!
    expect(handle.getAttribute('aria-valuenow')).toBe('28')
    vi.spyOn(layout, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 1000, 600))
    Object.defineProperty(handle, 'setPointerCapture', { value: vi.fn() })
    fireEvent.pointerDown(handle, { pointerId: 5, button: 0 })
    fireEvent.pointerMove(handle, { pointerId: 5, clientX: 500 })
    expect(handle.getAttribute('aria-valuenow')).toBe('60')
    expect(window.localStorage.length).toBe(0)
    fireEvent[end](handle, { pointerId: 5, clientX: 810 })
    expect(layout.hasAttribute('data-side-drag')).toBe(false)
    cleanup()
    dock(true)
    expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe('60')
  },
)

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
  expect(handle.parentElement?.style.gridTemplateColumns).toBe(
    'minmax(0, 1fr) clamp(320px, 26%, calc(100% - var(--omne-space-page) - 400px))',
  )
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

it('maintains bounded width across 320 generated keyboard, drag and reopen actions (seed 0x51de)', () => {
  let seed = 0x51de
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed
  }
  let current = dock(true)
  let expected = 42
  for (let i = 0; i < 320; i++) {
    const handle = screen.getByRole('separator')
    const action = next() % 5
    if (action === 0) {
      current.unmount()
      current = dock(true)
    } else if (action <= 2) {
      const left = action === 1
      fireEvent.keyDown(handle, { key: left ? 'ArrowLeft' : 'ArrowRight' })
      expected = Math.max(24, Math.min(70, expected + (left ? 2 : -2)))
    } else {
      const width = 1200 + (next() % 2400)
      const start = next() % 400
      const offset = (next() % (width + 400)) - 200
      const layout = handle.parentElement!
      vi.spyOn(layout, 'getBoundingClientRect').mockReturnValue(new DOMRect(start, 0, width, 800))
      Object.defineProperty(handle, 'setPointerCapture', { value: () => {}, configurable: true })
      fireEvent.pointerDown(handle, { pointerId: 7, button: 0 })
      fireEvent.pointerMove(handle, { pointerId: 7, clientX: start + offset })
      fireEvent[action === 3 ? 'pointerUp' : 'lostPointerCapture'](handle, { pointerId: 7 })
      expected = Math.max(24, Math.min(70, Math.round(((width - offset) / width) * 100)))
    }
    expect(screen.getByRole('separator').getAttribute('aria-valuenow'), `action ${i}`).toBe(
      String(expected),
    )
  }
})

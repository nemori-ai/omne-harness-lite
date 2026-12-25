// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { OnShow } from '../src/view/on-show.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('tells each time there is room for it again, by whoever draws it now, and not while there is or is not', () => {
  let become = (_width: number): void => undefined
  let left = 0
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(told: (entries: readonly object[]) => void) {
        become = width => told([{ contentRect: { width } }])
      }
      observe(): void {}
      disconnect(): void {
        left += 1
      }
    },
  )
  const [first, second] = [vi.fn(), vi.fn()]
  const view = render(<OnShow shown={first} />)
  for (const width of [0, 320, 480, 0, 0, 480]) become(width)
  expect(first).toHaveBeenCalledTimes(2)
  view.rerender(<OnShow shown={second} />)
  for (const width of [0, 320]) become(width)
  expect([first, second].map(each => each.mock.calls.length)).toEqual([2, 1])
  view.unmount()
  expect(left).toBe(1)
})

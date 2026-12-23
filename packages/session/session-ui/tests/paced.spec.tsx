// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePaced } from '../src/view/paced.ts'

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const EVERY = 400

function paced(first: string) {
  const seen: string[] = []
  const view = renderHook(
    ({ value }) => {
      const shown = usePaced(value, EVERY)
      if (seen.at(-1) !== shown) seen.push(shown)
    },
    { initialProps: { value: first } },
  )
  return {
    seen,
    give: (value: string) => view.rerender({ value }),
    pass: (ms: number) => act(() => void vi.advanceTimersByTime(ms)),
  }
}

describe('a value that changes faster than the page follows it', () => {
  it('is given on at once after a quiet while', () => {
    const at = paced('0')
    at.give('1')
    expect(at.seen).toEqual(['0', '1'])
    at.pass(EVERY)
    at.give('2')
    expect(at.seen).toEqual(['0', '1', '2'])
  })

  it('comes once per interval while it keeps changing, and its last one always comes', () => {
    const at = paced('0')
    for (let commit = 1; commit <= 20; commit += 1) {
      at.give(String(commit))
      at.pass(50)
    }
    at.pass(EVERY)
    expect(at.seen).toEqual(['0', '1', '8', '16', '20'])
  })

  it('goes back to what was shown without telling anybody', () => {
    const at = paced('0')
    at.give('1')
    at.give('2')
    at.give('1')
    at.pass(EVERY * 2)
    expect(at.seen).toEqual(['0', '1'])
  })
})

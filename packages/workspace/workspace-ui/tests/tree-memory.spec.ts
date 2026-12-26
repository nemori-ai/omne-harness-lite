import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { treeMemory, type TextStore } from '../src/model/tree-memory.ts'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function device() {
  const kept = new Map<string, string>()
  let writes = 0
  const store: TextStore = {
    getItem: key => kept.get(key) ?? null,
    setItem: (key, value) => {
      writes += 1
      kept.set(key, value)
    },
  }
  return { opened: () => treeMemory(() => store), writes: () => writes }
}

it('still has what was opened when the window goes right after', () => {
  const { opened } = device()
  opened().write('shop', { expanded: ['src'] })
  expect(opened().read('shop')).toEqual({ expanded: ['src'], top: null })
})

it('writes where the tree was scrolled to once in a while, and no more than what is opened then', () => {
  const { opened, writes } = device()
  const memory = opened()
  for (let below = 0; below < 20; below += 1) memory.write('shop', { top: { path: 'src', below } })
  expect(writes()).toBe(0)
  memory.write('shop', { expanded: ['src'] })
  vi.advanceTimersByTime(1_000)
  expect(writes()).toBe(1)
  memory.write('shop', { top: { path: 'src', below: 40 } })
  vi.advanceTimersByTime(1_000)
  expect(opened().read('shop')).toEqual({ expanded: ['src'], top: { path: 'src', below: 40 } })
})

// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { LaneMap, type LaneFace } from '../src/linemap/lane-map.tsx'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const lane = (key: string, given: Partial<LaneFace> = {}): LaneFace => ({
  key,
  name: key,
  tone: 'plain',
  word: '在做',
  say: null,
  doing: null,
  told: null,
  from: 0,
  to: 4,
  isUndone: false,
  marks: [],
  ...given,
})
const draw = (lanes: readonly LaneFace[]) =>
  render(<LaneMap label="几路" main="shop" now={4} columns={8} lanes={lanes} />)
const columns = (scope: Element, kind: string) =>
  [...scope.querySelectorAll<HTMLElement>(kind)].map(
    each => Number(each.style.getPropertyValue('--omne-lane-at')) * 8,
  )
const main = () => document.querySelector('[data-main]')!
const rows = () => screen.getAllByRole('listitem')

it('each line is an item of a named list: its name, its word and what it says; the drawing is not read out', () => {
  draw([
    lane('运费', { say: '第 9 行撞上了', doing: '跑测试', told: '从 shop 分出去' }),
    lane('税'),
  ])
  const items = within(screen.getByRole('list', { name: '几路' })).getAllByRole('listitem')
  expect(items.map(item => item.textContent)).toEqual([
    '运费在做第 9 行撞上了跑测试从 shop 分出去',
    '税在做',
  ])
  for (const field of document.querySelectorAll('.omne-lane-field'))
    expect(field.getAttribute('aria-hidden')).toBe('true')
})

it('what goes down to a line passes the lines above it in the same column', () => {
  draw([lane('一'), lane('二', { from: 1, marks: [{ key: 'a', at: 3, kind: 'in' }] })])
  expect(columns(main(), '.omne-lane-leaving')).toEqual([0, 1, 3])
  expect(columns(rows()[0]!, '.omne-lane-passing')).toEqual([1, 3])
  expect(columns(rows()[1]!, '.omne-lane-passing')).toEqual([])
  expect(columns(rows()[1]!, '.omne-lane-link')).toEqual([1, 3])
})

it('what landed is a point on the line above; a clash is a mark on its own line only', () => {
  draw([
    lane('一', {
      to: 3,
      marks: [
        { key: 'a', at: 2, kind: 'clash' },
        { key: 'b', at: 3, kind: 'out' },
      ],
    }),
  ])
  expect(columns(main(), '[data-kind="landed"]')).toEqual([3])
  expect(columns(rows()[0]!, '.omne-lane-mark')).toEqual([2])
  expect(columns(main(), '.omne-lane-leaving')).toEqual([0, 3])
})

it('several things of one line in one column are drawn once, and nothing is said of it', () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  draw([
    lane('一', {
      marks: [
        { key: 'a', at: 0, kind: 'out' },
        { key: 'b', at: 0, kind: 'out' },
      ],
    }),
  ])
  expect(columns(rows()[0]!, '.omne-lane-link')).toEqual([0, 0])
  expect(said).not.toHaveBeenCalled()
})

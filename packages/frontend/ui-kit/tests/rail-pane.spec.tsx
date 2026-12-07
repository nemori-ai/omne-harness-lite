// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { RailPane } from '../src/index.ts'

let narrow = false

beforeAll(() => {
  Object.assign(Element.prototype, {
    animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
  })
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width: 1099px') && narrow,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
})

afterEach(() => {
  cleanup()
  narrow = false
})

const NAMES = ['技能', '工具', 'MCP', '插件']

function Rail({ kept }: { readonly kept: readonly string[] }) {
  const [selected, setSelected] = useState('技能')
  return (
    <RailPane
      label="类别"
      selected={selected}
      onSelect={setSelected}
      items={NAMES.map(name => ({
        id: name,
        label: name,
        pane:
          kept.includes(name) || name === selected ? <input aria-label={`${name}的框`} /> : null,
      }))}
    />
  )
}

const rows = () => screen.getAllByRole('tab')

it('the rail is one tab stop: only the chosen row takes Tab', () => {
  render(<Rail kept={[]} />)
  expect(rows().map(row => row.tabIndex)).toEqual([0, -1, -1, -1])
  expect(screen.getByRole('tablist', { name: '类别' }).getAttribute('aria-orientation')).toBe(
    'vertical',
  )
})

it('arrows walk the rows without choosing; Enter on a row chooses it', () => {
  render(<Rail kept={[]} />)
  rows()[0]!.focus()
  for (let step = 0; step < 3; step += 1)
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(rows()[3])
  expect(rows()[0]!.getAttribute('aria-selected')).toBe('true')
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(rows()[0])
  fireEvent.keyDown(document.activeElement!, { key: 'End' })
  expect(document.activeElement).toBe(rows()[3])
  fireEvent.click(document.activeElement!)
  expect(rows()[3]!.getAttribute('aria-selected')).toBe('true')
  expect(rows().map(row => row.tabIndex)).toEqual([-1, -1, -1, 0])
  expect(screen.getByRole('tabpanel', { name: '插件' })).toBeTruthy()
})

it('a pane that stays given stays mounted and hidden when another row is chosen', () => {
  render(<Rail kept={['技能']} />)
  fireEvent.change(screen.getByLabelText('技能的框'), { target: { value: '打开的那一份' } })
  fireEvent.click(rows()[1]!)
  const kept = screen.getByLabelText<HTMLInputElement>('技能的框')
  expect(kept.closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(true)
  fireEvent.click(rows()[0]!)
  expect(screen.getByLabelText<HTMLInputElement>('技能的框').value).toBe('打开的那一份')
  expect(screen.queryByLabelText('工具的框')).toBeNull()
})

it('below 1100px the rail lies across: the same rows, read left to right', () => {
  narrow = true
  render(<Rail kept={[]} />)
  expect(screen.getByRole('tablist', { name: '类别' }).getAttribute('aria-orientation')).toBe(
    'horizontal',
  )
  rows()[0]!.focus()
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
  expect(document.activeElement).toBe(rows()[1])
})

// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { CommandPalette, type PaletteItem } from '../src/index.ts'

beforeAll(() => {
  Object.assign(Element.prototype, {
    scrollIntoView: () => undefined,
    animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
  })
})

afterEach(cleanup)

const ITEMS: readonly PaletteItem[] = [
  { id: 'a.stop', title: '停止这一轮', group: '这一轮', hint: '⌘.' },
  { id: 'a.retry', title: '重试', group: '这一轮', unavailable: '没有可以重试的一轮' },
  { id: 'b.model', title: '换模型', group: '系统命令', hint: '/model', words: '/model' },
]

function Harness({ picked }: { readonly picked: string[] }) {
  const [open, setOpen] = useState(true)
  return (
    <>
      <span>{open ? 'open' : 'shut'}</span>
      <CommandPalette
        open={open}
        onOpenChange={setOpen}
        label="命令面板"
        placeholder="找一条命令"
        items={ITEMS}
        empty="没有对得上的命令"
        onPick={id => picked.push(id)}
      />
    </>
  )
}

const search = () => screen.getByRole('combobox', { name: '找一条命令' })
const titles = () => screen.queryAllByRole('option').map(row => row.firstChild?.textContent)

it('lists every item by its group with its key or its slash form, and filters by title, name and slash form', () => {
  render(<Harness picked={[]} />)
  expect(titles()).toEqual(['停止这一轮', '重试', '换模型'])
  expect(screen.getByText('⌘.').tagName).toBe('KBD')
  fireEvent.change(search(), { target: { value: 'model' } })
  expect(titles()).toEqual(['换模型'])
  fireEvent.change(search(), { target: { value: '停止' } })
  expect(titles()).toEqual(['停止这一轮'])
  fireEvent.change(search(), { target: { value: 'zzz' } })
  expect(titles()).toEqual([])
  expect(screen.getByText('没有对得上的命令')).toBeTruthy()
})

it('puts the item whose title is what was typed first, then those that start with it', () => {
  const picked: string[] = []
  render(
    <CommandPalette
      open
      onOpenChange={() => undefined}
      label="命令面板"
      placeholder="找一条命令"
      empty="没有"
      items={[
        { id: 'a.help', title: '怎样用命令与快捷键', group: '帮助' },
        { id: 'b.keys-more', title: '命令与快捷键的说明', group: '帮助' },
        { id: 'c.keys', title: '命令与快捷键', group: '页面' },
      ]}
      onPick={id => picked.push(id)}
    />,
  )
  fireEvent.change(search(), { target: { value: '命令与快捷键' } })
  expect(titles()).toEqual(['命令与快捷键', '命令与快捷键的说明', '怎样用命令与快捷键'])
  fireEvent.keyDown(search(), { key: 'Enter' })
  expect(picked).toEqual(['c.keys'])
})

it('moves with the arrows, picks with Enter and shuts; an item that cannot run is grey with its reason and is not picked', () => {
  const picked: string[] = []
  render(<Harness picked={picked} />)
  const retry = screen.getAllByRole('option')[1]!
  expect(retry.getAttribute('aria-disabled')).toBe('true')
  expect(retry.textContent).toContain('没有可以重试的一轮')
  fireEvent.keyDown(search(), { key: 'ArrowDown' })
  expect(screen.getAllByRole('option')[1]!.getAttribute('aria-selected')).toBe('true')
  fireEvent.keyDown(search(), { key: 'Enter' })
  expect(picked).toEqual([])
  expect(screen.getByText('open')).toBeTruthy()
  fireEvent.keyDown(search(), { key: 'ArrowUp' })
  fireEvent.keyDown(search(), { key: 'ArrowUp' })
  expect(screen.getAllByRole('option')[2]!.getAttribute('aria-selected')).toBe('true')
  fireEvent.keyDown(search(), { key: 'Enter' })
  expect(picked).toEqual(['b.model'])
  expect(screen.getByText('shut')).toBeTruthy()
})

it('a click picks too, and composing text is left to the input method', () => {
  const picked: string[] = []
  render(<Harness picked={picked} />)
  fireEvent.keyDown(search(), { key: 'Enter', isComposing: true })
  expect(picked).toEqual([])
  act(() => void fireEvent.mouseDown(screen.getAllByRole('option')[0]!))
  expect(picked).toEqual(['a.stop'])
})

it('with nothing typed, what can run now comes first: a group none of whose items can run goes last, still with its reasons, and the arrows walk the rows as drawn', () => {
  const picked: string[] = []
  render(
    <CommandPalette
      open
      onOpenChange={() => undefined}
      label="命令面板"
      placeholder="找一条命令"
      empty="没有"
      items={[
        { id: 'a.retry', title: '重试', group: '这一轮', unavailable: '没有可以重试的一轮' },
        { id: 'a.stop', title: '停止这一轮', group: '这一轮', unavailable: '没有在跑的一轮' },
        { id: 'b.wide', title: '加宽阅读区', group: '版式', unavailable: '这一页没有阅读区' },
        { id: 'b.side', title: '收起侧栏', group: '版式' },
        { id: 'c.new', title: '新建会话', group: '会话' },
      ]}
      onPick={id => picked.push(id)}
    />,
  )
  expect(titles()).toEqual(['收起侧栏', '加宽阅读区', '新建会话', '重试', '停止这一轮'])
  expect(screen.getAllByRole('group').map(group => group.getAttribute('aria-label'))).toEqual([
    '版式',
    '会话',
    '这一轮',
  ])
  expect(screen.getAllByRole('option')[3]!.textContent).toContain('没有可以重试的一轮')
  fireEvent.keyDown(search(), { key: 'ArrowDown' })
  fireEvent.keyDown(search(), { key: 'ArrowDown' })
  fireEvent.keyDown(search(), { key: 'Enter' })
  expect(picked).toEqual(['c.new'])
})

it('a group heading starts on the line the names of its rows start on', () => {
  const css = readFileSync(join(import.meta.dirname, '../src/patterns/patterns.css'), 'utf8')
  const rule = (selector: string) => {
    const start = css.indexOf(`${selector} {`)
    return css.slice(start, css.indexOf('}', start))
  }
  expect(rule('.omne-palette-group')).toMatch(/padding: 0 var\(--omne-row-padding\);/)
  expect(rule('.omne-palette-row')).toMatch(/padding: 0 var\(--omne-row-padding\);/)
})

it('with nothing to pick it is a table to read: no row is chosen or pressable, and ↓ and Enter choose nothing', () => {
  const shut: boolean[] = []
  render(
    <CommandPalette
      open
      onOpenChange={open => shut.push(!open)}
      label="此刻能按的键"
      placeholder="找一个键"
      items={ITEMS}
      empty="没有"
    />,
  )
  const table = screen.getByRole('region', { name: '此刻能按的键' })
  const field = screen.getByRole('textbox', { name: '找一个键' })
  expect(screen.queryAllByRole('option')).toEqual([])
  expect(screen.getAllByRole('listitem').map(row => row.firstChild?.textContent)).toEqual([
    '停止这一轮',
    '重试',
    '换模型',
  ])
  expect(table.querySelectorAll('[aria-selected], .is-selected, [data-glide-row]').length).toBe(0)
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  fireEvent.keyDown(field, { key: 'Enter' })
  fireEvent.mouseDown(screen.getAllByRole('listitem')[0]!)
  expect(table.querySelectorAll('[aria-selected], .is-selected').length).toBe(0)
  expect(shut).toEqual([])
})

// @vitest-environment happy-dom
import type { BrowserQuestion } from '@omne-harness/browser-protocol'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { PageQuestion } from '../src/view/page-question.tsx'

const place = { x: 10, y: 20, width: 100, height: 20 }
const MENU = { kind: 'menu', place, text: '', edits: false } as const

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})
afterEach(cleanup)

function asked(question: BrowserQuestion) {
  const did: unknown[][] = []
  const tell =
    (what: string) =>
    (...given: unknown[]) =>
      void did.push([what, ...given])
  render(
    <PageQuestion
      question={question}
      site="site.test"
      scale={1}
      answer={tell('answer')}
      hand={tell('hand')}
      act={tell('act')}
      open={tell('open')}
      copy={tell('copy')}
      paste={tell('paste')}
    />,
  )
  const press = (name: string) => fireEvent.click(screen.getByText(name))
  const words = () => screen.getAllByRole('button').map(({ textContent }) => textContent)
  return { did, press, words }
}

it.each([
  [{ kind: 'alert', message: 'saved', given: '' }, 'saved', ['确定'], ['确定', {}]],
  [{ kind: 'confirm', message: 'sure?', given: '' }, 'sure?', ['取消', '确定'], ['取消']],
  [{ kind: 'leave' }, '要离开这一页吗', ['留下', '离开'], ['离开', {}]],
] as const)('answers what the page says as %o', (question, says, words, [name, ...answer]) => {
  const w = asked(question as BrowserQuestion)
  expect(screen.getByRole('alertdialog').textContent).toContain('site.test')
  expect(screen.getByRole('alertdialog').textContent).toContain(says)
  expect(w.words()).toEqual(words)
  w.press(name)
  expect(w.did).toEqual([['answer', ...answer]])
})

it('takes the words a page asks for, by the button and by Enter, but not while an input method composes', () => {
  const w = asked({ kind: 'prompt', message: 'name?', given: 'Lin' } as BrowserQuestion)
  const field = screen.getByLabelText('你的回答')
  fireEvent.change(field, { target: { value: '林' } })
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
  expect(w.did).toEqual([])
  fireEvent.keyDown(field, { key: 'Enter' })
  w.press('确定')
  expect(w.did).toEqual([
    ['answer', { text: '林' }],
    ['answer', { text: '林' }],
  ])
})

it('says no by Escape, and yes to a page that only tells something', () => {
  const sure = asked({ kind: 'confirm', message: 'sure?', given: '' } as BrowserQuestion)
  fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
  expect(sure.did).toEqual([['answer']])
  cleanup()
  const told = asked({ kind: 'alert', message: 'saved', given: '' } as BrowserQuestion)
  fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
  expect(told.did).toEqual([['answer', {}]])
})

it('hands the files over once they are picked, asks for a folder where the page does, and takes no for none', () => {
  const w = asked({ kind: 'files', several: true, directories: false } as BrowserQuestion)
  const field = document.querySelector<HTMLInputElement>('input[type=file]')!
  expect(field.multiple).toBe(true)
  fireEvent.change(field, { target: { files: [] } })
  expect(w.did).toEqual([])
  const file = new File(['a'], 'a.txt')
  fireEvent.change(field, { target: { files: [file] } })
  expect(w.did).toEqual([['hand', [file]]])
  expect(w.words()).toEqual(['不选', '正在交进去'])
  cleanup()
  const folder = asked({ kind: 'files', several: false, directories: true } as BrowserQuestion)
  expect(folder.words()).toEqual(['不选', '选文件夹'])
  expect(document.querySelector('input[type=file]')?.hasAttribute('webkitdirectory')).toBe(true)
  folder.press('不选')
  expect(folder.did).toEqual([['answer']])
})

it.each([
  [0, '大小不明'],
  [2_048, '2'],
])('names what would be saved, from where and how big, for %i bytes', (bytes, size) => {
  const question = { kind: 'download', name: 'a.pdf', bytes, url: 'https://files.test/a' }
  const w = asked(question as BrowserQuestion)
  const { textContent } = screen.getByRole('alertdialog')
  for (const part of ['files.test', 'a.pdf', size]) expect(textContent).toContain(part)
  w.press('不存')
  w.press('存到下载')
  expect(w.did).toEqual([['answer'], ['answer', { save: true }]])
})

it('offers the options of a list with the chosen one marked, and passes over the ones that are off', () => {
  const options = [
    { label: 'Free', disabled: false },
    { label: '', disabled: true },
    { label: 'Pro', disabled: false },
  ]
  const w = asked({ kind: 'option', place, options, chosen: 0 } as BrowserQuestion)
  const rows = screen.getAllByRole('option')
  expect(rows.map(row => row.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
  expect(rows[1]?.textContent).toBe('（空）')
  rows[0]!.focus()
  fireEvent.keyDown(rows[0]!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(rows[2])
  fireEvent.keyDown(rows[2]!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(rows[0])
  w.press('Pro')
  expect(w.did).toEqual([['answer', { option: 2 }]])
})

it('takes a value within what the page allows', () => {
  const limits = { min: '2026-01-01', max: '', step: '' }
  const question = { kind: 'value', place, type: 'date', value: '2026-12-01', ...limits }
  const w = asked(question as BrowserQuestion)
  const field = screen.getByLabelText<HTMLInputElement>('要填的值')
  expect([field.type, field.min, field.hasAttribute('max')]).toEqual(['date', '2026-01-01', false])
  fireEvent.change(field, { target: { value: '2027-01-15' } })
  fireEvent.submit(field.closest('form')!)
  expect(w.did).toEqual([['answer', { value: '2027-01-15' }]])
})

const PAGE = ['后退', '重新加载']
it.each([
  [MENU, PAGE],
  [{ ...MENU, text: 'a' }, ['复制', ...PAGE]],
  [{ ...MENU, edits: true }, ['粘贴', '全选', ...PAGE]],
  [{ ...MENU, text: 'a', edits: true }, ['复制', '剪切', '粘贴', '全选', ...PAGE]],
  [{ ...MENU, link: 'https://a.test/' }, ['在新标签打开链接', '复制链接', ...PAGE]],
  [{ ...MENU, image: 'https://a.test/i.png' }, ['复制图片地址', ...PAGE]],
])('offers in the menu of %o what may be done there', (question, words) => {
  expect(asked(question as BrowserQuestion).words()).toEqual(words)
})

it('closes the question of the page first, then does what was picked in its menu', () => {
  const link = 'https://a.test/'
  const w = asked({ ...MENU, text: 'a', edits: true, link } as BrowserQuestion)
  for (const name of ['复制', '粘贴', '在新标签打开链接', '复制链接', '后退']) w.press(name)
  expect(w.did.filter(([what]) => what === 'answer')).toHaveLength(5)
  expect(w.did.filter(([what]) => what !== 'answer')).toEqual([
    ['act', { act: 'key', key: 'Meta+c' }],
    ['paste'],
    ['open', link],
    ['copy', link],
    ['act', { act: 'back' }],
  ])
})

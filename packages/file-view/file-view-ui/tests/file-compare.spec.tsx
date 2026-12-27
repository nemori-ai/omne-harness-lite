// @vitest-environment happy-dom
import type { FileSource } from '@omne-harness/file-view-contract'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Text } from '@codemirror/state'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FileDesk } from '../src/model/file-desk.ts'
import { offerOnly } from '../src/model/view-offer.ts'
import type { FileView } from '../src/view-point.ts'
import { CompareText } from '../src/view/compare-text.tsx'
import { FileCompare, type FileCompareProps } from '../src/view/file-compare.tsx'
import { memorySource } from './fixtures/memory-source.ts'

beforeEach(() => {
  Object.assign(Element.prototype, {
    animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
  })
})
afterEach(cleanup)

const encode = (text: string) => new TextEncoder().encode(text)
const text = (content: string, name = 'cart.ts') =>
  memorySource(name, 'text/plain', encode(content))
const picture = (...bytes: number[]) =>
  memorySource('logo.png', 'image/png', new Uint8Array([0, ...bytes]))
const PICTURE: FileView = {
  id: 'image',
  title: '图片',
  render: ({ subject }) => <p className="drawn">{`画出 ${String(subject.bytes?.join())}`}</p>,
}
const WITH_PICTURE = offerOnly([{ keys: ['.png'], view: PICTURE }])

const compare = async (
  before: FileSource | null,
  after: FileSource | null,
  given: Partial<FileCompareProps> = {},
) => {
  render(<FileCompare name="cart.ts" before={before} after={after} {...given} />)
  await act(() => new Promise(done => setTimeout(done, 20)))
}
const lines = (selector: string) =>
  [...document.querySelectorAll(selector)].map(line => line.textContent)

it('a text is one text: what was taken out, what was put in, and what did not change', async () => {
  await compare(text('one\ntwo\nthree\n'), text('one\n2\nthree\n'))
  await waitFor(() => expect(document.querySelector('.cm-content')).not.toBeNull())
  expect(lines('.cm-deletedLine')).toEqual(['two'])
  expect(lines('.cm-changedLine')).toEqual(['加：2'])
  expect(lines('.cm-line:not(.cm-changedLine)')).toEqual(['one', 'three'])
  expect(document.querySelector('.cm-content')?.getAttribute('aria-label')).toBe(
    'cart.ts，加的与删的',
  )
})

it('while the editor is on its way the text stands there, and nothing says that it failed', () => {
  const two = { before: 'one', after: 'two', name: 'cart.ts', language: '', isBeside: false }
  render(<CompareText {...two} />)
  expect(document.body.textContent).toBe('two')
})

it('a side that has no such file says so, and all of the other is new or gone', async () => {
  await compare(null, text('one\ntwo\n'))
  expect(screen.getByText('之前没有这个文件，整份都是新加的。')).toBeTruthy()
  await waitFor(() => expect(lines('.cm-changedLine')).toEqual(['加：one', '加：two']))
  cleanup()
  await compare(text('one\n'), null)
  expect(screen.getByText('这个文件整份删掉了。')).toBeTruthy()
  await waitFor(() => expect(lines('.cm-deletedLine')).toEqual(['one']))
})

it('a change that cannot be seen is told', async () => {
  await compare(text('one'), text('one\n'))
  expect(screen.getByText('只有末尾的换行不一样。')).toBeTruthy()
  cleanup()
  await compare(text('one'), text('one'))
  expect(screen.getByText('两边一样。')).toBeTruthy()
  cleanup()
  await compare(text('one\ntwo\n'), text('one\r\ntwo\r\n'))
  expect(screen.getByText('只有换行符不一样。')).toBeTruthy()
  cleanup()
  await compare(text('one\ntwo'), text('one\r\ntwo\r\n'))
  expect(screen.getByText('只有换行符和末尾的换行不一样。')).toBeTruthy()
})

it.each([
  ['added', null, '', '之前没有这个文件，整份都是新加的。'],
  ['removed', '', null, '这个文件整份删掉了。'],
] as const)(
  'an empty file that was %s is said to be empty, not to be the same',
  async (_, one, other, said) => {
    await compare(one === null ? null : text(one), other === null ? null : text(other))
    expect(screen.getByText(said)).toBeTruthy()
    expect(screen.getByText('它是空文件。')).toBeTruthy()
    expect(screen.queryByText('两边一样。')).toBeNull()
  },
)

it('a large new file: what it takes to draw it does not grow with its lines', async () => {
  const looked = vi.spyOn(Text.prototype, 'lineAt')
  const taken = async (count: number) => {
    looked.mockClear()
    await compare(null, text('one\n'.repeat(count)))
    await waitFor(() => expect(document.querySelector('.cm-changedLine')).not.toBeNull(), {
      timeout: 10_000,
    })
    cleanup()
    return looked.mock.calls.length
  }
  await taken(500)
  const [few, many] = [await taken(500), await taken(8_000)]
  looked.mockRestore()
  expect(many).toBeLessThan(few * 2)
})

it('what is no text is drawn once for each version, and a side without it says so', async () => {
  const given = { name: 'logo.png', offer: WITH_PICTURE }
  await compare(picture(1), picture(2), given)
  expect(lines('.omne-compare-side')).toEqual(['之前画出 0,1', '之后画出 0,2'])
  cleanup()
  await compare(null, picture(2), given)
  expect(lines('.omne-compare-side')).toEqual(['之前之前没有', '之后画出 0,2'])
  cleanup()
  await compare(picture(1), null, given)
  expect(lines('.omne-compare-side')).toEqual(['之前画出 0,1', '之后已删除'])
})

it('nothing can draw it: that it was changed is all there is to say', async () => {
  await compare(picture(1), picture(2), { name: 'a.bin', offer: offerOnly([]) })
  expect(screen.getByText('这种文件看不出改了哪里，只知道它换过了。')).toBeTruthy()
})

it('a view that compares by itself is given both versions', async () => {
  const both: FileView = {
    ...PICTURE,
    compares: true,
    render: ({ subject: { before, bytes } }) => (
      <p className="drawn">{`${String(before?.bytes?.join())} → ${String(bytes?.join())}`}</p>
    ),
  }
  const offer = offerOnly([{ keys: ['.png'], view: both }])
  await compare(picture(1), picture(2), { name: 'logo.png', offer })
  expect(lines('.drawn')).toEqual(['0,1 → 0,2'])
})

it('what the person picks to compare in is kept apart from what they open such a file in', async () => {
  let kept: string | null = null
  const comparePicks = { read: () => kept, write: (value: string) => void (kept = value) }
  const desk = new FileDesk({ comparePicks })
  const drawn: FileView = { ...PICTURE, id: 'laid-out', title: '排好的' }
  const offer = offerOnly([{ keys: ['.md'], view: drawn }])
  const given = { name: 'a.md', offer, desk }
  await compare(text('one', 'a.md'), text('two', 'a.md'), given)
  fireEvent.keyDown(screen.getByRole('button', { name: '换一种样子比较' }), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('menuitemradio', { name: '排好的' }))
  expect(lines('.drawn')).toHaveLength(2)
  expect(kept).toContain('laid-out')
  expect(desk.picks.of({ name: 'a.md' })).toBeNull()
  cleanup()
  await compare(text('one', 'a.md'), text('two', 'a.md'), given)
  expect(lines('.drawn')).toHaveLength(2)
})

it('a version that cannot be read says why, and is read when asked again', async () => {
  const before = text('one')
  before.hold({ kind: 'unreadable', reason: '连不上服务' })
  await compare(before, text('two'))
  expect(screen.getByText('现在读不到前后两版：连不上服务。')).toBeTruthy()
  before.hold({ kind: 'read', bytes: encode('one') })
  fireEvent.click(screen.getByRole('button', { name: '再读一次' }))
  await waitFor(() => expect(lines('.cm-deletedLine')).toEqual(['one']))
})

it('one too large to compare is not read', async () => {
  const [before, after] = [text('one'), text('two and more')]
  await compare(before, after, { maxBytes: 5 })
  expect(screen.getByText(/超过能比较的上限/u)).toBeTruthy()
  expect([...before.reads, ...after.reads]).toEqual([])
})

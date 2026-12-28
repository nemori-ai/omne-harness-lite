// @vitest-environment happy-dom
import { CodeSurface, ProcessIcon, ProcessLine } from '@omne-harness/ui-kit'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  bringToMiddle,
  markWords,
  soughtPassage,
  unfold,
  unfolded,
} from '../src/view/sought-passage.ts'

const marks = new Map<string, readonly Range[]>()
beforeEach(() => {
  vi.stubGlobal('CSS', { escape: CSS.escape, highlights: marks })
  vi.stubGlobal(
    'Highlight',
    class {
      constructor(...ranges: Range[]) {
        return ranges
      }
    },
  )
})
afterEach(() => {
  cleanup()
  marks.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const drawn = (body: React.ReactNode) => render(<div>{body}</div>).container.firstElementChild!

it('finds the line of a long output with the most of the words, whatever case they are in', () => {
  const row = drawn(<pre>{'one port\nthe Port is 8787\nport 8787 again'}</pre>)
  const sought = soughtPassage(row, ['PORT', '8787', ''])!
  expect(sought.line!.toString()).toBe('the Port is 8787')
  expect(sought.words.map(String)).toEqual(['port', 'Port', 'port', '8787', '8787'])
})

it('takes a word that runs across the pieces a passage is drawn in', () => {
  const row = drawn(
    <p>
      the <b>thres</b>hold
    </p>,
  )
  expect(soughtPassage(row, ['threshold'])!.words.map(String)).toEqual(['threshold'])
  expect(soughtPassage(row, ['absent'])).toBeNull()
  expect(soughtPassage(row, [])).toBeNull()
})

it('opens the fold the passage is in as its own trigger does, and no other', () => {
  const row = drawn(
    <>
      <ProcessLine icon={ProcessIcon} name="first">
        <CodeSurface name="out" text="nothing here" />
      </ProcessLine>
      <ProcessLine icon={ProcessIcon} name="second">
        <CodeSurface name="out" text="the port is 8787" />
      </ProcessLine>
    </>,
  )
  const open = () =>
    [...row.querySelectorAll('[aria-expanded]')].map(each => each.getAttribute('aria-expanded'))
  const sought = soughtPassage(row, ['8787'])!
  let opened = false
  act(() => void (opened = unfold(sought, row)))
  expect([opened, open()]).toEqual([true, ['false', 'true']])
  act(() => void (opened = unfold(sought, row)))
  expect([opened, open()]).toEqual([false, ['false', 'true']])
})

const boxed = (top: number, bottom: number) => new DOMRect(0, top, 10, bottom - top)

it('leaves a fold closed that already shows the line, and opens one that cuts it off', () => {
  const row = drawn(
    <>
      <button aria-expanded="false" aria-controls="cut" />
      <pre id="cut">the port is 8787</pre>
    </>,
  )
  const pressed = vi.fn()
  row.querySelector('button')!.addEventListener('click', pressed)
  vi.spyOn(row.querySelector('pre')!, 'getBoundingClientRect').mockReturnValue(boxed(0, 100))
  const sought = soughtPassage(row, ['8787'])!
  const line = vi.spyOn(sought.line!, 'getBoundingClientRect')
  line.mockReturnValue(boxed(80, 100))
  expect(unfold(sought, row)).toBe(false)
  line.mockReturnValue(boxed(90, 110))
  expect(unfold(sought, row)).toBe(true)
  expect(pressed).toHaveBeenCalledTimes(1)
})

it('brings the line, not only the output it is in, to the middle of the page', () => {
  const row = drawn(<pre>{'a\nthe port is 8787'}</pre>)
  const sought = soughtPassage(row, ['8787'])!
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(boxed(0, 100))
  vi.spyOn(sought.line!, 'getBoundingClientRect').mockReturnValue(boxed(240, 260))
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
  bringToMiddle(sought, row)
  expect(row.scrollTop).toBe(200)
})

it('waits for what is opening to stand still, however it ends', async () => {
  class Moving {
    constructor(readonly end: () => Promise<unknown>) {}
    get finished() {
      return this.end()
    }
  }
  vi.stubGlobal('CSSTransition', Moving)
  const row = drawn(null)
  const never = { finished: new Promise(() => {}) }
  const ended = [
    new Moving(() => Promise.resolve()),
    new Moving(() => Promise.reject(new Error('cut'))),
  ]
  row.getAnimations = () => [never, ...ended] as unknown as Animation[]
  await expect(unfolded(row)).resolves.toBeUndefined()
})

it('marks the words, and takes the marks away when there are none', () => {
  const { words } = soughtPassage(drawn(<p>port 8787</p>), ['8787'])!
  markWords(words)
  expect(marks.get('omne-sought')!.map(String)).toEqual(['8787'])
  markWords([])
  expect(marks.size).toBe(0)
})

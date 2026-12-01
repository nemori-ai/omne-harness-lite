// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useOlderAbove } from '../src/view/scroll.ts'

let height = 1000
const SCREEN = 400

beforeEach(() => {
  height = 1000
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => height)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => SCREEN)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function Rows({ first, load }: { readonly first: string; readonly load: (() => void) | null }) {
  const scroller = useRef<HTMLDivElement | null>(null)
  const check = useOlderAbove(scroller, first, load)
  return <div data-testid="transcript" ref={scroller} onScroll={check} />
}

it('asks for what lies further back while the reader is within a screen of the top, and only then', () => {
  const load = vi.fn()
  const view = render(<Rows first="b" load={load} />)
  expect(load).toHaveBeenCalled()
  const element = view.getByTestId('transcript')
  load.mockClear()
  element.scrollTop = SCREEN + 200
  fireEvent.scroll(element)
  expect(load).not.toHaveBeenCalled()
  element.scrollTop = SCREEN - 100
  fireEvent.scroll(element)
  expect(load).toHaveBeenCalledTimes(1)
})

it('asks nothing when there is nothing further back to read', () => {
  const element = render(<Rows first="b" load={null} />).getByTestId('transcript')
  element.scrollTop = 0
  expect(() => fireEvent.scroll(element)).not.toThrow()
})

it('keeps the reader on the same rows when rows arrive above them', () => {
  const view = render(<Rows first="b" load={null} />)
  const element = view.getByTestId('transcript')
  element.scrollTop = 300
  fireEvent.scroll(element)
  height = 1600
  view.rerender(<Rows first="a" load={null} />)
  expect(element.scrollTop).toBe(900)
})

it('leaves the place alone when the browser already kept it, or when nothing arrived above', () => {
  const view = render(<Rows first="b" load={null} />)
  const element = view.getByTestId('transcript')
  element.scrollTop = 300
  fireEvent.scroll(element)
  height = 1600
  element.scrollTop = 900
  view.rerender(<Rows first="a" load={null} />)
  expect(element.scrollTop).toBe(900)
  height = 2000
  view.rerender(<Rows first="a" load={null} />)
  expect(element.scrollTop).toBe(900)
})

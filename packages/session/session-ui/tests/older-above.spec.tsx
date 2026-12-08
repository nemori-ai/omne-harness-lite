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
  const onScroll = useOlderAbove(scroller, first, load)
  return <div data-testid="transcript" ref={scroller} onScroll={onScroll} />
}

it('asks for what lies further back only when the reader scrolls up, never on a render alone', () => {
  const load = vi.fn()
  const view = render(<Rows first="b" load={load} />)
  const element = view.getByTestId('transcript')
  element.scrollTop = 600
  fireEvent.scroll(element)
  expect(load).not.toHaveBeenCalled()
  view.rerender(<Rows first="b" load={load} />)
  expect(load).not.toHaveBeenCalled()
  element.scrollTop = 300
  fireEvent.scroll(element)
  expect(load).toHaveBeenCalledTimes(1)
  view.rerender(<Rows first="b" load={load} />)
  expect(load).toHaveBeenCalledTimes(1)
})

it('asks when the reader wheels up at the top, and not when wheeling down or away from the top', () => {
  const load = vi.fn()
  const view = render(<Rows first="b" load={load} />)
  const element = view.getByTestId('transcript')
  element.scrollTop = 0
  fireEvent.wheel(element, { deltaY: 120 })
  expect(load).not.toHaveBeenCalled()
  fireEvent.wheel(element, { deltaY: -120 })
  expect(load).toHaveBeenCalledTimes(1)
  element.scrollTop = 700
  fireEvent.wheel(element, { deltaY: -120 })
  expect(load).toHaveBeenCalledTimes(1)
})

it('asks nothing when there is nothing further back to read', () => {
  const element = render(<Rows first="b" load={null} />).getByTestId('transcript')
  element.scrollTop = 0
  expect(() => fireEvent.scroll(element)).not.toThrow()
  expect(() => fireEvent.wheel(element, { deltaY: -120 })).not.toThrow()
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

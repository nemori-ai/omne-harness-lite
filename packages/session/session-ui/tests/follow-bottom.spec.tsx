// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useFollowBottom } from '../src/view/scroll.ts'

type Observed = {
  callback: () => void
  target: Element | null
  targets: Element[]
  disconnected: boolean
}

let observed: Observed[] = []

beforeEach(() => {
  observed = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly #entry: Observed
      constructor(callback: () => void) {
        this.#entry = { callback, target: null, targets: [], disconnected: false }
        observed.push(this.#entry)
      }
      observe(target: Element): void {
        this.#entry.target ??= target
        this.#entry.targets.push(target)
      }
      disconnect(): void {
        this.#entry.disconnected = true
      }
    },
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function Transcript({ rows = 0 }: { readonly rows?: number }) {
  const { scroller, onScroll } = useFollowBottom(null, rows)
  return <div data-testid="transcript" ref={scroller} onScroll={onScroll} />
}

function WithEnd({ rows = 0 }: { readonly rows?: number }) {
  const { scroller, onScroll } = useFollowBottom(null, rows)
  return (
    <div data-testid="transcript" ref={scroller} onScroll={onScroll}>
      <div data-testid="row" />
      <div data-testid="end" />
    </div>
  )
}

function Growing({ extra }: { readonly extra: boolean }) {
  const { scroller, onScroll } = useFollowBottom(null)
  return (
    <div data-testid="transcript" ref={scroller} onScroll={onScroll}>
      <div data-testid="row" />
      {extra ? <div data-testid="later" /> : null}
    </div>
  )
}

function sized(element: HTMLElement, scrollHeight: number, clientHeight: number): void {
  Object.defineProperty(element, 'scrollHeight', { configurable: true, value: scrollHeight })
  Object.defineProperty(element, 'clientHeight', { configurable: true, value: clientHeight })
}

function followedAt(element: HTMLElement, scrollHeight: number, clientHeight: number): void {
  sized(element, scrollHeight, clientHeight)
  observed[0]!.callback()
  element.scrollTop = scrollHeight - clientHeight
}

it('keeps the end of the transcript in view when its own box gets smaller', () => {
  const element = render(<Transcript />).getByTestId('transcript')
  expect(observed).toHaveLength(1)
  expect(observed[0]!.target).toBe(element)
  sized(element, 900, 300)
  element.scrollTop = 600

  sized(element, 900, 120)
  observed[0]!.callback()

  expect(element.scrollTop).toBe(900)
})

it('watches everything in the transcript, so the end stays in view when it grows', () => {
  const view = render(<WithEnd />)
  const element = view.getByTestId('transcript')
  expect(observed).toHaveLength(1)
  expect(observed[0]!.targets).toEqual([element, view.getByTestId('row'), view.getByTestId('end')])
  followedAt(element, 900, 300)

  sized(element, 1300, 300)
  observed[0]!.callback()

  expect(element.scrollTop).toBe(1300)
})

it('leaves a reader who scrolled up where he was when what stands at the end grows', () => {
  const element = render(<WithEnd />).getByTestId('transcript')
  followedAt(element, 900, 300)
  element.scrollTop = 200
  fireEvent.scroll(element)

  sized(element, 1300, 300)
  observed[0]!.callback()

  expect(element.scrollTop).toBe(200)
})

it('leaves the transcript where the reader scrolled it when its box changes size', () => {
  const element = render(<Transcript />).getByTestId('transcript')
  sized(element, 900, 300)
  element.scrollTop = 100
  fireEvent.scroll(element)

  sized(element, 900, 120)
  observed[0]!.callback()

  expect(element.scrollTop).toBe(100)
})

it('keeps following when a scroll event arrives after the content grew unseen', () => {
  const view = render(<Transcript rows={1} />)
  const element = view.getByTestId('transcript')
  followedAt(element, 900, 300)

  sized(element, 1100, 300)
  fireEvent.scroll(element)
  view.rerender(<Transcript rows={2} />)

  expect(element.scrollTop).toBe(1100)
})

it('keeps following when a scroll event arrives after its box got smaller, before the observer', () => {
  const element = render(<Transcript />).getByTestId('transcript')
  followedAt(element, 900, 300)

  sized(element, 900, 120)
  fireEvent.scroll(element)
  observed[0]!.callback()

  expect(element.scrollTop).toBe(900)
})

it('stops following when the reader scrolls away while the content grows', () => {
  const view = render(<Transcript rows={1} />)
  const element = view.getByTestId('transcript')
  followedAt(element, 900, 300)

  sized(element, 1100, 300)
  element.scrollTop = 400
  fireEvent.scroll(element)
  view.rerender(<Transcript rows={2} />)

  expect(element.scrollTop).toBe(400)
})

it('keeps following after the content got shorter and the position was pulled back', () => {
  const element = render(<Transcript />).getByTestId('transcript')
  followedAt(element, 900, 300)

  sized(element, 700, 300)
  element.scrollTop = 400
  fireEvent.scroll(element)
  sized(element, 800, 300)
  observed[0]!.callback()

  expect(element.scrollTop).toBe(800)
})

it('goes back to the end when a hidden page is shown again', () => {
  const element = render(<Transcript />).getByTestId('transcript')
  followedAt(element, 900, 300)

  sized(element, 0, 0)
  observed[0]!.callback()
  sized(element, 900, 300)
  element.scrollTop = 0
  observed[0]!.callback()

  expect(element.scrollTop).toBe(900)
})

it('leaves a reader who scrolled away where he was when a hidden page is shown again', () => {
  const element = render(<Transcript />).getByTestId('transcript')
  followedAt(element, 900, 300)
  element.scrollTop = 100
  fireEvent.scroll(element)

  sized(element, 0, 0)
  observed[0]!.callback()
  sized(element, 900, 300)
  fireEvent.scroll(element)
  observed[0]!.callback()

  expect(element.scrollTop).toBe(100)
})

it('stops watching the box when the transcript is taken down', () => {
  const view = render(<Transcript />)
  expect(observed[0]!.disconnected).toBe(false)
  view.unmount()
  expect(observed[0]!.disconnected).toBe(true)
})

it('follows a row that grows by itself after it was drawn, nothing named having changed', () => {
  const view = render(<WithEnd />)
  const element = view.getByTestId('transcript')
  followedAt(element, 900, 300)

  sized(element, 1150, 300)
  observed[0]!.callback()

  expect(element.scrollTop).toBe(1150)
})

it('watches rows that come later too', async () => {
  const view = render(<Growing extra={false} />)
  view.rerender(<Growing extra />)
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(observed[0]!.targets).toContain(view.getByTestId('later'))
})

function Unfolding({ sent }: { readonly sent: string | null }) {
  const { scroller, onScroll, onClickCapture } = useFollowBottom(sent)
  return (
    <div
      data-testid="transcript"
      ref={scroller}
      onScroll={onScroll}
      onClickCapture={onClickCapture}
    >
      <button type="button" aria-expanded="false">
        展开
      </button>
      <button type="button" aria-expanded="false" aria-haspopup="menu">
        菜单
      </button>
    </div>
  )
}

it('leaves the transcript where it is when the reader unfolds a row, and follows again once he sends', () => {
  const view = render(<Unfolding sent={null} />)
  const element = view.getByTestId('transcript')
  followedAt(element, 900, 300)
  element.scrollTop = 600

  fireEvent.click(view.getByText('展开'))
  sized(element, 1400, 300)
  observed[0]!.callback()
  expect(element.scrollTop).toBe(600)

  view.rerender(<Unfolding sent="accept_1" />)
  expect(element.scrollTop).toBe(1400)
})

it('keeps following when the reader opens a menu in the transcript', () => {
  const view = render(<Unfolding sent={null} />)
  const element = view.getByTestId('transcript')
  followedAt(element, 900, 300)

  fireEvent.click(view.getByText('菜单'))
  sized(element, 1400, 300)
  observed[0]!.callback()
  expect(element.scrollTop).toBe(1400)
})

function WithWayBack() {
  const { scroller, onScroll, away, toEnd } = useFollowBottom(null)
  return (
    <div data-testid="transcript" ref={scroller} onScroll={onScroll}>
      <div data-testid="row" />
      <button data-testid="end" data-shown={away} onClick={() => toEnd(true)} />
    </div>
  )
}

it('shows the way back from exactly where the end stops being followed, and heads there on asking without losing the end to what grows meanwhile', () => {
  const { getByTestId } = render(<WithWayBack />)
  const transcript = getByTestId('transcript')
  const shown = () => getByTestId('end').getAttribute('data-shown')
  const went: unknown[] = []
  transcript.scrollTo = ((to: ScrollToOptions) => void went.push(to)) as typeof transcript.scrollTo
  sized(transcript, 1000, 400)
  transcript.scrollTop = 600
  fireEvent.scroll(transcript)
  expect(shown()).toBe('false')
  transcript.scrollTop = 568
  fireEvent.scroll(transcript)
  expect(shown()).toBe('false')
  transcript.scrollTop = 567
  fireEvent.scroll(transcript)
  expect(shown()).toBe('true')
  sized(transcript, 1100, 400)
  observed[0]?.callback()
  expect(transcript.scrollTop).toBe(567)
  sized(transcript, 1000, 400)
  transcript.scrollTop = 200
  fireEvent.scroll(transcript)
  expect(shown()).toBe('true')

  fireEvent.click(getByTestId('end'))
  expect(transcript.scrollTop).toBe(1000 - 400 - 160)
  expect(went).toEqual([{ top: 1000, behavior: 'smooth' }])
  transcript.scrollTop = 400
  fireEvent.scroll(transcript)
  sized(transcript, 1300, 400)
  observed[0]?.callback()
  expect(transcript.scrollTop).toBe(400)
  transcript.scrollTop = 900
  fireEvent.scroll(transcript)
  expect(shown()).toBe('false')
  sized(transcript, 1500, 400)
  observed[0]?.callback()
  expect(transcript.scrollTop).toBe(1500)
})

it('gives the transcript back to the reader who takes the wheel on the way to the end', () => {
  const { getByTestId } = render(<WithWayBack />)
  const transcript = getByTestId('transcript')
  transcript.scrollTo = (() => undefined) as typeof transcript.scrollTo
  sized(transcript, 1000, 400)
  transcript.scrollTop = 100
  fireEvent.scroll(transcript)
  fireEvent.click(getByTestId('end'))
  transcript.scrollTop = 300
  fireEvent.scroll(transcript)
  fireEvent.wheel(transcript)
  sized(transcript, 1400, 400)
  observed[0]?.callback()
  expect(transcript.scrollTop).toBe(300)
})

it('follows again from where a way to the end stopped short, once the scrolling has ended', () => {
  const { getByTestId } = render(<WithWayBack />)
  const transcript = getByTestId('transcript')
  transcript.scrollTo = (() => undefined) as typeof transcript.scrollTo
  sized(transcript, 1000, 400)
  transcript.scrollTop = 100
  fireEvent.scroll(transcript)
  fireEvent.click(getByTestId('end'))
  transcript.scrollTop = 590
  fireEvent.scroll(transcript)
  transcript.dispatchEvent(new Event('scrollend'))
  sized(transcript, 1400, 400)
  observed[0]?.callback()
  expect(transcript.scrollTop).toBe(1400)
})

function Placed() {
  const { scroller, onScroll, leaveEnd } = useFollowBottom(null)
  return (
    <div data-testid="transcript" ref={scroller} onScroll={onScroll}>
      <button data-testid="jump" onClick={leaveEnd} />
    </div>
  )
}

it('stays where a jump put the reader though that is next to the end, until they move themselves', () => {
  const { getByTestId } = render(<Placed />)
  const transcript = getByTestId('transcript')
  const grown = (scrollHeight: number) => {
    sized(transcript, scrollHeight, 400)
    observed[0]!.callback()
    return transcript.scrollTop
  }
  grown(1000)
  fireEvent.click(getByTestId('jump'))
  transcript.scrollTop = 590
  fireEvent.scroll(transcript)
  expect(grown(1400)).toBe(590)
  for (const own of [
    fireEvent.wheel,
    fireEvent.touchStart,
    fireEvent.pointerDown,
    fireEvent.keyDown,
  ]) {
    fireEvent.click(getByTestId('jump'))
    own(transcript)
    transcript.scrollTop = 1000
    fireEvent.scroll(transcript)
    expect(grown(1500)).toBe(1500)
    grown(1400)
  }
})

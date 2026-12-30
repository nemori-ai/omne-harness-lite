// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlaceBlock } from '../src/patterns/place-block.tsx'
import { placesOf, useSteadyPlaces, type Placing } from '../src/patterns/places.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('a block of one place', () => {
  const shown = (more: Partial<Parameters<typeof PlaceBlock>[0]> = {}) =>
    render(
      <PlaceBlock
        name="回信"
        line="先回哪封"
        fresh={2}
        waiting={1}
        open={false}
        onOpenChange={() => undefined}
        {...more}
      >
        <button type="button">里面的</button>
      </PlaceBlock>,
    )

  it('closed, it names the place, says what is inside and how much, and keeps what it holds out of reach', () => {
    shown()
    const head = screen.getByRole('button', { name: '回信 先回哪封' })
    expect(head.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByText('2 条新的')).toBeTruthy()
    expect(screen.getByLabelText('1 件等你').textContent).toBe('1')
    const body = document.getElementById(head.getAttribute('aria-controls')!)!
    expect(body.querySelector('[inert]')?.textContent).toBe('里面的')
  })

  it('open, it says nothing of what one sees, and a press asks to close it', () => {
    const asked: boolean[] = []
    shown({ open: true, onOpenChange: open => asked.push(open) })
    const head = screen.getByRole('button', { name: '回信' })
    expect(document.querySelector('[inert]')).toBeNull()
    fireEvent.click(head)
    expect(asked).toEqual([false])
  })

  it('with nothing new and nothing waiting it counts nothing, and goes there only when told how', () => {
    const went: string[] = []
    const { rerender } = shown({ fresh: 0, waiting: 0 })
    expect(document.querySelector('.place-block-tail')?.textContent).toBe('')
    rerender(
      <PlaceBlock
        name="回信"
        line={null}
        fresh={0}
        waiting={0}
        open
        onOpenChange={() => went.push('turned')}
        go={{ name: '去这段对话', go: () => went.push('went') }}
      >
        {null}
      </PlaceBlock>,
    )
    fireEvent.click(screen.getByRole('button', { name: '去这段对话' }))
    expect(went).toEqual(['went'])
  })
})

type Thing = Readonly<{ place: string; at: number }>
const placing = ({ place, at }: Thing): Placing => ({ place, at, waits: false, pressing: false })

function Page({ things, reading }: { things: readonly Thing[]; reading: string | null }) {
  const page = useRef<HTMLDivElement>(null)
  const { groups, isOpen, setOpen } = useSteadyPlaces(placesOf(things, placing), reading, page)
  return (
    <div ref={page}>
      {groups.map(({ place }) => (
        <button
          key={place}
          type="button"
          aria-expanded={isOpen(place)}
          onClick={() => setOpen(place, !isOpen(place))}
        >
          {place}
        </button>
      ))}
    </div>
  )
}

const order = () => screen.getAllByRole('button').map(each => each.textContent)
const opened = () =>
  screen
    .getAllByRole('button')
    .filter(each => each.getAttribute('aria-expanded') === 'true')
    .map(each => each.textContent)

/** An observer the test tells when the page is in sight; it tells only of what it watches. */
function sight() {
  let tell: (seen: boolean) => void = () => undefined
  const watched = new Set<unknown>()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(told: (entries: { isIntersecting: boolean }[]) => void) {
        tell = isIntersecting => (watched.size > 0 ? told([{ isIntersecting }]) : undefined)
      }
      observe(target: unknown): void {
        watched.add(target)
      }
      disconnect(): void {
        watched.clear()
      }
    },
  )
  return { see: (seen: boolean) => act(async () => tell(seen)), watched }
}

describe('the order of the blocks while a page is read', () => {
  const A = { place: 'a', at: 1 }
  const B = { place: 'b', at: 2 }

  it('is their own while things still arrive, then stands', () => {
    const { rerender } = render(<Page things={[B]} reading={null} />)
    rerender(<Page things={[B, { ...A, at: 9 }]} reading={null} />)
    expect(order()).toEqual(['a', 'b'])
    rerender(<Page things={[B, { ...A, at: 9 }]} reading="all" />)
    rerender(
      <Page
        things={[
          { ...B, at: 20 },
          { ...A, at: 9 },
        ]}
        reading="all"
      />,
    )
    expect(order()).toEqual(['a', 'b'])
    rerender(
      <Page
        things={[
          { ...B, at: 20 },
          { ...A, at: 9 },
        ]}
        reading="open"
      />,
    )
    expect(order()).toEqual(['b', 'a'])
  })

  it('is made anew when the person comes back to the page, with the first block open', async () => {
    const { see, watched } = sight()
    const { rerender, unmount } = render(<Page things={[B, A]} reading="all" />)
    fireEvent.click(screen.getByRole('button', { name: 'a' }))
    expect([order(), opened()]).toEqual([
      ['b', 'a'],
      ['b', 'a'],
    ])
    rerender(<Page things={[B, { ...A, at: 9 }]} reading="all" />)
    expect(order()).toEqual(['b', 'a'])
    await see(false)
    await see(true)
    expect([order(), opened()]).toEqual([['a', 'b'], ['a']])
    rerender(<Page things={[{ ...B, at: 20 }, A]} reading="all" />)
    expect([order(), opened()]).toEqual([['a', 'b'], ['a']])
    await see(false)
    expect(order()).toEqual(['b', 'a'])
    unmount()
    expect(watched.size).toBe(0)
  })

  it('while things still arrive the open block is the one that is first now, not each that ever was', () => {
    const { rerender } = render(<Page things={[B]} reading={null} />)
    rerender(<Page things={[B, { ...A, at: 9 }]} reading={null} />)
    expect(opened()).toEqual(['a'])
    rerender(<Page things={[B, { ...A, at: 9 }]} reading="all" />)
    expect(opened()).toEqual(['a'])
  })

  it('opens the next block when the open one is gone, and none when the person closed the first', () => {
    const { rerender } = render(<Page things={[B, A]} reading="all" />)
    expect(opened()).toEqual(['b'])
    rerender(<Page things={[A]} reading="all" />)
    expect(opened()).toEqual(['a'])
    fireEvent.click(screen.getByRole('button', { name: 'a' }))
    expect(opened()).toEqual([])
  })
})

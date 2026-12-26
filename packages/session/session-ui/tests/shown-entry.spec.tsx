// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { EntryFocus } from '../src/model/entry-focus.ts'
import { EntryFocusContext, useShownEntry, type FurtherBack } from '../src/view/shown-entry.ts'

afterEach(() => cleanup())

const S = 'ses_1'
const noRun = () => null

function Page({ rows, back }: { readonly rows: readonly string[]; readonly back: FurtherBack }) {
  const scroller = useRef<HTMLDivElement | null>(null)
  const found = useShownEntry(S, scroller, rows, true, noRun, back)
  return <div ref={scroller} data-found={found ?? ''} />
}

function shown(focus: EntryFocus, rows: readonly string[], back: FurtherBack) {
  return render(
    <EntryFocusContext.Provider value={focus}>
      <Page rows={rows} back={back} />
    </EntryFocusContext.Provider>,
  )
}

it('reads further back toward a message not read yet, and keeps the ask until its row is there', () => {
  const focus = new EntryFocus()
  focus.set({ session: S, entry: '50' })
  const load = vi.fn()
  const view = shown(focus, ['100', '120'], { further: true, load })
  expect(load).toHaveBeenCalledTimes(1)
  expect(focus.read()).toEqual({ session: S, entry: '50' })
  view.rerender(
    <EntryFocusContext.Provider value={focus}>
      <Page rows={['40', '100', '120']} back={{ further: true, load }} />
    </EntryFocusContext.Provider>,
  )
  expect(focus.read()).toBeNull()
  expect(view.container.querySelector('[data-found="40"]')).not.toBeNull()
})

it('gives the ask up once the start of the history is reached without its row', () => {
  const focus = new EntryFocus()
  focus.set({ session: S, entry: '50' })
  const load = vi.fn()
  shown(focus, ['100', '120'], { further: false, load })
  expect(load).not.toHaveBeenCalled()
  expect(focus.read()).toBeNull()
})

it('waits without asking again while a read further back is under way', () => {
  const focus = new EntryFocus()
  focus.set({ session: S, entry: '50' })
  shown(focus, ['100', '120'], { further: true, load: null })
  expect(focus.read()).toEqual({ session: S, entry: '50' })
})

it('goes there though the end is being kept in view: that is left before it is shown', () => {
  const focus = new EntryFocus()
  focus.set({ session: S, entry: '100' })
  const steps: string[] = []
  const Told = () => {
    const scroller = useRef<HTMLDivElement | null>(null)
    useShownEntry(S, scroller, ['100'], true, noRun, {
      further: false,
      load: null,
      leaveEnd: () => void steps.push('left'),
    })
    return (
      <div ref={scroller}>
        <p data-entry="100" />
      </div>
    )
  }
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => void steps.push('shown'))
  render(
    <EntryFocusContext.Provider value={focus}>
      <Told />
    </EntryFocusContext.Provider>,
  )
  expect(steps).toEqual(['left', 'shown'])
  vi.restoreAllMocks()
})

// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { EntryFocus } from '../src/model/entry-focus.ts'
import {
  EntryFocusContext,
  useSeeking,
  useShownEntry,
  type FurtherBack,
} from '../src/view/shown-entry.ts'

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
  expect(load.mock.calls).toEqual([[{ entry: '50' }]])
  expect(focus.read()).toEqual({ session: S, entry: '50' })
  view.rerender(
    <EntryFocusContext.Provider value={focus}>
      <Page rows={['40', '100', '120']} back={{ further: true, load }} />
    </EntryFocusContext.Provider>,
  )
  expect(focus.read()).toBeNull()
  expect(view.container.querySelector('[data-found="40"]')).not.toBeNull()
})

it('reads toward a run whose place is not known without a place to stop at', () => {
  const focus = new EntryFocus()
  focus.set({ session: S, run: 'run_1' })
  const load = vi.fn()
  shown(focus, ['100'], { further: true, load })
  expect(load.mock.calls).toEqual([['somewhere']])
})

it('says that it is still looking, for the session that is asked for only', () => {
  const focus = new EntryFocus()
  const Told = () => <p>{useSeeking(S) ? 'seeking' : 'still'}</p>
  const view = render(
    <EntryFocusContext.Provider value={focus}>
      <Told />
    </EntryFocusContext.Provider>,
  )
  const told = () => view.container.textContent
  expect(told()).toBe('still')
  act(() => focus.set({ session: S, entry: '1' }))
  expect(told()).toBe('seeking')
  act(() => focus.set({ session: 'ses_2', entry: '1' }))
  expect(told()).toBe('still')
  act(() => focus.set({ session: S, side: 'files' }))
  expect(told()).toBe('still')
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

it('stops at the passage with the most of the words a message was found by, and at the message when none has them', () => {
  const Long = () => {
    const scroller = useRef<HTMLDivElement | null>(null)
    useShownEntry(S, scroller, ['100'], true, noRun)
    return (
      <div ref={scroller}>
        <article data-entry="100">
          <p>the threshold</p>
          <ul>
            <li id="both">
              The <b>Thres</b>hold is forty
            </li>
          </ul>
          <p>the threshold is forty, once more</p>
        </article>
      </div>
    )
  }
  const shown: (string | null)[] = []
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
    shown.push(this.id === '' ? this.tagName : this.id)
  })
  const focus = new EntryFocus()
  render(
    <EntryFocusContext.Provider value={focus}>
      <Long />
    </EntryFocusContext.Provider>,
  )
  for (const words of [['threshold', 'forty'], ['nowhere'], [], undefined])
    act(() => focus.set({ session: S, entry: '100', ...(words === undefined ? {} : { words }) }))
  expect(shown).toEqual(['both', 'ARTICLE', 'ARTICLE', 'ARTICLE'])
  vi.restoreAllMocks()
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

it('gives the ask up when what lies further back cannot be read, though a jump after that tries again', () => {
  const focus = new EntryFocus()
  const load = vi.fn()
  const page = (back: Partial<FurtherBack>) => (
    <EntryFocusContext.Provider value={focus}>
      <Page rows={['100']} back={{ further: true, load, ...back }} />
    </EntryFocusContext.Provider>
  )
  focus.set({ session: S, entry: '50' })
  const view = render(page({}))
  view.rerender(page({ load: null }))
  expect(focus.read()).not.toBeNull()
  view.rerender(page({ load: load.bind(null), unread: true }))
  expect(focus.read()).toBeNull()
  expect(load).toHaveBeenCalledTimes(1)
  act(() => focus.set({ session: S, entry: '40' }))
  expect(focus.read()).not.toBeNull()
  expect(load).toHaveBeenLastCalledWith({ entry: '40' })
})

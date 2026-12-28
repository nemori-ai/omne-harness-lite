import type { ActStep, Allowed, Called, Spot } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { meant } from '../src/calling.ts'
import { Desktop } from '../src/index.ts'
import { appFacts, scriptedActing, scriptedDesktop, scriptedEyes, seen } from '../src/testing.ts'

const by = (called: string, role: string | null = null): Called => ({ called, role })
const FORM = [
  seen('a', 'static text', 'Check-in'),
  seen('b', 'text field', 'Check-in', '2026-06-12'),
  seen('c', 'link', 'Book'),
  seen('d', 'static text', 'Book'),
  seen('e', 'button', 'Book now'),
  seen('f', 'static text', 'Total'),
  seen('g', 'pop up button', 'Guests', '2'),
  seen('h', 'link', 'Guests'),
  seen('i', 'password field', 'Code'),
]
const ids = (called: Called, step: ActStep['do'] = 'click') =>
  meant(FORM, called, step).map(({ id }) => id)

describe('the element that some words mean', () => {
  it.each([
    [by('check‑in'), 'fill', ['b']],
    [by('Book'), 'click', ['c']],
    [by('book now'), 'click', ['e']],
    [by('Book', 'static text'), 'click', ['d']],
    [by('Total'), 'click', ['f']],
    [by('total'), 'fill', []],
    [by('Boo'), 'click', ['c', 'e']],
    [by('Guests'), 'pick', ['g']],
    [by('Code'), 'fill', ['i']],
    // Neither what stands beside it nor the end of one with the beginning of the other.
    [by('Guests2'), 'click', []],
    [by(''), 'pick', ['g']],
  ] as const)('%o, to %s: %o', (called, step, those) => {
    expect(ids(called, step)).toEqual(those)
  })
})

it.each(['static text', 'heading', 'group', 'image', 'web area', 'cell', 'row', 'hosting view'])(
  'means what does something rather than a %s of the same words, and that where there is nothing else',
  role => {
    const tells = seen('a', role, 'Next')
    const does = seen('b', 'button', 'Next')
    expect(meant([tells, does], by('Next'), 'click')).toEqual([does])
    expect(meant([tells], by('Next'), 'click')).toEqual([tells])
  },
)

const NOTES: Allowed = { app: 'Notes', class: 'ordinary', site: null }
const looked =
  (eyes: ReturnType<typeof scriptedEyes>, look: () => void): typeof eyes.look =>
  (...asked) => (look(), eyes.look(...asked))
async function opened(elements = [seen('a', 'button', 'Load')], look = () => {}) {
  const paper = scriptedDesktop([
    { facts: appFacts('Notes'), run: 'notes#1', windows: [{ id: '1', title: 'Plan', elements }] },
  ])
  const eyes = scriptedEyes(paper)
  const parts = { eyes: { ...eyes, look: looked(eyes, look) }, ...scriptedActing(paper) }
  const desktop = new Desktop({
    ...parts,
    owner: async () => 'mine',
    given: [],
    tenant: { changes: async () => [], denied: async () => [] },
    now: () => '',
    mark: 'm',
  })
  const answer = await desktop.open('mine', 's', { allowed: NOTES, window: null })
  if (answer.kind === 'refused') throw new Error(answer.refusal.why)
  const { window } = answer.value.window
  const act = async (steps: readonly ActStep[], show: string | null = null) => {
    const asked = { allowed: NOTES, window, steps, look: false, show }
    const acted = await desktop.act('mine', 's', asked)
    if (acted.kind === 'refused') throw new Error(acted.refusal.why)
    return acted.value
  }
  return { ...parts, desktop, act, window, app: paper.apps[0]!, shown: paper.apps[0]!.windows[0]! }
}
const click = (on: Spot): ActStep => ({ do: 'click', on, times: 1, held: [] })

describe('a step that names an element by its words', () => {
  it('finds what only the step before it brings up, in one act', async () => {
    const { act, hands, shown } = await opened()
    hands.next = step => {
      if (step.do === 'click' && 'element' in step.at && step.at.element === 'a')
        shown.elements = [seen('b', 'button', 'Next'), seen('c', 'static text', 'Next')]
      return { kind: 'sent', kept: false }
    }
    const done = await act([click(by('Load')), click(by('Next'))])
    expect(done.steps[0]).toMatchObject({ end: 'done' })
    expect(hands.did.map(step => (step as { at?: unknown }).at)).toEqual([
      { element: 'a' },
      { element: 'b' },
    ])
  })

  it('does nothing where several are called so, and gives their references', async () => {
    const { act, hands, window } = await opened([
      seen('a', 'button', 'Book'),
      seen('b', 'button', 'Book'),
    ])
    expect((await act([click(by('Book'))])).steps).toMatchObject([
      { end: 'refused', why: 'several', among: [{ ref: `${window}:a` }, { ref: `${window}:b` }] },
    ])
    expect(hands.did).toEqual([])
  })

  it('says so where nothing comes to be called so, and does none of what follows', async () => {
    const { act, hands } = await opened()
    expect(await act([click(by('Save')), click(by('Load'))])).toMatchObject({
      steps: [{ end: 'refused', why: 'not-there' }, { end: 'not-done' }],
      stopped: 'refused',
    })
    expect(hands.did).toEqual([])
  })
})

describe('a step whose element is not there yet', () => {
  /** What comes to be at the nth look after the act began. */
  const waiting = async (nth: number, then: (at: Awaited<ReturnType<typeof opened>>) => void) => {
    let looks = -Infinity
    const at = await opened([seen('a', 'button', 'Load')], () => {
      looks += 1
      if (looks === nth) then(at)
    })
    return { ...at, begin: () => void (looks = 0) }
  }

  it('waits some seconds for it, and no longer', async () => {
    const comes = (nth: number) =>
      waiting(nth, ({ shown }) => void (shown.elements = [seen('b', 'button', 'Save')]))
    const soon = await comes(8)
    soon.begin()
    expect((await soon.act([click(by('Save'))])).steps).toEqual([{ end: 'sent' }])
    const late = await comes(80)
    late.begin()
    expect((await late.act([click(by('Save'))])).steps).toEqual([
      { end: 'refused', why: 'not-there' },
    ])
  })

  it('ends with the window', async () => {
    const at = await waiting(6, ({ app }) => void (app.windows = []))
    at.begin()
    expect((await at.act([click(by('Save'))])).steps).toEqual([{ end: 'refused', why: 'closed' }])
  })

  it('ends as it is told to stop, and nothing was done', async () => {
    const at = await waiting(6, ({ desktop }) => void desktop.stop('mine', 's'))
    at.begin()
    expect(await at.act([click(by('Save'))])).toMatchObject({
      steps: [{ end: 'not-done' }],
      stopped: 'cancelled',
    })
    expect(at.hands.did).toEqual([])
  })

  it('goes on looking where the application does not answer for a while', async () => {
    const at = await waiting(6, ({ app }) => void (app.hangs = true))
    at.begin()
    expect((await at.act([click(by('Save'))])).steps).toEqual([
      { end: 'refused', why: 'not-there' },
    ])
  })

  it('needs both, where it goes from one to another', async () => {
    const card = [seen('a', 'group', 'Card')]
    const both = [...card, seen('b', 'group', 'Shelf')]
    const drag = (from: Spot): ActStep => ({ do: 'drag', from, to: by('Shelf') })
    const one = await opened(card)
    expect((await one.act([drag(by('Card'))])).steps).toMatchObject([{ why: 'not-there' }])
    const two = await opened(both)
    await two.act([drag(by('Card')), drag(`${two.window}:a`)])
    const way = { from: { element: 'a' }, to: { element: 'b' } }
    expect(two.hands.did[0]).toMatchObject(way)
    await two.act([drag(`${two.window}:a`)])
    expect(two.hands.did.at(-1)).toMatchObject(way)
  })

  it('is told by its reference where it does not take the step', async () => {
    const { act } = await opened([{ ...seen('a', 'button', 'Load'), states: ['disabled'] }])
    expect((await act([click(by('Load'))])).steps).toMatchObject([
      { end: 'refused', why: 'disabled', seenAt: expect.any(Array) },
    ])
  })
})

describe('what an act tells of', () => {
  it('is only what has one of the words, where some were asked for', async () => {
    const { act, shown } = await opened()
    shown.elements = [
      ...shown.elements,
      seen('b', 'static text', 'Total'),
      seen('c', 'link', 'Help'),
    ]
    const { shown: told } = await act([{ do: 'press', key: 'tab', held: [] }], 'total|sum')
    expect(told).toMatchObject({ items: [{ name: 'Total' }], more: 0 })
    expect((await act([{ do: 'press', key: 'tab', held: [] }])).shown).toBeNull()
  })

  it('goes on after a key that only moves the keyboard, to what says itself where it goes', async () => {
    const { act, hands } = await opened()
    hands.next = () => ({ kind: 'sent', kept: false })
    const key = (key: string): ActStep => ({ do: 'press', key, held: [] })
    const done = await act([key('tab'), key('escape'), click(by('Load')), key('tab')])
    expect(done.steps.map(({ end }) => end)).toEqual(['sent', 'sent', 'sent', 'not-done'])
    expect((await act([key('tab'), key('return')])).steps[1]).toEqual({ end: 'not-done' })
    expect(hands.did).toHaveLength(4)
  })

  it.each([
    ['tab', ['shift'], true],
    ['tab', ['cmd'], false],
    ...['escape', 'left', 'right', 'up', 'down', 'home', 'end'].map(
      key => [key, [], true] as const,
    ),
    ['return', [], false],
    ['delete', [], false],
  ] as const)(
    '%s with %o may come to nothing without an end to it: %s',
    async (key, held, goesOn) => {
      const { act, hands } = await opened()
      hands.next = () => ({ kind: 'sent', kept: false })
      const { steps } = await act([{ do: 'press', key, held }, click(by('Load'))])
      expect(steps[1]!.end).toBe(goesOn ? 'sent' : 'not-done')
    },
  )
})

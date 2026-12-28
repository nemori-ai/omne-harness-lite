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
  ] as const)('%o, to %s: %o', (called, step, those) => {
    expect(ids(called, step)).toEqual(those)
  })
})

const NOTES: Allowed = { app: 'Notes', class: 'ordinary', site: null }
async function opened(elements = [seen('a', 'button', 'Load')]) {
  const paper = scriptedDesktop([
    { facts: appFacts('Notes'), run: 'notes#1', windows: [{ id: '1', title: 'Plan', elements }] },
  ])
  const parts = { eyes: scriptedEyes(paper), ...scriptedActing(paper) }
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
  return { ...parts, act, window, shown: paper.apps[0]!.windows[0]! }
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
})

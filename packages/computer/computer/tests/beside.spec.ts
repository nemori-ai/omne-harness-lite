import type { ActStep, OtherWay, StepRefusal } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { openBeside } from '../src/beside.ts'
import type { SeenElement } from '../src/eyes.ts'
import { isOff, type By } from '../src/seat.ts'

const APP = { key: 'a', version: '1', system: '15' }
const element = (id: string, role: string, depth = 1): SeenElement => ({
  id,
  role,
  name: role,
  value: null,
  states: [],
  depth,
})
const SURFACES = { native: 'group', page: 'web area', swiftui: 'hosting view' } as const
type Surface = keyof typeof SURFACES
const window = (surface: Surface) => [
  element('w', SURFACES[surface], 0),
  element('b', 'button'),
  element('l', 'pop up button'),
  element('f', 'text field'),
]
const cellsOf = (on: Surface): Readonly<Record<OtherWay, string>> => ({
  pick: `${on} pick`,
  action: `${on} action`,
  reference: `${on} click`,
  place: 'picture click',
  keys: `${on} key`,
  menu: `${on} menu`,
})
const click = (on: string | readonly [number, number]) =>
  ({ do: 'click', on, times: 1, held: [] }) as const
/** Each with what might come to the same if nothing were off. */
const STEPS: readonly (readonly [ActStep, string | null, readonly OtherWay[]])[] = [
  [click('b'), 'b', ['action', 'place', 'keys', 'menu']],
  [click('l'), 'l', ['pick', 'keys', 'menu']],
  [click([1, 2]), null, ['action', 'reference', 'keys', 'menu']],
  [{ do: 'pick', on: 'l', option: 'x' }, 'l', ['keys', 'menu']],
  [
    { do: 'fill', on: 'f', text: 'x', where: 'all', finish: 'stay' },
    'f',
    ['place', 'keys', 'menu'],
  ],
  [{ do: 'press', key: 'a', held: [] }, null, ['action', 'reference', 'place', 'menu']],
  [{ do: 'menu', path: ['x'], on: null }, null, ['action', 'reference', 'place', 'keys']],
  [{ do: 'action', on: 'b', name: 'Press' }, 'b', ['place', 'keys', 'menu']],
  [{ do: 'hover', on: 'b' }, 'b', ['action', 'keys', 'menu']],
  [{ do: 'hover', on: [1, 2] }, null, ['action', 'reference', 'keys', 'menu']],
]
const NAMES = Object.keys(cellsOf('native')) as readonly OtherWay[]
const SOME_OFF = Array.from({ length: 2 ** NAMES.length }, (_, bits) =>
  NAMES.filter((_name, at) => (bits & (2 ** at)) !== 0),
)
const asked = (
  step: ActStep,
  why: StepRefusal,
  on: string | null,
  surface: Surface,
  off: readonly string[],
) => {
  const rows = off.map(cell => JSON.stringify([cell, APP.system, APP.key, APP.version]))
  const refuses = (_: unknown, { cell }: By) =>
    isOff(rows, APP, cell) ? 'no-quiet-way' : undefined
  const elements = window(surface)
  const it = elements.find(({ id }) => id === on)
  return openBeside(step as Exclude<ActStep, { do: 'wait' }>, why, it, elements, { refuses }, APP)
}

describe('the other ways of a step that was refused', () => {
  it.each(Object.keys(SURFACES) as Surface[])(
    'are all that are not off, and none that is, whatever is off: %s',
    surface => {
      const cells = cellsOf(surface)
      for (const [step, on, ways] of STEPS)
        for (const off of SOME_OFF) {
          const said = asked(
            step,
            'no-quiet-way',
            on,
            surface,
            off.map(name => cells[name]),
          )
          expect([...said!].sort()).toEqual(ways.filter(name => !off.includes(name)).sort())
        }
    },
  )

  it('are told where one way does not go, and nowhere else', () => {
    const [step] = STEPS[0]!
    for (const why of ['no-quiet-way', 'unfit', 'disabled', 'opens-menu', 'only-by-hand'] as const)
      expect(asked(step, why, 'b', 'native', [])).toBeDefined()
    for (const why of ['secret', 'touches-person', 'for-the-person', 'stale', 'closed'] as const)
      expect(asked(step, why, 'b', 'native', [])).toBeUndefined()
  })

  it('leave out one that this very element is not used for any more, and it says nothing of others', () => {
    const elements = window('native')
    const refuses = (_: unknown, { control }: By) =>
      control === 'native action · button · button' ? ('touches-person' as const) : undefined
    const of = (on: string | null) => {
      const step = on === null ? click([1, 2]) : click(on)
      const it = elements.find(({ id }) => id === on)
      return openBeside(step, 'no-quiet-way', it, elements, { refuses }, APP)
    }
    expect(of('b')).toEqual(['place', 'keys', 'menu'])
    expect(of(null)).toEqual(['action', 'reference', 'keys', 'menu'])
  })

  it.each(['button', 'link', 'check box', 'radio button', 'tab', 'menu item'])(
    'ask for the action of what is pressed: %s',
    role => {
      const elements = [element('x', role)]
      const said = openBeside(
        click('x'),
        'unfit',
        elements[0],
        elements,
        { refuses: () => undefined },
        APP,
      )
      expect(said).toContain('action')
    },
  )

  it('are no click by its place for a drag', () => {
    const drag: ActStep = { do: 'drag', from: 'b', to: 'f' }
    expect(asked(drag, 'no-quiet-way', 'b', 'native', [])).toEqual(['action', 'keys', 'menu'])
  })

  it('leave out what the element itself does not take', () => {
    const greyed = window('native').map(one => ({ ...one, states: ['disabled'] }))
    const none = { refuses: () => undefined }
    const said = openBeside(click('b'), 'disabled', greyed[1], greyed, none, APP)
    expect(said).toEqual(['place', 'keys', 'menu'])
  })
})

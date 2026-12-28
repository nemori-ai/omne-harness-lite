import type { ActStep, OtherWay, StepRefusal } from '@omne-harness/computer-contract'
import type { SeenElement } from './eyes.ts'
import type { HandSpot } from './hands.ts'
import { byOf, type Tried, type WaysOff } from './seat.ts'
import { opensMenu, wayOf } from './ways.ts'

type Done = Exclude<ActStep, { do: 'wait' }>
/** They say that one way does not go here, and nothing of the thing itself. */
const LEADS_ON: ReadonlySet<StepRefusal> = new Set([
  'no-quiet-way',
  'unfit',
  'disabled',
  'opens-menu',
])
/** What a press is the whole use of. */
const PRESSED: ReadonlySet<string> = new Set([
  'button',
  'link',
  'check box',
  'radio button',
  'tab',
  'menu item',
])
type Other = readonly [name: OtherWay, step: Done, spots: readonly HandSpot[]]

/** The steps that may come to the same, each as it would be sent. */
function others(
  step: Done,
  element: SeenElement | undefined,
  elements: readonly SeenElement[],
): readonly Other[] {
  const all: Other[] = []
  const lists = opensMenu(element)
  // Of a step that names no element it is not known what is there: some other one tells whether that way goes at all.
  const some = element ?? elements.find(({ role }) => PRESSED.has(role))
  if (some !== undefined) {
    const [on, at] = [some.id, [{ element: some.id }]]
    if (lists) all.push(['pick', { do: 'pick', on, option: '' }, at])
    if (PRESSED.has(some.role)) all.push(['action', { do: 'action', on, name: 'Press' }, at])
    if (element === undefined) all.push(['reference', { do: 'click', on, times: 1, held: [] }, at])
  }
  // Pressed by its place a list opens all the same.
  if (!lists && step.do !== 'hover' && step.do !== 'drag')
    all.push([
      'place',
      { do: 'click', on: [0, 0], times: 1, held: [] },
      [{ point: [0, 0], size: [1, 1] }],
    ])
  all.push(['keys', { do: 'press', key: 'tab', held: [] }, []])
  all.push(['menu', { do: 'menu', path: [''], on: null }, []])
  return all
}

/** Which other ways are open to a step that was refused; undefined where the refusal says nothing of the way. Each has been
 * through the gate that a step goes through, so none is told that would be refused there for being off. */
export function openBeside(
  step: Done,
  why: StepRefusal,
  element: SeenElement | undefined,
  elements: readonly SeenElement[],
  off: Pick<WaysOff, 'refuses'>,
  app: Tried,
): readonly OtherWay[] | undefined {
  if (!LEADS_ON.has(why)) return undefined
  const cellOf = (one: Done, spots: readonly HandSpot[]) => {
    const way = wayOf(one, spots, elements)
    if (typeof way === 'string') return undefined
    const by = byOf(way, elements)
    return element === undefined ? { cell: by.cell } : by
  }
  const isOwn = (name: OtherWay, one: Done) =>
    one.do === step.do && (name !== 'place' || element === undefined) && name !== 'reference'
  return others(step, element, elements).flatMap(([name, one, spots]) => {
    if (isOwn(name, one)) return []
    const by = cellOf(one, spots)
    return by === undefined || off.refuses(app, by) !== undefined ? [] : [name]
  })
}

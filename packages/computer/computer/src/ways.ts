import type { ActStep, StepRefusal } from '@omne-harness/computer-contract'
import type { SeenElement } from './eyes.ts'
import type { HandSpot, HandStep } from './hands.ts'

/** Where text can be written. A password is the person's to type. */
export const WRITABLE: ReadonlySet<string> = new Set(['text field', 'text area', 'combo box'])
const OPENS_MENU: ReadonlySet<string> = new Set(['pop up button', 'menu button'])
export const opensMenu = (element: SeenElement | undefined) =>
  element !== undefined && OPENS_MENU.has(element.role)

export function within(
  elements: readonly SeenElement[],
  id: string,
  wanted: string,
): SeenElement | undefined {
  let depth = Infinity
  for (let at = elements.findIndex(one => one.id === id); at >= 0; at -= 1) {
    const one = elements[at]!
    if (one.depth >= depth) continue
    depth = one.depth
    if (one.role === wanted) return one
  }
  return undefined
}
const WRITES_WITH_CMD: ReadonlySet<string> = new Set(['a', 'v', 'x', 'z'])
/** Whether a key writes or takes away where the keyboard is, and does not only move or send. */
function writes({ key, held }: Of<'press'>): boolean {
  if (held.includes('cmd')) return WRITES_WITH_CMD.has(key)
  return [...key].length === 1 || ['space', 'delete', 'forward-delete'].includes(key)
}

/** They hide or end the application, fill the screen, or write over what the person copied: what no menu does here either. */
function touchesThePerson({ key, held }: Of<'press'>): boolean {
  if (!held.includes('cmd') || held.includes('shift')) return false
  if (key === 'f') return held.includes('control')
  if (held.includes('control')) return false
  return ['q', 'h', 'c'].includes(key) || (key === 'x' && held.length === 1)
}

/** What counts for proof: a change of the element itself, only one elsewhere since the first is our own doing, or
 * nothing but what the hands read back. */
type Proves = 'itself' | 'elsewhere' | 'kept'
export type Way = Readonly<{ step: HandStep; at: string | null; proves: Proves }>
type Done = Exclude<ActStep, { do: 'wait' }>
type Of<K extends Done['do']> = Extract<Done, { do: K }>
type Touched = Readonly<{
  spots: readonly HandSpot[]
  element: SeenElement | undefined
  elements: readonly SeenElement[]
  turn: boolean
}>
type Ways = { [K in Done['do']]: (step: Of<K>, touched: Touched) => Way | StepRefusal }

const WAYS: Ways = {
  click({ times, held, seconds }, { spots, element, elements, turn }) {
    const isRightButton = held.includes('control')
    if (opensMenu(element) || isRightButton) return 'opens-menu'
    const row = element && within(elements, element.id, 'row')
    const how = held.length !== 1 || times !== 1 ? undefined : CHOOSES[held[0]!]
    if (row !== undefined && turn && how !== undefined)
      return { step: { do: 'rows', element: row.id, how }, at: row.id, proves: 'elsewhere' }
    const step = { do: 'click', at: spots[0]!, times, held, turn, ...lasting(seconds) } as const
    return { step, at: element?.id ?? null, proves: 'itself' }
  },
  fill({ text, where, finish }, { spots, element, turn }) {
    if (element?.role === 'password field') return 'secret'
    if (element !== undefined && !WRITABLE.has(element.role)) return 'unfit'
    const step = { do: 'type', at: spots[0]!, text, where, finish, turn } as const
    return { step, at: element?.id ?? null, proves: 'elsewhere' }
  },
  press(step, { elements }) {
    if (touchesThePerson(step)) return 'touches-person'
    const inPassword = elements.some(
      ({ role, states }) => role === 'password field' && states.includes('focused'),
    )
    if (inPassword && writes(step)) return 'secret'
    const { key, held, seconds } = step
    // Also in a page: what a key brings up there goes at once where the window has no keyboard.
    const way = { do: 'key', key, held, turn: true, ...lasting(seconds) } as const
    return { step: way, at: null, proves: 'itself' }
  },
  pick: ({ option }, { element, turn }) =>
    element?.role === 'pop up button'
      ? { step: { do: 'pick', element: element.id, option, turn }, at: element.id, proves: 'kept' }
      : 'unfit',
  set: ({ to }, touched) => own(touched, element => ({ do: 'set', element, to }), 'elsewhere'),
  select: ({ text }, touched) =>
    own(touched, element => ({ do: 'select', element, text }), 'elsewhere'),
  action: ({ name }, touched) =>
    own(touched, element => ({ do: 'action', element, name }), 'itself'),
  scroll({ by, pages, held = [] }, { spots, element }) {
    const [at] = spots
    const place = at !== undefined && 'point' in at && { at }
    const keys = held.length > 0 && { held }
    return {
      step: { do: 'scroll', element: element?.id ?? null, by, pages, ...place, ...keys },
      at: null,
      proves: 'itself',
    }
  },
  menu: ({ path, on }, { spots, element, turn }) =>
    on === null
      ? { step: { do: 'menu', path }, at: null, proves: 'itself' }
      : {
          step: { do: 'menu-of', at: spots[0]!, path, turn },
          at: element?.id ?? null,
          proves: 'itself',
        },
  window: ({ to }) => ({ step: { do: 'window', to }, at: null, proves: 'kept' }),
  hover: (_, { spots, element }) => ({
    step: { do: 'hover', at: spots[0]! },
    at: element?.id ?? null,
    proves: 'itself',
  }),
  drag: (_, { spots, element, turn }) =>
    opensMenu(element)
      ? 'opens-menu'
      : {
          step: {
            do: 'drag',
            from: spots[0]!,
            to: spots[1]!,
            turn,
            ...(spots.length > 2 && { via: spots.slice(2) }),
          },
          at: element?.id ?? null,
          proves: 'itself',
        },
}
const lasting = (seconds: number | undefined) => seconds !== undefined && { seconds }
const CHOOSES: Readonly<Partial<Record<string, 'add' | 'range'>>> = { cmd: 'add', shift: 'range' }
const own = ({ element }: Touched, step: (id: string) => HandStep, proves: Proves) =>
  element === undefined ? 'stale' : { step: step(element.id), at: element.id, proves }

/** How a step goes: the way that is known not to disturb the person, or why it cannot go at all. */
export function wayOf(
  step: Done,
  spots: readonly (HandSpot | undefined)[],
  elements: readonly SeenElement[],
): Way | StepRefusal {
  if (!spots.every(spot => spot !== undefined)) return 'stale'
  const ids = spots.flatMap(spot => ('element' in spot ? [spot.element] : []))
  const touched = ids.map(id => elements.find(one => one.id === id))
  if (touched.includes(undefined)) return 'stale'
  if (touched.some(one => one!.states.includes('disabled'))) return 'disabled'
  const [first] = spots
  const element = first !== undefined && 'element' in first ? touched[0] : undefined
  const page =
    element === undefined
      ? elements.some(({ role }) => role === 'web area')
      : within(elements, element.id, 'web area') !== undefined
  return (WAYS[step.do] as (step: Done, touched: Touched) => Way | StepRefusal)(step, {
    spots,
    element,
    elements,
    turn: !page,
  })
}

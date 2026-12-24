import type { ActStep, StepRefusal } from '@omne-harness/computer-contract'
import type { SeenElement } from './eyes.ts'
import type { HandStep } from './hands.ts'

/** Where text can be written. A password is the person's to type. */
const WRITABLE: ReadonlySet<string> = new Set(['text field', 'text area', 'combo box'])

/** Whether an element lies in a page: applications that show pages take input another way than those that draw their own. */
export function inPage(elements: readonly SeenElement[], id: string): boolean {
  let depth = Infinity
  for (let at = elements.findIndex(one => one.id === id); at >= 0; at -= 1) {
    const one = elements[at]!
    if (one.depth >= depth) continue
    depth = one.depth
    if (one.role === 'web area') return true
  }
  return false
}

const WRITES_WITH_CMD: ReadonlySet<string> = new Set(['a', 'v', 'x', 'z'])
/** Whether a key writes or takes away where the keyboard is, and does not only move or send. */
function writes({ key, held }: Extract<ActStep, { do: 'press' }>): boolean {
  if (held.includes('cmd')) return WRITES_WITH_CMD.has(key)
  return [...key].length === 1 || ['space', 'delete', 'forward-delete'].includes(key)
}

export type Way = Readonly<{ step: HandStep; at: string | null; wrote: boolean }>

/** How a step goes: the way that is known not to disturb the person, or why it cannot go at all. */
export function wayOf(
  step: ActStep,
  at: string | null,
  elements: readonly SeenElement[],
): Way | StepRefusal {
  if (step.do === 'press') {
    const inPassword = elements.some(
      ({ role, states }) => role === 'password field' && states.includes('focused'),
    )
    if (inPassword && writes(step)) return 'unfit'
    const turn = !elements.some(({ role }) => role === 'web area')
    return { step: { do: 'key', key: step.key, held: step.held, turn }, at: null, wrote: false }
  }
  const element = elements.find(({ id }) => id === at)
  if (element === undefined) return 'stale'
  if (element.states.includes('disabled')) return 'disabled'
  const turn = !inPage(elements, element.id)
  if (step.do === 'click')
    return {
      step: { do: 'click', element: element.id, times: step.times, held: step.held, turn },
      at,
      wrote: false,
    }
  if (!WRITABLE.has(element.role)) return 'unfit'
  const { text, where, finish } = step
  return { step: { do: 'type', element: element.id, text, where, finish, turn }, at, wrote: true }
}

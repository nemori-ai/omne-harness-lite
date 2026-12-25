import type { Modifier, PersonInput } from '@omne-harness/computer-contract'
import type { ComputerInput } from '@omne-harness/computer-protocol'

const MODIFIERS = { Meta: 'cmd', Shift: 'shift', Alt: 'option', Control: 'control' } as const
type Held = keyof typeof MODIFIERS
const NAMES: Readonly<Record<string, string>> = {
  Enter: 'return',
  Tab: 'tab',
  Backspace: 'delete',
  Escape: 'escape',
  Delete: 'forward-delete',
  Home: 'home',
  End: 'end',
  PageUp: 'page-up',
  PageDown: 'page-down',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
}
const HELD = /^(?:(?:Control|Alt|Shift|Meta)\+)*/u

const held = (names: readonly Held[] = []): readonly Modifier[] =>
  names.map(name => MODIFIERS[name])

function keyOf(told: string) {
  const [before = ''] = HELD.exec(told) ?? []
  const name = told.slice(before.length)
  const names = before.split('+').slice(0, -1) as Held[]
  // With nothing else held a letter says by itself that it is a large one.
  return { act: 'key', key: NAMES[name] ?? name, held: held(names) } as const
}

/** What the picture says a person did, in the words of the desktop. */
export function inputOf(input: ComputerInput): PersonInput {
  switch (input.act) {
    case 'key':
      return keyOf(input.key)
    case 'text':
    case 'paste':
      return { act: 'text', text: input.text }
    case 'move':
      return { act: 'move', ...input.at, held: held(input.held) }
    case 'wheel': {
      const { up = 0, down = 0, left = 0, right = 0 } = input
      return { act: 'wheel', ...input.at, dx: right - left, dy: down - up, held: held(input.held) }
    }
    default: {
      const { act, button, clicks } = input
      return { act, button, clicks, ...input.at, held: held(input.held) }
    }
  }
}

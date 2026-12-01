import { describe, expect, it } from 'vitest'
import { stepDock, type Dock, type DockEvent, type Look } from '../src/main/widget-dock.ts'

const at = (look: Look, held = false, entered = false): Dock => ({ look, held, entered })

const DROP_EDGE: DockEvent = { kind: 'drop', edge: 'right' }
const DROP_ELSEWHERE: DockEvent = { kind: 'drop', edge: null }
const REST: DockEvent = { kind: 'rest' }
const LEFT: DockEvent = { kind: 'left' }
const SUMMON: DockEvent = { kind: 'summon' }
const RELEASE_OUT: DockEvent = { kind: 'release', inside: false }
const RELEASE_IN: DockEvent = { kind: 'release', inside: true }
const CLOSE: DockEvent = { kind: 'close' }
const REOPEN_DOCKED: DockEvent = { kind: 'reopen', docked: true }
const REOPEN_FREE: DockEvent = { kind: 'reopen', docked: false }

// One row per reachable cell of the table in docs/specs/desktop-widgets.md「贴边与唤出」.
const CELLS: readonly (readonly [string, Dock, DockEvent, Dock])[] = [
  ['free, dropped near an edge', at('free'), DROP_EDGE, at('open')],
  ['free, dropped elsewhere', at('free'), DROP_ELSEWHERE, at('free')],
  ['free, cursor left', at('free'), LEFT, at('free')],
  ['free, summoned', at('free'), SUMMON, at('free', true)],
  ['free and held, the key again', at('free', true), RELEASE_OUT, at('free')],
  ['free, closed by a person', at('free'), CLOSE, at('hidden')],
  ['free, opened from the menu', at('free'), REOPEN_DOCKED, at('free')],
  ['open, dropped near an edge', at('open'), DROP_EDGE, at('open')],
  ['open, dropped elsewhere', at('open'), DROP_ELSEWHERE, at('free')],
  ['open, cursor left', at('open'), LEFT, at('tucked')],
  ['open and held, cursor came and left', at('open', true, true), LEFT, at('tucked')],
  ['open and held, cursor never came', at('open', true), LEFT, at('open', true)],
  ['open, summoned', at('open'), SUMMON, at('open', true)],
  ['open and held, the key again, cursor outside', at('open', true), RELEASE_OUT, at('tucked')],
  ['open and held, the key again, cursor inside', at('open', true), RELEASE_IN, at('open')],
  ['open, closed by a person', at('open'), CLOSE, at('hidden')],
  ['open, opened from the menu', at('open'), REOPEN_FREE, at('open')],
  ['tucked, cursor rested on the tab', at('tucked'), REST, at('open')],
  ['tucked, cursor left', at('tucked'), LEFT, at('tucked')],
  ['tucked, summoned', at('tucked'), SUMMON, at('open', true)],
  ['tucked, the key again', at('tucked'), RELEASE_OUT, at('tucked')],
  ['tucked, opened from the menu', at('tucked'), REOPEN_DOCKED, at('tucked')],
  ['hidden, summoned: summoning opens nothing closed', at('hidden'), SUMMON, at('hidden')],
  ['hidden, the key again', at('hidden'), RELEASE_IN, at('hidden')],
  ['hidden, closed again', at('hidden'), CLOSE, at('hidden')],
  ['hidden, opened from the menu where it was docked', at('hidden'), REOPEN_DOCKED, at('open')],
  ['hidden, opened from the menu where it was free', at('hidden'), REOPEN_FREE, at('free')],
]

describe('how a widget on the desktop changes', () => {
  it.each(CELLS)('%s', (_name, dock, event, next) => {
    expect(stepDock(dock, event)).toEqual(next)
  })

  it('notes the cursor came into a held widget, once, and nothing for one not held', () => {
    expect(stepDock(at('open', true), { kind: 'entered' })).toEqual(at('open', true, true))
    expect(stepDock(at('open'), { kind: 'entered' })).toEqual(at('open'))
  })

  // The unreachable cells: a tab has no title bar to lift or close it by; a closed widget has no window.
  it.each([
    ['tucked', DROP_EDGE],
    ['tucked', CLOSE],
    ['hidden', DROP_ELSEWHERE],
    ['hidden', REST],
    ['hidden', LEFT],
    ['free', REST],
    ['open', REST],
  ] as const)('answers %s unchanged where the table cannot be reached', (look, event) => {
    expect(stepDock(at(look), event)).toEqual(at(look))
  })
})

import { describe, expect, it } from 'vitest'
import {
  LOCKS_START,
  mayServe,
  stepLocks,
  type LockEffect,
  type LockEvent,
  type LockState,
} from '../src/locks.ts'

const run = (events: readonly LockEvent[], from: LockState = LOCKS_START) => {
  let state = from
  const effects: LockEffect[] = []
  for (const event of events) {
    const next = stepLocks(state, event)
    state = next.state
    effects.push(...next.effects)
  }
  return { state, effects }
}
type OfLock = Extract<LockEvent, { lock: string }>['kind']
const of = (kind: OfLock, lock = 'l'): LockEvent => ({ kind, lock })
const lift: LockEvent = { kind: 'lift', locks: ['l'] }
const ready: readonly LockEvent[] = [
  { kind: 'read', locks: [], boxed: false },
  { kind: 'helper-here', boxed: [] },
]
const locked: readonly LockEvent[] = [...ready, of('pressed'), of('written')]

describe('the locks on everything', () => {
  it('says nothing about them before the disk was read', () => {
    expect(mayServe(LOCKS_START)).toBe('unread')
    expect(mayServe(run(ready).state)).toBe('yes')
  })
  it('cuts off what is under way, and lets the helper forget the lock only once the disk has it', () => {
    const pressed = run([...ready, of('pressed')])
    expect(pressed.effects).toEqual([{ do: 'cut' }, { do: 'write', lock: 'l' }])
    expect(mayServe(pressed.state)).toBe('locked')
    expect(run([of('not-written')], pressed.state).effects).toEqual([{ do: 'write', lock: 'l' }])
    expect(run([of('written')], pressed.state).effects).toEqual([{ do: 'unbox', lock: 'l' }])
  })
  it('takes one off in three steps, and is locked until the last', () => {
    const { state } = run(locked)
    const lifting = run([lift, lift], state)
    expect(lifting.effects).toEqual([{ do: 'clear', lock: 'l' }])
    const erasing = run([of('cleared')], lifting.state)
    expect(erasing.effects).toEqual([{ do: 'erase', lock: 'l' }])
    expect(mayServe(erasing.state)).toBe('locked')
    expect(run([of('not-erased')], erasing.state).effects).toEqual([{ do: 'erase', lock: 'l' }])
    const off = run([of('erased')], erasing.state)
    expect(off.effects).toEqual([{ do: 'lifted', lock: 'l' }])
    expect(mayServe(off.state)).toBe('yes')
  })
  it('waits with taking it off for a write that is under way, and for a helper', () => {
    const early = run([...ready, of('pressed'), lift])
    expect(early.effects).toHaveLength(2)
    expect(run([of('written')], early.state).effects.at(-1)).toEqual({ do: 'clear', lock: 'l' })
    const alone = run([{ kind: 'helper-lost', boxed: false }, lift], run(locked).state)
    expect(alone.effects).toEqual([{ do: 'start-helper' }])
    expect(run([{ kind: 'helper-here', boxed: [] }], alone.state).effects).toEqual([
      { do: 'clear', lock: 'l' },
    ])
  })
  it('takes off only what was named: one pressed meanwhile stays on', () => {
    const { state } = run(
      [of('pressed', 'm'), of('written', 'm'), lift, of('cleared'), of('erased')],
      run(locked).state,
    )
    expect(Object.keys(state.locks)).toEqual(['m'])
    expect(mayServe(state)).toBe('locked')
  })
  it('keeps one that was pressed before the disk was read', () => {
    const early = run([{ kind: 'helper-here', boxed: [] }, of('pressed')])
    const { state } = run([{ kind: 'read', locks: ['m'], boxed: false }], early.state)
    expect(Object.keys(state.locks).toSorted()).toEqual(['l', 'm'])
    expect(mayServe(state)).toBe('locked')
  })
  it('tries one that did not start again, but not one that has come since', () => {
    const { state } = run([{ kind: 'read', locks: ['l'], boxed: false }])
    expect(run([{ kind: 'not-started' }], state).effects).toEqual([{ do: 'start-helper' }])
    const here = run([{ kind: 'helper-here', boxed: [] }], state)
    const after = run([{ kind: 'not-started' }], here.state)
    expect(after.effects).toEqual([])
    expect(run([lift], after.state).effects).toEqual([{ do: 'clear', lock: 'l' }])
  })
  it('starts a helper wherever there is a lock, for its menu is where it is taken off', () => {
    const read = run([{ kind: 'read', locks: ['l'], boxed: false }])
    expect(read.effects).toEqual([{ do: 'start-helper' }])
    expect(run([{ kind: 'read', locks: [], boxed: true }]).effects).toEqual([
      { do: 'start-helper' },
    ])
    const here = run([{ kind: 'helper-here', boxed: ['l', 'm'] }], read.state)
    expect(here.effects).toEqual([
      { do: 'mark', lock: 'l' },
      { do: 'unbox', lock: 'l' },
      { do: 'cut' },
      { do: 'write', lock: 'm' },
    ])
    expect(run([of('stands')], here.state).state.locks['l']?.mark).toBe('stands')
  })
  it('takes no notice of answers to what it did not ask', () => {
    const { state } = run(locked)
    for (const kind of [
      'written',
      'not-written',
      'stands',
      'cleared',
      'erased',
      'not-erased',
    ] as const) {
      expect(run([of(kind)], state)).toEqual({ state, effects: [] })
      expect(run([of(kind, 'other')], state)).toEqual({ state, effects: [] })
    }
    expect(run([{ kind: 'read', locks: [], boxed: true }], state)).toEqual({ state, effects: [] })
  })
})

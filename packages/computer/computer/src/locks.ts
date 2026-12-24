/** The locks a person put on everything from the menu bar, as the holder keeps them: each on the disk before the helper may
 * forget it, and taken off in three steps, so that none comes back by itself and none is lost. */
export type Lock = Readonly<{
  account: 'writing' | 'kept' | 'erasing'
  /** What the helper has of it; `none` while there is no helper. */
  mark: 'none' | 'sent' | 'stands' | 'clearing' | 'cleared'
  going: boolean
}>
export type LockState = Readonly<{
  read: boolean
  helper: 'none' | 'starting' | 'here'
  locks: Readonly<Record<string, Lock>>
}>
export type LockEvent =
  /** `boxed`: the helper left locks on a disk of its own, which only it can read. */
  | Readonly<{ kind: 'read'; locks: readonly string[]; boxed: boolean }>
  | Readonly<{ kind: 'helper-lost'; boxed: boolean }>
  | Readonly<{ kind: 'helper-here'; boxed: readonly string[] }>
  | Readonly<{ kind: 'not-started' }>
  | Readonly<{
      kind: 'pressed' | 'written' | 'not-written' | 'stands' | 'cleared' | 'erased' | 'not-erased'
      lock: string
    }>
  | Readonly<{ kind: 'lift'; locks: readonly string[] }>

export type LockEffect =
  | Readonly<{ do: 'write' | 'erase' | 'unbox' | 'mark' | 'clear' | 'lifted'; lock: string }>
  /** What is under way and what waits ends here and does not come back with the lock taken off. */
  | Readonly<{ do: 'cut' | 'start-helper' }>
type Step = Readonly<{ state: LockState; effects: readonly LockEffect[] }>

export const LOCKS_START: LockState = { read: false, helper: 'none', locks: {} }

const still = (state: LockState): Step => ({ state, effects: [] })
const put = (state: LockState, lock: string, value: Lock): LockState => ({
  ...state,
  locks: { ...state.locks, [lock]: value },
})
const one = (state: LockState, lock: string, value: Lock, ...effects: LockEffect[]): Step => ({
  state: put(state, lock, value),
  effects,
})

const lifting = (state: LockState, lock: string, value: Lock): Step =>
  value.going && value.account === 'kept' && value.mark !== 'clearing' && state.helper === 'here'
    ? one(state, lock, { ...value, mark: 'clearing' }, { do: 'clear', lock })
    : still(put(state, lock, value))

const wanted = (state: LockState, boxed: boolean): Step =>
  state.helper === 'none' && (boxed || Object.keys(state.locks).length > 0)
    ? { state: { ...state, helper: 'starting' }, effects: [{ do: 'start-helper' }] }
    : still(state)

function pressed(state: LockState, lock: string): Step {
  const known = state.locks[lock]
  if (known === undefined)
    return one(
      state,
      lock,
      { account: 'writing', mark: 'stands', going: false },
      { do: 'cut' },
      { do: 'write', lock },
    )
  return known.account === 'kept' ? { state, effects: [{ do: 'unbox', lock }] } : still(state)
}

function helperHere(state: LockState, boxed: readonly string[]): Step {
  let step: Step = still({ ...state, helper: 'here' })
  const then = (next: Step) => {
    step = { state: next.state, effects: [...step.effects, ...next.effects] }
  }
  for (const [lock, value] of Object.entries(state.locks)) {
    if (value.account === 'erasing') continue
    if (value.going) then(lifting(step.state, lock, value))
    else then(one(step.state, lock, { ...value, mark: 'sent' }, { do: 'mark', lock }))
  }
  for (const lock of boxed) then(pressed(step.state, lock))
  return step
}

function ofLock(state: LockState, lock: string, value: Lock, kind: LockEvent['kind']): Step {
  switch (kind) {
    case 'written': {
      if (value.account !== 'writing') return still(state)
      const { state: next, effects } = lifting(state, lock, { ...value, account: 'kept' })
      return { state: next, effects: [{ do: 'unbox', lock }, ...effects] }
    }
    case 'not-written':
      return value.account === 'writing'
        ? { state, effects: [{ do: 'write', lock }] }
        : still(state)
    case 'stands':
      return value.mark === 'sent' ? one(state, lock, { ...value, mark: 'stands' }) : still(state)
    case 'cleared':
      return value.mark === 'clearing'
        ? one(state, lock, { ...value, mark: 'cleared', account: 'erasing' }, { do: 'erase', lock })
        : still(state)
    case 'not-erased':
      return value.account === 'erasing'
        ? { state, effects: [{ do: 'erase', lock }] }
        : still(state)
    case 'erased': {
      if (value.account !== 'erasing') return still(state)
      const { [lock]: _, ...locks } = state.locks
      return { state: { ...state, locks }, effects: [{ do: 'lifted', lock }] }
    }
    default:
      return still(state)
  }
}

function lift(state: LockState, locks: readonly string[]): Step {
  let step = still(state)
  for (const lock of locks) {
    const value = step.state.locks[lock]
    if (value === undefined || value.going) continue
    const next = lifting(step.state, lock, { ...value, going: true })
    step = { state: next.state, effects: [...step.effects, ...next.effects] }
  }
  return step
}

export function stepLocks(state: LockState, event: LockEvent): Step {
  switch (event.kind) {
    case 'read': {
      if (state.read) return still(state)
      // One may have been pressed already, in a helper that came for another reason.
      const known = event.locks.filter(lock => state.locks[lock] === undefined)
      const mark = state.helper === 'here' ? 'sent' : 'none'
      const kept: Lock = { account: 'kept', mark, going: false }
      const locks = { ...state.locks, ...Object.fromEntries(known.map(lock => [lock, kept])) }
      const { state: next, effects } = wanted({ ...state, read: true, locks }, event.boxed)
      const marks = mark === 'sent' ? known.map(lock => ({ do: 'mark', lock }) as const) : []
      return { state: next, effects: [...effects, ...marks] }
    }
    case 'helper-here':
      return helperHere(state, event.boxed)
    case 'not-started':
      return state.helper === 'starting'
        ? { state, effects: [{ do: 'start-helper' }] }
        : still(state)
    case 'helper-lost': {
      const unmarked = Object.entries(state.locks).map(([lock, value]) => {
        const mark = value.account === 'erasing' ? value.mark : 'none'
        return [lock, { ...value, mark } satisfies Lock] as const
      })
      const locks: LockState['locks'] = Object.fromEntries(unmarked)
      return wanted({ ...state, helper: 'none', locks }, event.boxed)
    }
    case 'pressed':
      return pressed(state, event.lock)
    case 'lift':
      return lift(state, event.locks)
    default: {
      const value = state.locks[event.lock]
      return value === undefined ? still(state) : ofLock(state, event.lock, value, event.kind)
    }
  }
}

/** Whether a batch may go to the helper. Not while a lock is being taken off either: it is off when it is off everywhere. */
export const mayServe = (state: LockState): 'yes' | 'locked' | 'unread' =>
  !state.read ? 'unread' : Object.keys(state.locks).length > 0 ? 'locked' : 'yes'

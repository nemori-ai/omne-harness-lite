import { HOLD_START, mayAct, stepHold, type HoldEvent, type HoldState } from '../src/window-hold.ts'

type Scope = 'a' | 'b'
type Window = 'w'
let state: HoldState = HOLD_START
/** The disk itself, what is on its way there, and who types where: the helper does, whoever keeps the account. */
let disk: Partial<Record<Window, Scope>> = {}
let onTheWay: Partial<Record<Window, Scope | null>> = {}
let types: Readonly<{ scope: Scope; window: Window; ours: boolean }> | null = null
let left: Scope[] = []
let bad = ''
let steps = 0
let falls = 0
/** Every window is idle the moment nobody is at work in it: the worst there is. */
const now = 0

function apply(event: HoldEvent) {
  const next = stepHold(state, event)
  state = next.state
  for (const effect of next.effects) {
    if (effect.do === 'write') {
      if (effect.window in onTheWay) bad = 'two writes of one window at once'
      onTheWay = { ...onTheWay, [effect.window]: effect.owner as Scope | null }
    }
    if (effect.do === 'left') {
      if (types?.scope === effect.scope) bad = 'it left and still types'
      left = [...left, effect.scope as Scope]
    }
  }
}
const take = () => {
  if (steps >= 9) return false
  steps += 1
  return true
}

export const doRead = () => {
  if (!state.read && take()) apply({ kind: 'read', rows: disk as Record<string, string>, now })
}
export const doOpen = (scope: Scope, window: Window) => {
  if (left.includes(scope) || !take()) return
  apply({ kind: 'open', window, scope, now, pastTheLimit: false })
}
export const doLooked = (window: Window) => {
  if (!state.orphan && state.windows[window]?.seen === false && take())
    apply({ kind: 'looked', window })
}
export const doBegin = (scope: Scope, window: Window) => {
  if (types !== null || mayAct(state, window, scope) !== 'yes' || !take()) return
  types = { scope, window, ours: true }
  apply({ kind: 'begun', window })
}
export const doEnded = (how: 'sure' | 'unsure') => {
  if (types === null || !types.ours || !take()) return
  const { window } = types
  types = null
  apply({ kind: 'ended', window, how, now })
}
/** `unsaid`: it was made, and the answer to it was lost. */
export const doWriteSettles = (window: Window, how: 'well' | 'not' | 'unsaid') => {
  if (!(window in onTheWay) || !take()) return
  const { [window]: owner, ...others } = onTheWay
  onTheWay = others
  if (how !== 'not') {
    const { [window]: _, ...rest } = disk
    disk = owner === null || owner === undefined ? rest : { ...rest, [window]: owner }
  }
  apply({ kind: how === 'well' ? 'written' : 'not-written', window })
}
export const doPersonStopsAndLetsGoOn = () => {
  if (Object.values(state.windows).some(({ seen }) => seen) && types === null && take())
    apply({ kind: 'stopped' })
}
export const doIdle = () => {
  if (take()) apply({ kind: 'idle', before: now, but: [] })
}
export const doLeave = (scope: Scope) => {
  if (!left.includes(scope) && take()) apply({ kind: 'leave', scope })
}
export const doLetGo = (scope: Scope, window: Window) => {
  if (take()) apply({ kind: 'let-go', scope, window })
}
/** Whoever waits for the batch and whoever watches the line hear of it in either order. */
export const doHelperIsLost = (batchFirst: boolean) => {
  if (state.orphan || falls >= 1 || !take()) return
  falls += 1
  const window = types?.window
  if (types !== null) types = { ...types, ours: false }
  const ended = () => {
    if (window !== undefined) apply({ kind: 'ended', window, how: 'lost', now })
  }
  if (batchFirst) ended()
  apply({ kind: 'helper-lost' })
  if (!batchFirst) ended()
}
/** Another takes over: it knows only what the disk says. What was on its way is refused as a write of the one before. */
export const doAnotherTakesOver = () => {
  if (falls >= 1 || !take()) return
  falls += 1
  if (types !== null) types = { ...types, ours: false }
  onTheWay = {}
  state = HOLD_START
}
export const doOrphanGoes = () => {
  if (!state.orphan || !take()) return
  if (types?.ours === false) types = null
  apply({ kind: 'orphan-gone' })
}

export const invWritesGoOneByOneAndNobodyLeavesWhileItTypes = () => bad === ''
export const invWhoeverTypesHasTheWindow = () =>
  types === null || !state.read || state.windows[types.window]?.owner === types.scope
export const invTheDiskKnewBeforeTheFirstKey = () =>
  types === null || disk[types.window] === types.scope
export const invNothingOnTheDiskIsForgotten = () =>
  !state.read ||
  (Object.keys(disk) as Window[]).every(
    window => window in onTheWay || state.windows[window]?.owner === disk[window],
  )
/** What nobody has and nothing is on its way for is on no disk either: else the next holder would keep others out of it. */
export const invWhatNobodyHasIsOnNoDisk = () =>
  !state.read ||
  (Object.keys(disk) as Window[]).every(
    window => window in onTheWay || state.windows[window] !== undefined,
  )
export const invWhatIsActedInWasLookedAt = () =>
  types === null || !types.ours || state.windows[types.window]?.seen === true

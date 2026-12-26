/** Which scope has which window. A window outlives whoever keeps this account, so it is also on a disk: written before the
 * first key goes to it, one write at a time, and read back by the next one who keeps it. */
type NotKnown = undefined
export type Hold = Readonly<{
  owner: string | null
  disk: string | null | NotKnown
  wire: Readonly<{ to: string | null }> | null
  seen: boolean
  busy: boolean
  going: boolean
  usedAt: number
}>
export type HoldState = Readonly<{
  read: boolean
  /** The helper of before may be typing still, and nobody hears what it does. */
  orphan: boolean
  windows: Readonly<Record<string, Hold>>
  leaving: readonly string[]
}>

type OfWindow<K extends string> = Readonly<{ kind: K; window: string }>
export type HoldEvent =
  | Readonly<{ kind: 'read'; rows: Readonly<Record<string, string>>; now: number }>
  | (OfWindow<'open'> & Readonly<{ scope: string; now: number; pastTheLimit: boolean }>)
  | OfWindow<'written' | 'not-written' | 'begun' | 'looked' | 'closed'>
  /** No key of the batch comes any more, or the helper is `lost` and nobody can say so. `unsure`: something was sent of
   * which nobody knows what became. */
  | (OfWindow<'ended'> & Readonly<{ how: 'sure' | 'unsure' | 'lost'; now: number }>)
  | Readonly<{ kind: 'leave'; scope: string }>
  | Readonly<{ kind: 'let-go'; scope: string; window: string }>
  | Readonly<{ kind: 'idle'; before: number; but: readonly string[] }>
  | Readonly<{ kind: 'helper-lost' | 'orphan-gone' | 'stopped' }>
  | Readonly<{ kind: 'unseen'; windows: readonly string[] }>

export type NoWindow = 'unread' | 'held' | 'full' | 'closed'
export type HoldEffect =
  | Readonly<{ do: 'write'; window: string; owner: string | null; again: boolean }>
  | Readonly<{ do: 'opened'; window: string }>
  | Readonly<{ do: 'refuse'; window: string; why: NoWindow }>
  | Readonly<{ do: 'left'; scope: string }>
type Step = Readonly<{ state: HoldState; effects: readonly HoldEffect[] }>

export const HOLD_START: HoldState = { read: false, orphan: true, windows: {}, leaving: [] }
export const WINDOWS_A_SCOPE = 16

const still = (state: HoldState): Step => ({ state, effects: [] })
const FREE = { owner: null, wire: null, seen: false, busy: false, going: false } as const
const refuse = (state: HoldState, window: string, why: NoWindow): Step => ({
  state,
  effects: [{ do: 'refuse', window, why }],
})
const put = (state: HoldState, window: string, hold: Hold | null): HoldState => {
  const { [window]: _, ...others } = state.windows
  return { ...state, windows: hold === null ? others : { ...others, [window]: hold } }
}
const of = (state: HoldState, scope: string) =>
  Object.entries(state.windows).filter(([, { owner }]) => owner === scope)

function kept(state: HoldState, window: string, hold: Hold, again = false): Step {
  if (hold.wire !== null) return still(put(state, window, hold))
  if (hold.disk === hold.owner) return still(put(state, window, hold.owner === null ? null : hold))
  return {
    state: put(state, window, { ...hold, wire: { to: hold.owner } }),
    effects: [{ do: 'write', window, owner: hold.owner, again }],
  }
}
function each(state: HoldState, windows: readonly string[], change: (hold: Hold) => Hold): Step {
  let step = still(state)
  for (const window of windows) {
    const { state: next, effects } = kept(step.state, window, change(step.state.windows[window]!))
    step = { state: next, effects: [...step.effects, ...effects] }
  }
  return step
}
const freed = (hold: Hold): Hold => ({ ...hold, owner: null, seen: false, going: false })

/** A scope has left once no key of it can come any more; until then its windows are not free for anybody else. */
function leavers(from: Step): Step {
  const going = Object.entries(from.state.windows).filter(([, one]) => one.going && !one.busy)
  const gone = from.state.orphan ? [] : going.map(([window]) => window)
  const { state, effects } = each(from.state, gone, freed)
  let step: Step = { state, effects: [...from.effects, ...effects] }
  for (const scope of state.leaving) {
    const mine = of(step.state, scope)
    if (mine.some(([, { busy, wire }]) => busy || wire !== null)) continue
    if (mine.length > 0 && step.state.orphan) continue
    const { state, effects } = each(
      step.state,
      mine.map(([window]) => window),
      freed,
    )
    step = {
      state: { ...state, leaving: state.leaving.filter(one => one !== scope) },
      effects: [...step.effects, ...effects, { do: 'left', scope }],
    }
  }
  return step
}

function open(
  state: HoldState,
  { window, scope, now, pastTheLimit }: Extract<HoldEvent, { kind: 'open' }>,
): Step {
  if (!state.read) return refuse(state, window, 'unread')
  if (state.leaving.includes(scope)) return refuse(state, window, 'closed')
  const hold = state.windows[window]
  if (hold !== undefined && hold.owner !== null && hold.owner !== scope)
    return refuse(state, window, 'held')
  if (!pastTheLimit && hold?.owner !== scope && of(state, scope).length >= WINDOWS_A_SCOPE)
    return refuse(state, window, 'full')
  const { state: next, effects } = kept(state, window, {
    ...(hold ?? { ...FREE, disk: null }),
    owner: scope,
    going: false,
    usedAt: now,
  })
  return { state: next, effects: [...effects, { do: 'opened', window }] }
}

function ofWindow(state: HoldState, hold: Hold, event: Extract<HoldEvent, { window: string }>) {
  const { window } = event
  switch (event.kind) {
    case 'written':
      return hold.wire === null
        ? still(state)
        : kept(state, window, { ...hold, disk: hold.wire.to, wire: null })
    case 'not-written':
      return hold.wire === null
        ? still(state)
        : kept(state, window, { ...hold, disk: undefined, wire: null }, true)
    case 'looked':
      return still(put(state, window, { ...hold, seen: hold.owner !== null }))
    case 'begun':
      return still(put(state, window, { ...hold, busy: true }))
    case 'ended':
      return still(
        put(event.how === 'lost' ? { ...state, orphan: true } : state, window, {
          ...hold,
          busy: false,
          seen: hold.seen && event.how === 'sure',
          usedAt: event.now,
        }),
      )
    case 'closed':
      return kept(state, window, { ...freed(hold), busy: false })
    case 'let-go':
      return still(
        hold.owner === event.scope ? put(state, window, { ...hold, going: true }) : state,
      )
    case 'open':
      return open(state, event)
  }
}

function read(state: HoldState, rows: Readonly<Record<string, string>>, now: number): Step {
  if (state.read) return still(state)
  const windows = Object.entries(rows).map(([window, owner]) => {
    const hold: Hold = { ...FREE, owner, disk: owner, usedAt: now }
    return [window, hold] as const
  })
  return leavers(still({ ...state, read: true, windows: Object.fromEntries(windows) }))
}

const unseen = (state: HoldState, only?: readonly string[]): HoldState['windows'] =>
  Object.fromEntries(
    Object.entries(state.windows)
      .filter(([window]) => only === undefined || only.includes(window))
      .map(([window, hold]) => [window, { ...hold, seen: false }]),
  )

function idle(state: HoldState, before: number, but: readonly string[]): Step {
  if (state.orphan) return still(state)
  const old = Object.entries(state.windows).filter(
    ([window, { owner, busy, wire, usedAt }]) =>
      owner !== null && !busy && wire === null && usedAt <= before && !but.includes(window),
  )
  return each(
    state,
    old.map(([window]) => window),
    freed,
  )
}

export function stepHold(state: HoldState, event: HoldEvent): Step {
  switch (event.kind) {
    case 'read':
      return read(state, event.rows, event.now)
    case 'leave': {
      const leaving = state.leaving.includes(event.scope)
        ? state.leaving
        : [...state.leaving, event.scope]
      return state.read ? leavers(still({ ...state, leaving })) : still({ ...state, leaving })
    }
    case 'idle':
      return idle(state, event.before, event.but)
    case 'orphan-gone':
      return leavers(still({ ...state, orphan: false }))
    case 'stopped':
      return still({ ...state, windows: unseen(state) })
    case 'unseen':
      return still({ ...state, windows: { ...state.windows, ...unseen(state, event.windows) } })
    case 'helper-lost': {
      const resting = Object.entries(unseen(state)).map(
        ([window, hold]) => [window, { ...hold, busy: false }] as const,
      )
      return still({ ...state, orphan: true, windows: Object.fromEntries(resting) })
    }
    case 'open':
      return open(state, event)
    default: {
      const hold = state.windows[event.window]
      return hold === undefined ? still(state) : leavers(ofWindow(state, hold, event))
    }
  }
}

export function mayAct(
  state: HoldState,
  window: string,
  scope: string,
): 'yes' | 'held' | 'closed' | 'look-first' | 'not-kept' {
  const hold = state.windows[window]
  if (hold?.owner === undefined || hold.owner === null || state.leaving.includes(scope))
    return 'closed'
  if (hold.owner !== scope) return 'held'
  if (hold.going) return 'closed'
  if (!hold.seen) return 'look-first'
  return hold.disk === scope && hold.wire === null && !state.orphan ? 'yes' : 'not-kept'
}
export const anyHeld = (state: HoldState): boolean =>
  Object.values(state.windows).some(({ owner }) => owner !== null)

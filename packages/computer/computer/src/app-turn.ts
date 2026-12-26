/** Whose keys an application takes. It has one keyboard, so one batch at a time has it, from its first key until the last
 * was taken; a dialog that a batch brought up keeps the application for the scope of that batch. */
export type Turn = Readonly<{ batch: number; scope: string }>
export type TurnState = Readonly<{
  /** `draining`: the batch is over, but not every key is known to be taken. `unclear`: nobody knows whether one is down. */
  at: 'free' | 'taken' | 'draining' | 'unclear'
  by: Turn | null
  dialog: string | null
  waiting: readonly Turn[]
}>

export type TurnEvent =
  /** `heldUp`: this scope has a dialog open in another application, so it must not wait for this one. */
  | Readonly<{ kind: 'come'; turn: Turn; heldUp: boolean }>
  | Readonly<{ kind: 'waited-long'; batch: number }>
  | Readonly<{ kind: 'over'; batch: number; dialog: boolean; keysTaken: boolean }>
  | Readonly<{ kind: 'gone'; scope: string }>
  | Readonly<{ kind: 'up' | 'stuck' | 'dialog-closed' }>

export type NoTurn = 'busy' | 'dialog' | 'unclear' | 'gone'
export type TurnEffect =
  | Readonly<{ do: 'start'; batch: number }>
  | Readonly<{ do: 'refuse'; batch: number; why: NoTurn }>
type Step = Readonly<{ state: TurnState; effects: readonly TurnEffect[] }>

export const TURN_START: TurnState = { at: 'free', by: null, dialog: null, waiting: [] }
/** What keeps the line short is how long anybody waits in it; this only bounds what is kept. */
export const TURNS_WAITING = 16

const still = (state: TurnState): Step => ({ state, effects: [] })
const refuse = (batch: number, why: NoTurn): TurnEffect => ({ do: 'refuse', batch, why })
const start = (state: TurnState, turn: Turn): Step => ({
  state: { ...state, at: 'taken', by: turn },
  effects: [{ do: 'start', batch: turn.batch }],
})

function next(state: TurnState): Step {
  const { dialog } = state
  const out = state.waiting.filter(({ scope }) => dialog !== null && dialog !== scope)
  const refused = out.map(({ batch }) => refuse(batch, 'dialog'))
  const left = state.waiting.filter(turn => !out.includes(turn))
  const [first, ...rest] = left
  if (state.at !== 'free' || first === undefined)
    return { state: { ...state, waiting: left }, effects: refused }
  const started = start({ ...state, waiting: rest }, first)
  return { ...started, effects: [...refused, ...started.effects] }
}

function come(state: TurnState, turn: Turn, heldUp: boolean): Step {
  const no = (why: NoTurn): Step => ({ state, effects: [refuse(turn.batch, why)] })
  if (state.at === 'unclear') return no('unclear')
  if (state.dialog !== null && state.dialog !== turn.scope) return no('dialog')
  if (state.at === 'free') return start(state, turn)
  if (heldUp || state.waiting.length >= TURNS_WAITING) return no('busy')
  return still({ ...state, waiting: [...state.waiting, turn] })
}

function over(state: TurnState, batch: number, dialog: boolean, keysTaken: boolean): Step {
  if (state.at !== 'taken' || state.by?.batch !== batch) return still(state)
  return next({
    ...state,
    at: keysTaken ? 'free' : 'draining',
    by: null,
    dialog: dialog ? state.by.scope : null,
  })
}

/** What the scope has under way ends by itself, through `over`. Its dialog stays up, for whoever has the window next. */
function gone(state: TurnState, scope: string): Step {
  const out = state.waiting.filter(turn => turn.scope === scope)
  const after = next({
    ...state,
    dialog: state.dialog === scope ? null : state.dialog,
    waiting: state.waiting.filter(turn => turn.scope !== scope),
  })
  return { ...after, effects: [...out.map(({ batch }) => refuse(batch, 'gone')), ...after.effects] }
}

/** Nobody can say what became of the keys. Those who wait are told now: it may take a person to clear it up. */
const stuck = (state: TurnState): Step => ({
  state: { at: 'unclear', by: null, dialog: null, waiting: [] },
  effects: state.waiting.map(({ batch }) => refuse(batch, 'unclear')),
})

export function stepTurn(state: TurnState, event: TurnEvent): Step {
  switch (event.kind) {
    case 'come':
      return come(state, event.turn, event.heldUp)
    case 'waited-long': {
      const waiting = state.waiting.filter(({ batch }) => batch !== event.batch)
      if (waiting.length === state.waiting.length) return still(state)
      return { state: { ...state, waiting }, effects: [refuse(event.batch, 'busy')] }
    }
    case 'over':
      return over(state, event.batch, event.dialog, event.keysTaken)
    case 'gone':
      return gone(state, event.scope)
    case 'dialog-closed':
      return next({ ...state, dialog: null })
    case 'stuck':
      return state.at === 'free' || state.at === 'unclear' ? still(state) : stuck(state)
    case 'up':
      return state.at === 'draining' || state.at === 'unclear'
        ? next({ ...state, at: 'free' })
        : still(state)
  }
}

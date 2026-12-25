import { AGENT_HOLD, barredHold, type Hold, type PersonHold } from './hold.ts'

export type WordKind = 'taken' | 'locked' | 'returned'
export type Word = Readonly<{ number: number; what: WordKind }>
/** `stopped`: the agent had stopped for the person before that, and hears of it from the card, if anybody waits for it. */
export type Reply = Readonly<{ token: string; did: 'done' | 'cannot'; stopped: boolean }>

export type Handover = Readonly<{
  hold: Hold
  outer: boolean
  /** Goes up whenever the agent is cut off or a word is owed: work that began under an earlier one never goes on. */
  turn: number
  owed: Word | null
  interrupted: boolean
  reply: Reply | null
  touchedAt: number
  returnAfterMs: number | null
  closing: Readonly<{ token: string; touched: boolean }> | null
  notBefore: number
}>

export type HandoverEvent =
  | Readonly<{ kind: 'take'; returnAfterMs: number | null; now: number }>
  | Readonly<{ kind: 'lock' | 'unlock' | 'touch' | 'due'; now: number }>
  | Readonly<{ kind: 'give-back'; did: Reply['did']; now: number }>
  | Readonly<{ kind: 'replied'; token: string; heard: boolean }>
  | Readonly<{ kind: 'ask'; token: string; returnAfterMs: number | null; now: number }>
  | Readonly<{ kind: 'wake'; token: string; answered: boolean; now: number }>
  | Readonly<{ kind: 'closed'; token: string; well: boolean; now: number; againMs: number }>
  | Readonly<{ kind: 'outer'; locked: boolean; now: number }>
  | Readonly<{ kind: 'heard'; number: number; interrupted: boolean }>
  | Readonly<{ kind: 'reread'; now: number }>
  | Readonly<{ kind: 'left'; now: number }>

export type HandoverEffect =
  | Readonly<{ do: 'cut' }>
  | Readonly<{ do: 'close'; token: string }>
  | Readonly<{ do: 'refuse'; why: 'asked-already' | 'not-yours' }>
export type HandoverStep = Readonly<{ state: Handover; effects: readonly HandoverEffect[] }>

export const handoverOf = (hold: Hold = AGENT_HOLD, now = 0): Handover => ({
  hold,
  outer: false,
  turn: 0,
  owed: null,
  interrupted: false,
  reply: null,
  touchedAt: now,
  returnAfterMs: null,
  closing: null,
  notBefore: now,
})

export const barred = ({ hold, outer }: Handover): boolean => outer || barredHold(hold)
export const inHand = (state: Handover, turn: number): boolean =>
  !barred(state) && state.turn === turn
export function dueAt({ hold, outer, returnAfterMs, closing, touchedAt, notBefore }: Handover) {
  if (hold.holder === 'agent' || hold.locked || outer || closing !== null) return null
  return returnAfterMs === null ? null : Math.max(touchedAt + returnAfterMs, notBefore)
}

const still = (state: Handover): HandoverStep => ({ state, effects: [] })
const refuse = (
  state: Handover,
  why: Extract<HandoverEffect, { do: 'refuse' }>['why'],
): HandoverStep => ({ state, effects: [{ do: 'refuse', why }] })
const say = (state: Handover, what: WordKind): Handover => ({
  ...state,
  turn: state.turn + 1,
  owed: { number: state.turn + 1, what },
  // It waits on, where it stopped before and never heard that it was over.
  interrupted: what === 'taken' && hadStopped(state),
})
/** One that may have stopped for the person is told that it may go on: not known to have heard counts. */
const hadStopped = ({ interrupted, owed }: Handover) => interrupted || owed !== null
const back = (state: Handover): Handover =>
  hadStopped(state) ? say(state, 'returned') : { ...state, turn: state.turn + 1 }
const HEARD = { owed: null, interrupted: false } as const
const person = (hold: Hold): PersonHold | undefined => (hold.holder === 'person' ? hold : undefined)
const kept = (hold: PersonHold): Hold => ({ ...hold, operating: true, why: 'person', token: null })

function take(state: Handover, returnAfterMs: number | null, now: number): HandoverStep {
  const { hold } = state
  const held = person(hold)
  const next = { ...state, returnAfterMs, touchedAt: now, closing: touched(state) }
  if (held !== undefined)
    return still({ ...next, hold: { ...held, operating: true, locked: false } })
  const mine: Hold = {
    ...AGENT_HOLD,
    holder: 'person',
    operating: true,
    why: 'person',
    token: null,
  }
  return { state: say({ ...next, hold: mine }, 'taken'), effects: [{ do: 'cut' }] }
}
const touched = ({ closing }: Handover) => closing && { ...closing, touched: true }

function lock(state: Handover): HandoverStep {
  if (state.hold.locked) return still(state)
  const next = { ...state, hold: { ...state.hold, locked: true } }
  return barred(state) ? still(next) : { state: say(next, 'locked'), effects: [{ do: 'cut' }] }
}
function unlock(state: Handover, now: number): HandoverStep {
  if (!state.hold.locked) return still(state)
  const isAgents = state.hold.holder === 'agent'
  return still({
    ...state,
    hold: { ...state.hold, locked: false },
    touchedAt: now,
    interrupted: !isAgents && state.interrupted,
  })
}

function giveBack(state: Handover, did: Reply['did']): HandoverStep {
  const held = person(state.hold)
  if (held === undefined) return still(state)
  const hold: Hold = { holder: 'agent', locked: held.locked && did === 'cannot' }
  const next = { ...state, hold, closing: null }
  if (held.token === null) return still(back(next))
  const reply = { token: held.token, did, stopped: hadStopped(state) }
  return still({ ...next, ...HEARD, turn: state.turn + 1, reply })
}
function replied(state: Handover, token: string, heard: boolean): HandoverStep {
  if (state.reply?.token !== token) return still(state)
  const next = { ...state, reply: null }
  // The one it was given for wakes with the answer; where nobody waits, it has to be told, but for what came since.
  const tells = !heard && state.reply.stopped && !barredHold(state.hold) && !hadStopped(state)
  return still(tells ? say(next, 'returned') : next)
}

function ask(
  state: Handover,
  token: string,
  returnAfterMs: number | null,
  now: number,
): HandoverStep {
  const held = person(state.hold)
  if (held !== undefined && held.token !== null) return refuse(state, 'asked-already')
  const hold: Hold = held
    ? { ...held, token }
    : { holder: 'person', locked: state.hold.locked, operating: false, why: 'card', token }
  const next = { ...state, hold, reply: null, returnAfterMs, touchedAt: now }
  if (barred(state)) return still(next)
  return { state: { ...next, turn: state.turn + 1 }, effects: [{ do: 'cut' }] }
}
function wake(state: Handover, token: string, answered: boolean, now: number): HandoverStep {
  const held = person(state.hold)
  if (held === undefined) return replied(state, token, true)
  if (held.token !== token) return refuse(state, 'not-yours')
  if (!answered) {
    if (held.operating || held.why === 'person')
      return still({ ...state, hold: kept(held), touchedAt: now, closing: null })
    if (held.locked) return refuse(state, 'not-yours')
  }
  const hold: Hold = { holder: 'agent', locked: held.locked }
  return still({
    ...state,
    hold,
    ...HEARD,
    turn: state.turn + 1,
    closing: null,
  })
}

function heard(state: Handover, number: number, interrupted: boolean): Handover {
  if (state.owed?.number !== number) return state
  const waits = state.owed.what !== 'returned' && (interrupted || state.interrupted)
  return { ...state, owed: null, interrupted: waits }
}

function due(state: Handover, now: number): HandoverStep {
  const at = dueAt(state)
  const held = person(state.hold)
  if (at === null || now < at || held === undefined) return still(state)
  const { token } = held
  if (token === null) return still(back({ ...state, hold: AGENT_HOLD }))
  return {
    state: { ...state, closing: { token, touched: false } },
    effects: [{ do: 'close', token }],
  }
}
/** The card is closed first; while it cannot be, or the person comes just then, it stays with them. */
function closed(
  state: Handover,
  { token, well, now, againMs }: Extract<HandoverEvent, { kind: 'closed' }>,
): HandoverStep {
  if (state.closing?.token !== token) return still(state)
  const next = { ...state, closing: null, notBefore: now + againMs }
  const held = person(state.hold)
  if (!well || held?.token !== token) return still(next)
  if (state.closing.touched) return still({ ...next, hold: kept(held) })
  if (state.outer || held.locked) return still(next)
  return still({ ...next, ...HEARD, hold: AGENT_HOLD, turn: state.turn + 1 })
}

export function stepHandover(state: Handover, event: HandoverEvent): HandoverStep {
  switch (event.kind) {
    case 'take':
      return take(state, event.returnAfterMs, event.now)
    case 'lock':
      return lock(state)
    case 'unlock':
      return unlock(state, event.now)
    case 'touch':
      return still({ ...state, touchedAt: event.now, closing: touched(state) })
    case 'give-back':
      return giveBack(state, event.did)
    case 'replied':
      return replied(state, event.token, event.heard)
    case 'ask':
      return ask(state, event.token, event.returnAfterMs, event.now)
    case 'wake':
      return wake(state, event.token, event.answered, event.now)
    case 'due':
      return due(state, event.now)
    case 'closed':
      return closed(state, event)
    case 'outer':
      return still({
        ...state,
        outer: event.locked,
        turn: event.locked && !barred(state) ? state.turn + 1 : state.turn,
        touchedAt: event.now,
      })
    case 'heard':
      return still(heard(state, event.number, event.interrupted))
    case 'left':
      return still({
        ...handoverOf({ ...AGENT_HOLD, locked: state.hold.locked }, event.now),
        outer: state.outer,
        turn: state.turn + 1,
      })
    case 'reread':
      return still({ ...state, touchedAt: event.now, closing: null, notBefore: event.now })
  }
}

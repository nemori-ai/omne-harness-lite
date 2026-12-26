import { expect, it } from 'vitest'
import {
  barred,
  handoverOf,
  stepHandover,
  type Handover,
  type HandoverEvent,
  type WordKind,
} from '../src/index.ts'

/** Every state there is, with a card that others answer and end and that is told of late: few enough to go to each. */
type Card = 'none' | 'waits' | 'answered' | 'dead'

let state: Handover = { ...handoverOf(), returnAfterMs: 1 }
/** The card itself, which others answer and end, and which is told of late. */
let card: Card = 'none'
let shut = false
/** The person pressed take over, and neither gave it back nor left it alone for long since. */
let pressed = false
let asleep = false
let bad = false
/** Which word is owed, and whether the agent stopped for a take over and still waits to hear that it is over. */
let word: WordKind | null = null
let waits = false

/** What decides no turn is left out: numbers that only go up, and which word or answer it is. */
const step = (event: HandoverEvent) => {
  const next = stepHandover(state, event)
  const { state: to, effects } = next
  if (barred(to) && !barred(state)) if (!effects.some(effect => effect.do === 'cut')) bad = true
  if (to.owed !== state.owed) word = to.owed?.what ?? null
  state = {
    ...to,
    turn: 0,
    notBefore: 0,
    owed: to.owed && { number: 0, what: 'taken' },
    reply: to.reply && { ...to.reply, did: 'done' },
  }
  return effects
}

const doTake = () => {
  step({ kind: 'take', returnAfterMs: 1, now: 0 })
  shut = false
  pressed = true
}
const doLock = () => {
  step({ kind: 'lock', now: 0 })
  shut = true
}
const doUnlock = () => {
  step({ kind: 'unlock', now: 0 })
  shut = false
}
const doGiveBack = (did: 'done' | 'cannot') => {
  const was = state.hold.holder
  step({ kind: 'give-back', did, now: 0 })
  if (was === 'agent') return
  if (did === 'done') shut = false
  pressed = false
}
const doTouch = () => {
  step({ kind: 'touch', now: 0 })
}

const doAsk = () => {
  if (asleep || state.reply !== null || card === 'waits') return
  const effects = step({ kind: 'ask', token: 'c', returnAfterMs: 1, now: 0 })
  if (effects.some(effect => effect.do === 'refuse')) return
  card = 'waits'
  asleep = true
  waits = false
}
/** Answered where the card is shown, and not beside the thing itself. */
const doAnswerCard = () => {
  if (card === 'waits') card = 'answered'
}
const doEndCard = () => {
  if (card === 'waits') card = 'dead'
}
const doDeliverReply = () => {
  if (state.reply === null) return
  if (card === 'waits') card = 'answered'
  step({ kind: 'replied', token: 'c', heard: card === 'answered' })
}
const doWake = () => {
  if (!asleep || (card !== 'answered' && card !== 'dead')) return
  const lies = state.hold.holder === 'person' && !pressed
  step({ kind: 'wake', token: 'c', answered: card === 'answered', now: 0 })
  if (state.hold.holder === 'agent' && card === 'answered') pressed = false
  if (state.hold.holder === 'agent' && card === 'dead' && !lies && pressed) bad = true
  asleep = false
  waits = false
}
const doDue = () => {
  step({ kind: 'due', now: 9 })
  if (state.hold.holder === 'agent') pressed = false
}
const doClosed = (well: 0 | 1) => {
  if (state.closing === null) return
  const { touched } = state.closing
  if (well === 1 && card === 'waits') card = 'dead'
  step({ kind: 'closed', token: 'c', well: well === 1, now: 0, againMs: 0 })
  if (state.hold.holder !== 'agent') return
  if (touched) bad = true
  pressed = false
}
/** Its call ends with it, and so does its card. */
const doLeft = () => {
  step({ kind: 'left', now: 0 })
  if (card === 'waits') card = 'dead'
  pressed = false
  asleep = false
  waits = false
}
const doHeard = (interrupted: 0 | 1) => {
  if (state.owed === null) return
  // One that hears of a lock knows better than to wait: that it is off is told to nobody.
  if (word !== 'taken') waits = false
  if (word === 'taken' && interrupted === 1) waits = true
  step({ kind: 'heard', number: 0, interrupted: interrupted === 1 })
}

const ACTIONS: Readonly<Record<string, () => void>> = {
  take: doTake,
  lock: doLock,
  unlock: doUnlock,
  'give back': () => doGiveBack('done'),
  cannot: () => doGiveBack('cannot'),
  touch: doTouch,
  ask: doAsk,
  'answer the card': doAnswerCard,
  'end the card': doEndCard,
  'deliver the reply': doDeliverReply,
  wake: doWake,
  due: doDue,
  'the card is closed': () => doClosed(1),
  'the card is not closed': () => doClosed(0),
  'its agent leaves': doLeft,
  'heard and stopped': () => doHeard(1),
  'heard and went on': () => doHeard(0),
}
const holds: Readonly<Record<string, () => boolean>> = {
  'each turn is as meant': () => !bad,
  'only the person takes a lock off': () => state.hold.locked === shut,
  'it stays with whoever pressed take over': () => !pressed || state.hold.holder === 'person',
  'nobody waits for a word that never comes': () =>
    !waits ||
    asleep ||
    state.hold.holder === 'person' ||
    state.owed !== null ||
    state.reply !== null,
  'only what the person has is asked back': () =>
    state.closing === null || state.hold.holder === 'person',
}

it('keeps what it promises in every state there is', () => {
  const now = () => JSON.stringify([state, card, shut, pressed, asleep, bad, word, waits])
  const go = (to: string) =>
    void ([state, card, shut, pressed, asleep, bad, word, waits] = JSON.parse(to))
  const first = now()
  const ways = new Map<string, readonly string[]>([[first, []]])
  for (const [at, way] of ways)
    for (const [name, action] of Object.entries(ACTIONS)) {
      go(at)
      action()
      if (ways.has(now())) continue
      const longer = [...way, name]
      ways.set(now(), longer)
      for (const [what, so] of Object.entries(holds))
        expect(so(), `${what}: ${longer.join(', ')}`).toBe(true)
    }
  go(first)
  expect(ways.size).toBeGreaterThan(400)
})

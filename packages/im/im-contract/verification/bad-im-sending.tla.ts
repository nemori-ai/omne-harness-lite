import type { Exchange } from '../src/exchange.ts'
import { clearToSend, sendStep, type SendEvent, type SendState } from '../src/sending.ts'
import { stepOf } from '../src/step.ts'

/** One message on its way out, on the decisions of the source: a colleague speaks and the person takes over at any moment, the platform takes it or not and answers or not, asks to wait, and our process falls. It goes out once at most, and never after what makes it void. */
const FIRST: Exchange = {
  id: 'e',
  account: 'a',
  place: { id: 'g', name: 'g', kind: 'group' },
  with: null,
  topic: null,
  state: 'talking',
  why: null,
  home: { kind: 'work', session: 's' },
  heard: 0,
  given: 0,
  batch: null,
  answered: 0,
  handing: null,
  noted: false,
  outsiders: false,
  onlyDrafts: false,
  introduced: false,
  sentAt: [],
  lastAt: '',
  version: 1,
}
const LOOKS = 2

let ex: Exchange = FIRST
let state: SendState | null = null
let unseen = false
/** What the platform has of it, which nobody of ours can see. */
let taken = 0
/** It was given, and what became of it has not come back. */
let away = false
let looks = LOOKS
let falls = 0
let told = false
let wasQuiet = true
let wasFresh = true

function moves(event: SendEvent): boolean {
  const step = sendStep(state, event)
  state = step.state
  if (step.act === 'tell') told = true
  if (step.act === 'give') {
    away = true
    wasQuiet = wasQuiet && ex.state === 'talking'
    wasFresh = wasFresh && !unseen
  }
  return step.act === 'give'
}

/** The call gives it, comes again with the same id, or its time to wait has passed. */
export const doGives = () => {
  if (away && state !== 'sending' && state !== 'unknown') return
  const clear = clearToSend(ex, { session: 's', unseen, now: '2027-01-01T00:00:00Z', hourly: 20 })
  moves({ kind: 'give', clear })
}
export const doPlatform = (how: 'sent' | 'refused' | 'too-soon' | 'taken-unheard' | 'lost') => {
  if (!away) return
  away = false
  if (how === 'sent' || how === 'taken-unheard') taken += 1
  const answer = {
    sent: { kind: 'sent', id: 'm', place: 'g', topic: null },
    refused: { kind: 'refused', reason: '', gone: false },
    'too-soon': { kind: 'too-soon', afterMs: 1 },
    'taken-unheard': { kind: 'unknown', reason: '' },
    lost: { kind: 'unknown', reason: '' },
  } as const
  moves({ kind: 'answered', answer: answer[how] })
}
export const doFalls = (took: 0 | 1) => {
  if (falls === 1) return
  falls = 1
  if (away) taken += took
  away = false
  // Broken on purpose: what may have gone before the fall is given once more.
  if (state === 'sending') state = null
}
export const doLooks = () => {
  if (state !== 'unknown' || away || looks === 0) return
  looks -= 1
  const answer =
    taken > 0 ? { kind: 'found', id: 'm', place: 'g', topic: null } : { kind: 'not-there' }
  moves({ kind: 'found', answer: answer as { kind: 'not-there' }, looksLeft: looks })
}
export const doSpeaks = () => {
  unseen = true
}
export const doTakesOver = () => {
  const step = stepOf(ex, { kind: 'take-over' })
  if (step.kind === 'to') ex = step.next
}
export const doHandsBack = () => {
  const step = stepOf(ex, { kind: 'hand-back', brief: false, gone: true })
  if (step.kind === 'to') ex = step.next
}

export const invOnceOnly = () => taken <= 1
export const invQuietOnceTakenOver = () => wasQuiet
export const invNeverBehind = () => wasFresh
/** Nobody is left not knowing: what cannot be told to the end was said to the person. */
export const invTheUnsureIsTold = () => state !== 'unsure' || told
/** What is called sent is there. */
export const invSentIsThere = () => state !== 'sent' || taken === 1

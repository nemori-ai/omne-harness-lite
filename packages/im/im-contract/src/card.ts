import type { ImAbout } from './provider.ts'
import { UNREACHABLE, type SendAnswer } from './sending.ts'

export type CardButton = Readonly<{ value: string; label: string; isMain: boolean }>
export type CardFace = Readonly<{ text: string; buttons: readonly CardButton[] }>

const BUTTONS = 5
const LABEL = 75
export const fitsIn = ({ text, buttons }: CardFace, { buttons: has, maxChars }: ImAbout): boolean =>
  has &&
  [...text].length <= maxChars &&
  buttons.length > 0 &&
  buttons.length <= BUTTONS &&
  buttons.every(({ label }) => label !== '' && [...label].length <= LABEL)

/** One card as it was put before the person. `putting`: written down, and nobody knows yet that it is there. `owed`: it is known that it did not go, and it goes when it can. `unsure`: it may be there, it is not put again, and a press on it still counts. `ended`: nothing is asked there any more. */
export type ShownState = 'owed' | 'putting' | 'shown' | 'unsure' | 'ended'
export type ShownEvent = 'goes' | 'not-gone' | 'sent' | 'refused' | 'unknown' | 'fell' | 'closed'
export type ShownStep = Readonly<{
  state: ShownState
  /** `look`: it is looked for by its mark. `wipe`: its buttons are taken away where it is. */
  does: 'look' | 'wipe' | null
}>

const stays = (state: ShownState): ShownStep => ({ state, does: null })
/** Every state meets every event. Only from `owed`, where nothing went, does one go again: a card is there once. */
export function shownStep(state: ShownState, event: ShownEvent): ShownStep {
  if (state === 'ended') return stays(state)
  const isOpen = state === 'putting' || state === 'owed'
  switch (event) {
    case 'goes':
      return stays(state === 'owed' ? 'putting' : state)
    case 'not-gone':
      return stays(isOpen ? 'owed' : state)
    case 'closed':
      return { state: 'ended', does: state === 'shown' ? 'wipe' : null }
    case 'sent':
      return stays('shown')
    case 'refused':
      return stays(isOpen ? 'ended' : state)
    case 'unknown':
      return stays(isOpen ? 'unsure' : state)
    case 'fell':
      return state === 'putting' ? { state: 'unsure', does: 'look' } : stays(state)
  }
}

/** What an answer of the platform is to a card. One that was told to wait, or that nobody could be reached for, never went. */
export const shownEventOf = (answer: SendAnswer): ShownEvent =>
  answer.kind === 'too-soon' || (answer.kind === 'refused' && answer.reason === UNREACHABLE)
    ? 'not-gone'
    : answer.kind

/** What a button carries: which putting of a card, and which answer. Nothing of the card itself is in it. */
export const pressValue = (mark: string, answer: string): string => `${mark}:${answer}`
export function pressOf(value: string): Readonly<{ mark: string; answer: string }> | null {
  const at = value.indexOf(':')
  return at <= 0 || at === value.length - 1
    ? null
    : { mark: value.slice(0, at), answer: value.slice(at + 1) }
}

/** Somebody pressed a button. Who it was is said by the platform; whether that is the person is not. */
export type Press = Readonly<{
  from: string
  place: Readonly<{ id: string; kind: 'group' | 'private' }>
  on: string
  value: string
}>

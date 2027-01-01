import type { ImAbout } from './provider.ts'

export type CardButton = Readonly<{ value: string; label: string; isMain: boolean }>
export type CardFace = Readonly<{ text: string; buttons: readonly CardButton[] }>

const BUTTONS = 5
const LABEL = 75
/** Whether a card can be answered there: whoever presses has all of it before their eyes. */
export const fitsIn = ({ text, buttons }: CardFace, { buttons: has, maxChars }: ImAbout): boolean =>
  has &&
  [...text].length <= maxChars &&
  buttons.length > 0 &&
  buttons.length <= BUTTONS &&
  buttons.every(({ label }) => label !== '' && [...label].length <= LABEL)

/** One card as it was put before the person. `putting`: written down, and nobody knows yet that it is there. `unsure`: it may be there, it is not put again, and a press on it still counts. `ended`: nothing is asked there any more. */
export type ShownState = 'putting' | 'shown' | 'unsure' | 'ended'
export type ShownEvent = 'sent' | 'refused' | 'unknown' | 'fell' | 'closed'
export type ShownStep = Readonly<{
  state: ShownState
  /** `look`: it is looked for by its mark. `wipe`: its buttons are taken away where it is. */
  does: 'look' | 'wipe' | null
}>

const stays = (state: ShownState): ShownStep => ({ state, does: null })
/** Every state meets every event. Nothing leads back to `putting`, so a card is put once. */
export function shownStep(state: ShownState, event: ShownEvent): ShownStep {
  if (state === 'ended') return stays(state)
  switch (event) {
    case 'closed':
      return { state: 'ended', does: state === 'shown' ? 'wipe' : null }
    case 'sent':
      return stays('shown')
    case 'refused':
      return stays(state === 'putting' ? 'ended' : state)
    case 'unknown':
      return stays(state === 'putting' ? 'unsure' : state)
    case 'fell':
      return state === 'putting' ? { state: 'unsure', does: 'look' } : stays(state)
  }
}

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

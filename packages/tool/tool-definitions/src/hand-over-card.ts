import type { ToolDecision } from '@omne-harness/tool-contract'
import { answersOf } from './ask-result.ts'

const GIVE_BACK = 'o1'
const CANNOT = 'o2'
/** The answers of a card that hands something to a person, as whoever gives it back answers it. */
export const HANDED_BACK = Object.freeze({ done: GIVE_BACK, cannot: CANNOT })

/** Whether the card a thing was handed over with still waits for its person. */
export type CardWaits = 'yes' | 'no' | 'unknown'

/** `thing`: what was handed over, as the person knows it, such as this window. */
export const handOverOptions = (thing: string) => [
  { id: GIVE_BACK, label: '交回', description: `我做完了，把${thing}还给 agent。` },
  { id: CANNOT, label: '做不了', description: '这件事我做不了，agent 要换个办法。' },
]

/** So much of a text that others wrote as a card takes in one place: no card comes of one that is empty or too long. */
export const onCard = (text: string, most: number, none: string): string =>
  text === '' ? none : [...text.toWellFormed()].slice(0, most).join('')

export const waitsForPerson = (ms: number | null, thing: string): string =>
  ms === null
    ? '不处理，它会一直等你。'
    : `${String(ms / 60_000)} 分钟没人动${thing}，它就不等了，自己另想办法。`

/** What the person answered, in words for the agent. */
export function handedBackText(response: ToolDecision<unknown>, thing: string): string {
  if (response.kind === 'declined') return 'the person declined to reply'
  const answer = answersOf(response, 1)?.[0]
  if (answer?.kind === 'text') return `the person wrote: ${JSON.stringify(answer.text)}`
  if (answer?.kind !== 'selection') return 'the person did not answer'
  if (answer.optionId === GIVE_BACK) return `the person gave the ${thing} back`
  return answer.optionId === CANNOT
    ? 'the person cannot do it; find another way'
    : 'the person did not answer'
}

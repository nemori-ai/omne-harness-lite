import { fitsIn, pressValue, type CardFace, type ImAbout } from '@omne-harness/im-contract'
import type { CardEnd, WaitingCard } from './ports.ts'

const REMINDER: CardFace = { text: '有一件事要你在应用里定。', buttons: [] }

/** What a waiting card shows on a platform: all of it with its buttons, or no more than that something waits. */
export function faceOf(card: WaitingCard, mark: string, about: ImAbout): CardFace {
  if (card.words === null) return REMINDER
  const buttons = card.options.map(({ id, label, isMain }) => ({
    value: pressValue(mark, id),
    label,
    isMain,
  }))
  const face = { text: card.words, buttons }
  return fitsIn(face, about) ? face : REMINDER
}

export const VOID = '这张作废了：稿子换了，或者事情已经过去。'
const LET_GO = '已经解绑，这里不再收答复。'
/** The same card once nothing is asked there any more: what was said stays, and how it ended. */
export function endedFace(text: string, end: CardEnd | 'let-go'): CardFace {
  const how = end === 'let-go' ? LET_GO : end.kind === 'void' ? VOID : `定了：${end.said}`
  return { text: `${text}\n\n—— ${how}`, buttons: [] }
}

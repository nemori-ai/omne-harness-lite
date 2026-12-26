import type { Plain } from '../model/plain.ts'
import { readWords } from '../model/kept-words.ts'
import { withoutQuote, type Words } from '../model/words.ts'

const TYPE = 'application/x-omne-words'

/** Any page can put words of this type on a clipboard: a passage nobody can check comes along only as it was taken here. */
const taken = { copied: '', dragged: '' }
type By = keyof typeof taken
export const DRAGGED: By = 'dragged'

/** Elsewhere it is the words as they show; here the things pointed at in them come along. */
export function carry(data: DataTransfer, { text, chips }: Words, by: By = 'copied'): void {
  data.setData('text/plain', text)
  if (chips.length === 0) return
  taken[by] = JSON.stringify(chips)
  data.setData(TYPE, taken[by])
}

export function carriedIn(data: DataTransfer, by: By = 'copied'): Words | null {
  const chips = data.getData(TYPE)
  if (chips === '') return null
  try {
    const words = readWords(data.getData('text/plain'), JSON.parse(chips) as Plain)
    return chips === taken[by] ? words : unquoted(words)
  } catch {
    return null
  }
}

const unquoted = ({ text, chips }: Words): Words => ({
  text,
  chips: chips.map(chip => ({ ...chip, pointed: withoutQuote(chip.pointed) })),
})

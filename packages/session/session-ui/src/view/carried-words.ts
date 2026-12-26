import type { Plain } from '../model/plain.ts'
import { readWords } from '../model/kept-words.ts'
import type { Words } from '../model/words.ts'

const TYPE = 'application/x-omne-words'

/** Elsewhere it is the words as they show; here the things pointed at in them come along. */
export function carry(data: DataTransfer, { text, chips }: Words): void {
  data.setData('text/plain', text)
  if (chips.length > 0) data.setData(TYPE, JSON.stringify(chips))
}

export function carriedIn(data: DataTransfer): Words | null {
  const chips = data.getData(TYPE)
  if (chips === '') return null
  try {
    return readWords(data.getData('text/plain'), JSON.parse(chips) as Plain)
  } catch {
    return null
  }
}

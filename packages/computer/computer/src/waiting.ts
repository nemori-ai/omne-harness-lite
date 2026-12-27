import type { ActStep } from '@omne-harness/computer-contract'
import type { Sight } from './changes.ts'
import { plain, wordsOf } from './telling.ts'

export type WaitStep = Extract<ActStep, { do: 'wait' }>
/** How light each part of a window is, in as many rows as columns: enough to see that something moves, and nothing to read. */
export type Glance = readonly number[]

/** A caret that blinks, or a mark no larger than one, changes a cell or two; whatever loads or moves changes more. */
const CELLS_THAT_BLINK = 2
const LIGHTER_BY = 10
export const isSameGlance = (one: Glance, other: Glance): boolean =>
  one.length === other.length &&
  one.filter((light, at) => Math.abs(light - other[at]!) > LIGHTER_BY).length <= CELLS_THAT_BLINK

/** Whether these words stand in the window, or in the title of one of its application. */
export function says({ elements, windows }: Sight, text: string): boolean {
  const wanted = plain(text)
  const named = elements.map(one => wordsOf({ ref: one.id, ...one }))
  return [...named, ...windows.map(({ title }) => title)].some(words =>
    plain(words).includes(wanted),
  )
}

/** Since when nothing moved, told look by look. `restless`: what changes by itself, like a clock. */
export class Stillness {
  private last: Readonly<{ words: string; glance: Glance }> | undefined
  private since = 0
  private readonly restless: ReadonlySet<string>
  constructor(restless: ReadonlySet<string>) {
    this.restless = restless
  }
  lasts(sight: Sight, glance: Glance, now: number): number {
    const steady = sight.elements.filter(({ id }) => !this.restless.has(id))
    const words = JSON.stringify([steady, sight.windows.map(({ id, title }) => [id, title])])
    const isSame = this.last?.words === words && isSameGlance(this.last.glance, glance)
    if (!isSame) [this.last, this.since] = [{ words, glance }, now]
    return now - this.since
  }
}

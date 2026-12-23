import type { BrowserInput } from '@omne-harness/browser-protocol'

type Batch = readonly BrowserInput[]
export type Used = 'done' | 'refused' | 'unknown'
export type Use = (number: number, inputs: Batch) => Promise<Used>

/** As many as one request carries. */
const MOST = 64
const TRIES = 3

type Wheel = Extract<BrowserInput, { act: 'wheel' }>
const across = (from: Wheel, to: Wheel, less: 'up' | 'left', more: 'down' | 'right') =>
  (from[more] ?? 0) - (from[less] ?? 0) + (to[more] ?? 0) - (to[less] ?? 0)

/** The last input with one more, where the two say no more than one does: the last place, the whole way turned. */
function joined(last: BrowserInput | undefined, next: BrowserInput): BrowserInput | undefined {
  if (last?.act === 'move' && next.act === 'move') return next
  if (last?.act === 'compose' && next.act === 'compose') return next
  if (last?.act !== 'wheel' || next.act !== 'wheel') return undefined
  if (String(last.held) !== String(next.held)) return undefined
  const down = across(last, next, 'up', 'down')
  const right = across(last, next, 'left', 'right')
  const { up: _up, down: _down, left: _left, right: _right, ...where } = next
  return {
    ...where,
    ...(down < 0 ? { up: -down } : { down }),
    ...(right < 0 ? { left: -right } : { right }),
  }
}

/** Sends what the person does in the order they did it, one batch at a time: what comes while one is on its way goes
 *  together in the next. A batch nobody knows the fate of goes again under its number, so it is done once. */
export class Hand {
  #waiting: BrowserInput[] = []
  #sending = false
  #number = 0
  readonly #use: Use
  readonly #lost: () => void

  /** `lost` hears that some of what the person did is not known to have arrived. */
  constructor(use: Use, lost: () => void) {
    this.#use = use
    this.#lost = lost
  }

  do(input: BrowserInput): void {
    const both = joined(this.#waiting.at(-1), input)
    if (both === undefined) this.#waiting.push(input)
    else this.#waiting[this.#waiting.length - 1] = both
    if (!this.#sending) void this.#send()
  }

  /** What waits is not sent: the page is not the person's any more. */
  drop(): void {
    this.#waiting = []
  }

  async #send(): Promise<void> {
    this.#sending = true
    while (this.#waiting.length > 0) {
      const batch = this.#waiting.splice(0, MOST)
      this.#number += 1
      const used = await this.#settled(this.#number, batch)
      if (used === 'done') continue
      this.drop()
      if (used === 'unknown') this.#lost()
    }
    this.#sending = false
  }

  async #settled(number: number, batch: Batch): Promise<Used> {
    for (let left = TRIES; left > 0; left -= 1) {
      const used = await this.#use(number, batch).catch(() => 'unknown' as const)
      if (used !== 'unknown') return used
    }
    return 'unknown'
  }
}

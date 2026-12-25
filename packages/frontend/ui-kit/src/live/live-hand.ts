import type { LiveInput } from './live-input.ts'

export type Used = 'done' | 'refused' | 'unknown'
type Act = Readonly<{ act: string }>
type Wheel = Extract<LiveInput, { act: 'wheel' }>

const MOST = 64
const TRIES = 3

const across = (from: Wheel, to: Wheel, less: 'up' | 'left', more: 'down' | 'right') =>
  (from[more] ?? 0) - (from[less] ?? 0) + (to[more] ?? 0) - (to[less] ?? 0)

function joined(last: LiveInput | undefined, next: LiveInput): LiveInput | undefined {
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

export class LiveHand<T extends Act = LiveInput> {
  #waiting: T[] = []
  #sending = false
  #number = 0
  readonly #use: (number: number, inputs: readonly T[]) => Promise<Used>
  readonly #lost: () => void

  constructor(use: (number: number, inputs: readonly T[]) => Promise<Used>, lost: () => void) {
    this.#use = use
    this.#lost = lost
  }

  do(input: T): void {
    const last = this.#waiting.at(-1) as LiveInput | undefined
    const both = joined(last, input as Act as LiveInput)
    if (both === undefined) this.#waiting.push(input)
    else this.#waiting[this.#waiting.length - 1] = both as Act as T
    if (!this.#sending) void this.#send()
  }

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

  async #settled(number: number, batch: readonly T[]): Promise<Used> {
    for (let left = TRIES; left > 0; left -= 1) {
      const used = await this.#use(number, batch).catch(() => 'unknown' as const)
      if (used !== 'unknown') return used
    }
    return 'unknown'
  }
}

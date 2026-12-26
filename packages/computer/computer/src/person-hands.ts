import { heardWith, operable, type HeardBatch } from '@omne-harness/handover'
import type { PersonBatch, PersonUse } from '@omne-harness/computer-contract'
import type { DesktopEyes } from './eyes.ts'
import type { DesktopHands } from './hands.ts'
import { seenNow } from './seen-window.ts'
import type { Sides } from './sides.ts'

type Came = PersonUse | 'gone'
type Place = {
  /** What the eyes call it, from the first thing done in it until it is given back. */
  id: string | undefined
  heard: readonly HeardBatch[]
  last: (HeardBatch & Readonly<{ came: Promise<Came> }>) | undefined
}
type Parts = Readonly<{
  eyes: Pick<DesktopEyes, 'windows' | 'mayBeThere'>
  hands: Pick<DesktopHands, 'use' | 'leaves'>
  sides: Pick<Sides, 'of' | 'rested'>
}>

/** What the person does in the pictures of the windows they have: with the hands the agents have, never with their own
 *  pointer and keyboard. */
export class PersonHands {
  private readonly parts: Parts
  private readonly places = new Map<string, Place>()

  constructor(parts: Parts) {
    this.parts = parts
  }

  async use(window: string, { by, number, inputs }: PersonBatch): Promise<Came> {
    if (!this.has(window)) return 'not-operating'
    const place = this.places.get(window) ?? { id: undefined, heard: [], last: undefined }
    this.places.set(window, place)
    const heard = heardWith(place.heard, { by, number })
    if (heard === undefined) {
      const { last } = place
      return last?.by === by && last.number === number ? last.came : 'done'
    }
    place.heard = heard
    const came = this.does(window, place, inputs)
    place.last = { by, number, came }
    return came
  }
  changed(): void {
    for (const [window, place] of this.places) {
      if (place.id === undefined || this.has(window)) continue
      void this.parts.hands.leaves(place.id).catch(() => undefined)
      place.id = undefined
    }
  }
  closed(window: string): void {
    this.places.delete(window)
  }

  private has(window: string): boolean {
    const side = this.parts.sides.of(window)
    return side !== undefined && !side.outer && operable(side.hold)
  }
  private async does(window: string, place: Place, inputs: PersonBatch['inputs']): Promise<Came> {
    const { eyes, hands, sides } = this.parts
    // The last key of the agent goes by first.
    await sides.rested(window)
    const seen = place.id ?? (await seenNow(eyes, window))
    if (seen === 'gone') return 'gone'
    if (seen === 'unsure') return 'not-taken'
    if (!this.has(window)) return 'not-operating'
    place.id = typeof seen === 'string' ? seen : seen.id
    const came = await hands.use(place.id, inputs)
    if (came !== 'gone') return came
    place.id = undefined
    // Its name went with the helper that gave it, or the window is gone.
    return (await seenNow(eyes, window)) === 'gone' ? 'gone' : 'not-taken'
  }
}

import type { DesktopEyes } from './eyes.ts'
import { keyOf, seenNow } from './seen-window.ts'
import type { Timers } from './timers.ts'

const LOOK_MS = 10_000

type Parts = Readonly<{
  eyes: Pick<DesktopEyes, 'windows' | 'mayBeThere' | 'whereabouts'>
  timers: Timers
  /** The windows the person has now. */
  windows: () => readonly string[]
  touched: (window: string) => void
  closed: (window: string) => void
}>

/** What becomes of the windows the person has while no agent asks: the one they are at work in, and those they closed.
 *  It looks now and then, and only while they have one. */
export class WithPerson {
  private readonly parts: Parts
  private next: (() => void) | undefined
  private looking = false
  private over = false

  constructor(parts: Parts) {
    this.parts = parts
  }

  changed(): void {
    if (this.over || this.looking || this.next !== undefined) return
    if (this.parts.windows().length > 0)
      this.next = this.parts.timers.after(LOOK_MS, () => void this.look())
  }
  end(): void {
    this.over = true
    this.next?.()
  }

  private async look(): Promise<void> {
    this.next = undefined
    this.looking = true
    const { eyes, windows, touched, closed } = this.parts
    // Null: no window is in front. `idleMs`: for how long the person has touched nothing.
    const at = await eyes.whereabouts().catch(() => null)
    const inside = at === null || at.idleMs > LOOK_MS ? undefined : keyOf(at.run, at)
    for (const window of windows()) {
      const seen = await seenNow(eyes, window)
      if (this.over) return
      if (seen === 'gone') closed(window)
      else if (window === inside) touched(window)
    }
    this.looking = false
    this.changed()
  }
}

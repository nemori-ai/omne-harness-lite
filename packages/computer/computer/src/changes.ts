import type { Proof } from '@omne-harness/computer-contract'
import type { SeenElement, SeenWindow } from './eyes.ts'

export type Sight = Readonly<{
  elements: readonly SeenElement[]
  windows: readonly SeenWindow[]
  /** False: the look was cut short, and what is not in it may be there. */
  complete: boolean
}>

const facts = ({ role, name, value, states }: SeenElement) =>
  JSON.stringify([role, name, value, states])
const byId = (elements: readonly SeenElement[]) => new Map(elements.map(one => [one.id, one]))
/** Where the keyboard is says nothing of what an application did with the input: it goes there on being told to. */
const withoutFocus = (one: SeenElement): SeenElement => ({
  ...one,
  states: one.states.filter(state => state !== 'focused'),
})

export type Difference = Readonly<{
  appeared: readonly SeenElement[]
  changed: readonly SeenElement[]
  gone: readonly string[]
  windows: readonly SeenWindow[]
  windowsGone: number
}>

export function difference(before: Sight, after: Sight): Difference {
  const [old, now] = [byId(before.elements), byId(after.elements)]
  const had = new Set(before.windows.map(({ id }) => id))
  const has = new Set(after.windows.map(({ id }) => id))
  return {
    appeared: after.elements.filter(({ id }) => !old.has(id)),
    changed: after.elements.filter(one => {
      const was = old.get(one.id)
      return was !== undefined && facts(withoutFocus(was)) !== facts(withoutFocus(one))
    }),
    gone: before.elements.flatMap(({ id }) => (now.has(id) ? [] : [id])),
    windows: after.windows.filter(({ id }) => !had.has(id)),
    windowsGone: before.windows.filter(({ id }) => !has.has(id)).length,
  }
}

/** What came while a pointer rested goes when it does: that it is gone says nothing of the step that took the pointer away. */
export class Rested {
  private before: ReadonlySet<string> | undefined
  private brought: ReadonlySet<string> = new Set()

  begins({ elements }: Sight, isRest: boolean): void {
    const [before, now] = [this.before, elements.map(({ id }) => id)]
    this.brought = new Set(
      now.filter(id => this.brought.has(id) || (before !== undefined && !before.has(id))),
    )
    this.before = isRest ? new Set(now) : undefined
  }
  without(gone: readonly string[]): readonly string[] {
    return gone.filter(id => !this.brought.has(id))
  }
}

/** What the application did of its own accord after a step at this element; null when nothing of the kind is seen. What we
 * wrote into the element is not of its own accord. */
export function proofOf(seen: Difference, at: string | null, wrote: boolean): Proof | null {
  if (seen.windows.length > 0 || seen.windowsGone > 0) return 'window'
  if (!wrote && seen.changed.some(({ id }) => id === at)) return 'itself'
  const elsewhere = seen.changed.some(({ id }) => id !== at) || seen.appeared.length > 0
  return elsewhere || seen.gone.length > 0 ? 'elsewhere' : null
}

/** Where the keyboard went at a key or a press, when it was somewhere before: in a window that only just got it, something has
 * it that did nothing. */
export function wentTo(before: Sight, after: Sight): SeenElement | undefined {
  const at = ({ elements }: Sight) => elements.findLast(one => one.states.includes('focused'))
  const [was, now] = [at(before), at(after)]
  return was === undefined || was.id === now?.id ? undefined : now
}

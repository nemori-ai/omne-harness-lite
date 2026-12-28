export type SaidTarget = Readonly<{
  session: string
  message: string
  block: string
  line: number | null
  told: (isFound: boolean) => void
}>
export type RowTarget =
  | Readonly<{ session: string; entry: string; words?: readonly string[] }>
  | Readonly<{ session: string; run: string }>
  | SaidTarget
/** What a person asked to be shown of a session: a row of its history, or a tab of its side area. */
export type FocusTarget = RowTarget | Readonly<{ session: string; side: string }>

export const decimal = (text: string): boolean => /^\d+$/u.test(text)

// The row to show for an entry: its own row, or the nearest row before it. A tool result is drawn
// inside the reply that called it, and some entries are not drawn at all.
export function rowFor(rows: readonly string[], entry: string): string | null {
  if (!decimal(entry)) return null
  const wanted = BigInt(entry)
  let best: string | null = null
  for (const row of rows) {
    if (!decimal(row) || BigInt(row) > wanted) continue
    if (best === null || BigInt(row) > BigInt(best)) best = row
  }
  return best
}

// The row a run starts with: the first drawn row at or after the entry it started at. Its start is
// not drawn itself.
export function rowFrom(rows: readonly string[], entry: string): string | null {
  if (!decimal(entry)) return null
  const wanted = BigInt(entry)
  let best: string | null = null
  for (const row of rows) {
    if (!decimal(row) || BigInt(row) < wanted) continue
    if (best === null || BigInt(row) < BigInt(best)) best = row
  }
  return best
}

// One target at a time, taken by whoever shows it: a jump happens once, not at every render.
export class EntryFocus {
  private target: FocusTarget | null = null
  private readonly listeners = new Set<() => void>()

  read = (): FocusTarget | null => this.target

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  set(target: FocusTarget | null): void {
    this.take(true, target)
  }

  take(isFound: boolean, next: FocusTarget | null = null): void {
    const { target } = this
    this.target = next
    if (target !== null && 'told' in target) target.told(isFound)
    for (const listener of this.listeners) listener()
  }
}

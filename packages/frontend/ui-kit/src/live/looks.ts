export class Looks {
  readonly #picked = new Map<string, string | null>()
  readonly #listeners = new Set<() => void>()

  of = (session: string): string | null => this.#picked.get(session) ?? null
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
  pick(session: string, name: string | null): void {
    if (this.of(session) === name) return
    this.#picked.set(session, name)
    for (const listener of this.#listeners) listener()
  }
}

export type LookAt<T> = Readonly<{
  name: (one: T) => string
  waits: (one: T) => boolean
  works: (one: T) => boolean
}>

export function calling<T>(
  all: readonly T[],
  before: string | null,
  { name, waits, works }: LookAt<T>,
): T | undefined {
  const shown = all.filter(one => name(one) === before)
  return shown.find(waits) ?? all.find(waits) ?? shown.find(works) ?? all.findLast(works)
}

export function shownOf<T>(
  all: readonly T[],
  picked: string | null,
  before: string | null,
  at: LookAt<T>,
): T | undefined {
  const named = (wanted: string | null) => all.find(one => at.name(one) === wanted)
  return named(picked) ?? calling(all, before, at) ?? named(before) ?? all.at(-1)
}

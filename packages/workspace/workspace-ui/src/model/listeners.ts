/** Tells whoever listens that something was changed, and counts how often: the count is what a view watches. */
export class Listeners {
  private readonly listeners = new Set<() => void>()
  private times = 0

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  readonly count = (): number => this.times

  tell(): void {
    this.times += 1
    for (const listener of this.listeners) listener()
  }
}

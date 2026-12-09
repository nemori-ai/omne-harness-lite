/** What reading one thing came to: its value, or that it could not be read. */
export type Kept<T> = T | 'unreadable'

/** Reads a thing once and keeps it, for facts that do not change once read; one that could not be read is read again when asked. */
export class KeptReads<A, T> {
  private readonly held = new Map<string, Kept<T>>()
  private readonly reading = new Set<string>()
  private readonly listeners = new Map<string, Set<() => void>>()
  private readonly keyOf: (asked: A) => string
  private readonly load: (asked: A) => Promise<Kept<T>>

  constructor(keyOf: (asked: A) => string, load: (asked: A) => Promise<Kept<T>>) {
    this.keyOf = keyOf
    this.load = load
  }

  read(asked: A): Kept<T> | 'unread' {
    return this.held.get(this.keyOf(asked)) ?? 'unread'
  }

  subscribe(asked: A, listener: () => void): () => void {
    const key = this.keyOf(asked)
    const listening = this.listeners.get(key) ?? new Set()
    this.listeners.set(key, listening)
    listening.add(listener)
    void this.again(asked)
    return () => listening.delete(listener)
  }

  /** Reads it again unless it is kept or being read: the promise settles when this read is done. */
  async again(asked: A): Promise<void> {
    const key = this.keyOf(asked)
    const now = this.held.get(key)
    if ((now === undefined || now === 'unreadable') && !this.reading.has(key))
      await this.fetch(asked, key)
  }

  private async fetch(asked: A, key: string): Promise<void> {
    this.reading.add(key)
    const got = await this.load(asked)
    this.reading.delete(key)
    this.held.set(key, got)
    for (const listener of this.listeners.get(key) ?? []) listener()
  }
}

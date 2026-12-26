/** Keeps what was written under keys on this device. All of one write is done, or none of it. */
export type DeviceDrafts = Readonly<{
  /** Nothing kept answers undefined. Rejects when this device cannot say. */
  read: (key: string) => Promise<unknown>
  identities: () => Promise<readonly string[]>
  writeAll: (
    entries: readonly (readonly [key: string, value: unknown])[],
    gone: readonly string[],
  ) => Promise<void>
}>

type Values = ReadonlyMap<string, unknown>

const holdsAny = (...all: readonly Values[]): boolean =>
  all.some(values => [...values.values()].some(value => value !== null))

/** Writes to the device one after another, each with all that is due by then; null is to be taken away. */
export class DeviceWrites {
  readonly #device: DeviceDrafts | undefined
  readonly #changed: () => void
  readonly #patience: number
  readonly #due = new Map<string, unknown>()
  /** What the device did not take: it is tried again with whatever is written next. */
  readonly #missed = new Map<string, unknown>()
  readonly #waiting = new Set<() => void>()
  #writing: Values = new Map()
  #isRunning = false
  #isLate = false

  constructor(device: DeviceDrafts | undefined, changed: () => void, patience: number) {
    this.#device = device
    this.#changed = changed
    this.#patience = patience
  }

  /** Whether the device has all of it, or may yet take it in time. */
  get isKept(): boolean {
    return !holdsAny(this.#missed) && !(this.#isLate && holdsAny(this.#due, this.#writing))
  }

  put(key: string, value: unknown): void {
    if (this.#device === undefined) {
      if (value === null) this.#missed.delete(key)
      else this.#missed.set(key, value)
      return this.#changed()
    }
    this.#missed.set(key, value)
    for (const [each, missed] of this.#missed) this.#due.set(each, missed)
    this.#missed.clear()
    if (!this.#isRunning) void this.#run(this.#device)
  }

  /** Once the device has what is written under the key now, or has refused it. */
  landed(key: string): Promise<void> {
    return this.#until(() => !this.#due.has(key) && !this.#writing.has(key))
  }

  settled(): Promise<void> {
    return this.#until(() => !this.#isRunning)
  }

  #until(isSo: () => boolean): Promise<void> {
    return new Promise(resolve => {
      const look = (): void => {
        if (!isSo()) return
        this.#waiting.delete(look)
        resolve()
      }
      this.#waiting.add(look)
      look()
    })
  }

  async #run(device: DeviceDrafts): Promise<void> {
    this.#isRunning = true
    await Promise.resolve()
    while (this.#due.size > 0) {
      const batch = new Map(this.#due)
      this.#due.clear()
      this.#writing = batch
      const late = setTimeout(() => {
        this.#isLate = true
        this.#changed()
      }, this.#patience)
      const isTaken = await device
        .writeAll(
          [...batch].filter(([, value]) => value !== null),
          [...batch].flatMap(([key, value]) => (value === null ? [key] : [])),
        )
        .then(
          () => true,
          () => false,
        )
      clearTimeout(late)
      this.#isLate = false
      this.#writing = new Map()
      for (const [key, value] of isTaken ? [] : batch)
        if (!this.#due.has(key)) this.#missed.set(key, value)
      this.#isRunning = this.#due.size > 0
      this.#changed()
      for (const look of Array.from(this.#waiting)) look()
    }
  }
}

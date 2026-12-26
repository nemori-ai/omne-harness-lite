export type GuardEvent =
  /** `boxed`: the locks it has on a disk of its own, which nobody else has written down yet. */
  | Readonly<{ kind: 'here'; boxed: readonly string[] }>
  | Readonly<{ kind: 'lost' }>
  | Readonly<{ kind: 'pressed'; lock: string }>
  | Readonly<{ kind: 'lift'; locks: readonly string[] }>

/** The stop the person has at hand, in the menu bar: the program that acts has it, so it works while this process does not. */
export interface DesktopGuard {
  listen(heard: (event: GuardEvent) => void): void
  /** Whether it left locks on its own disk. Asked without starting it. */
  boxed(): Promise<boolean>
  start(): Promise<void>
  /** Each answers once it is so; a lock marked or not yet cleared keeps every step from being done. */
  mark(lock: string): Promise<void>
  unbox(lock: string): Promise<void>
  clear(lock: string): Promise<void>
  /** What is in use, for the person to see; with nothing in use and no lock there is nothing in the menu bar. Of `runs`,
   * whatever is no longer among them goes back to where it was before an agent came. */
  shows(use: Readonly<{ windows: number; apps: readonly string[]; runs: readonly string[] }>): void
}

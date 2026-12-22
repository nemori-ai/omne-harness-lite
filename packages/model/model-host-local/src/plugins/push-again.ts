import type { ModelFailure } from '@omne-harness/model-contract'
import { definite, delayAfter, unfrozen, workLeft, type PushProgress } from './push-values.ts'

type Input<T> = Readonly<{
  keyOf(target: T): string | undefined
  paused(ms: number): Promise<boolean>
  wake(target: T): void
  clock: Readonly<{ now(): string }>
  delaysMs: readonly number[]
}>

/** What one wake found: the soonest it owes another, and whether an unfrozen result owes none. */
type Found = Readonly<{ afterMs: number | null; excused: boolean }>
const NOTHING: Found = { afterMs: null, excused: false }

export function createPushAgain<T>(input: Input<T>) {
  const marked = new Map<string, Found>()
  const waiting = new Map<string, number>()
  const pauses = new Map<string, number>()

  /** Owes the call another wake no sooner than `afterMs`, or nothing for null; the soonest wins. */
  function owe(target: T, afterMs: number | null): void {
    const key = input.keyOf(target)
    if (key === undefined || afterMs === null) return
    const found = marked.get(key) ?? NOTHING
    marked.set(key, { ...found, afterMs: Math.min(found.afterMs ?? afterMs, afterMs) })
  }

  /** Pauses, then wakes; a pause that ends no earlier than one already running is not started. */
  async function later(key: string, target: T, floorMs: number): Promise<void> {
    const failures = pauses.get(key) ?? 0
    const ms = Math.max(delayAfter(input.delaysMs, failures), floorMs)
    const until = Date.parse(input.clock.now()) + ms
    const running = waiting.get(key)
    if (running !== undefined && running <= until) return
    waiting.set(key, until)
    pauses.set(key, failures + 1)
    const elapsed = await input.paused(ms)
    if (waiting.get(key) === until) waiting.delete(key)
    if (elapsed) input.wake(target)
  }

  /** Nothing is owed until another wake: the call has not settled, or its failure is definite. */
  function excuse<R extends T>(target: R): R {
    const key = input.keyOf(target)
    if (key !== undefined) marked.set(key, { ...(marked.get(key) ?? NOTHING), excused: true })
    return target
  }

  return {
    mark<R extends T>(target: R, failure?: ModelFailure): R {
      if (failure !== undefined && definite(failure)) return excuse(target)
      owe(target, 0)
      return target
    },
    excuse,
    owe,
    settle(key: string, target: T, record: PushProgress | undefined): void {
      const { afterMs, excused } = marked.get(key) ?? NOTHING
      marked.delete(key)
      const left = record === undefined || unfrozen(record) ? !excused : workLeft(record)
      const floor = left ? 0 : afterMs
      if (floor !== null) void later(key, target, floor)
      else pauses.delete(key)
    },
    waits: (key: string): boolean => waiting.has(key),
  }
}

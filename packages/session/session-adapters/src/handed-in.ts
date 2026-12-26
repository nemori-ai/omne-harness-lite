import type { Outcome } from '@omne-harness/operation-result'
import type { WorkSnapshot } from '@omne-harness/session-contract'

const CHECK_MS = 10

type HandedInPorts = Readonly<{
  readWork(): Promise<Outcome<Pick<WorkSnapshot, 'run' | 'pending' | 'handed'>, unknown>>
  pause(ms: number, signal: AbortSignal): Promise<void>
}>

/**
 * An input goes into a running execution after it is in the log: until then a step would not take it, and one that
 * was only to be taken for it asks the model with nothing new. False: it was given up, or cannot be told.
 */
export async function untilHandedIn(
  ports: HandedInPorts,
  input: string,
  signal: AbortSignal,
): Promise<boolean> {
  while (!signal.aborted) {
    const work = await ports.readWork()
    if ('failure' in work || work.ok.run.kind !== 'active') return false
    const { pending, handed } = work.ok
    if (handed.some(each => each === input) || !pending.some(each => each === input)) return true
    await ports.pause(CHECK_MS, signal)
  }
  return false
}

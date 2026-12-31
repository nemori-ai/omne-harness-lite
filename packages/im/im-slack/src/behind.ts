import { setTimeout as pause } from 'node:timers/promises'

const FIRST_MS = 1_000
const AT_MOST_MS = 60_000

/** Whether something may be missing, and the rounds that look for it: one after another, further and further apart while they fail, until one went through with nothing missed meanwhile. */
export function createBehind({
  round,
  stopped,
}: Readonly<{ round(): Promise<void>; stopped: AbortSignal }>) {
  let asked = 0
  let isMissing = false
  let looking: Promise<void> | null = null

  async function rounds(): Promise<void> {
    for (let failed = 0; !stopped.aborted;) {
      const at = asked
      const isThrough = await round().then(
        () => true,
        () => false,
      )
      if (isThrough && at === asked) {
        isMissing = false
        return
      }
      if (isThrough) continue
      const ms = Math.min(FIRST_MS * 2 ** failed, AT_MOST_MS)
      failed += 1
      await pause(ms, undefined, { signal: stopped }).catch(() => {})
    }
  }

  return {
    /** True to the end where the rounds were cut short. */
    isBehind: () => isMissing,
    /** Looks for what is missing, or once more where that is being done. */
    looks(): Promise<void> {
      asked += 1
      isMissing = true
      looking ??= rounds().finally(() => {
        looking = null
      })
      return looking
    },
  }
}

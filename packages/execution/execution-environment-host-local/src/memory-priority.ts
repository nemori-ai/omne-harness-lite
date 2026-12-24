import { writeFileSync } from 'node:fs'

const FIRST = '1000'

/** Linux: this process and what it starts from now on go before the server when memory runs out. Raising needs no privilege; where it cannot be written, the priority stays. */
export function goFirstWhenMemoryRunsOut(): void {
  try {
    writeFileSync('/proc/self/oom_score_adj', FIRST)
  } catch {
    return
  }
}

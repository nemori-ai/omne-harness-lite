import { rested, type Next, type TimeSource } from '@omne-harness/time-source'
import type {
  CopyUpkeep,
  InstanceId,
  LandingAttempt,
  LandingEnd,
  LandingWord,
  WordTaken,
} from '@omne-harness/workspace-contract'

const SOURCES_AT_ONCE = 50
const WORDS_AT_ONCE = 50
const FIRST_LOOK_MS = 15 * 60_000
const LOOK_CAP_MS = 4 * 60 * 60_000
const FIRST_CLEARING_MS = 30_000
const CLEARING_CAP_MS = 30 * 60_000

export type LandingJobPorts = Readonly<{
  upkeep: CopyUpkeep
  /** Whether nobody waits for it any more. Only what is known for sure counts. */
  isOver(attempt: LandingAttempt): Promise<boolean>
  leave(attempt: LandingAttempt): Promise<void>
  ended(copy: InstanceId, end: LandingEnd): Promise<void>
  /** Null: nobody could be told yet. */
  tell(word: LandingWord): Promise<WordTaken | null>
  warn(line: string): void
  retryMs: number
  retryCapMs: number
}>

export type LandingJob = Readonly<{
  /** Something may have been committed, by whichever process. */
  look(): void
  /** This source has something to do for sure, so it does not wait out what hindered it. */
  asked(source: InstanceId): void
  stop(): void
}>

const doubled = (first: number, times: number, cap: number) => Math.min(first * 2 ** times, cap)

/** Runs in one process of the machine: what is asked to land lands, and what nobody needs any more goes. All it knows is on record. */
export function createLandingJob(time: TimeSource, ports: LandingJobPorts): LandingJob {
  const { upkeep, retryMs, retryCapMs, warn } = ports
  const options = { retryMs, retryCapMs, background: true }
  const stopping = new AbortController()
  const hindered = new Set<InstanceId>()

  async function leaveWhatIsOver(source: InstanceId): Promise<void> {
    const attempt = await upkeep.attemptAt(source)
    if (attempt !== null && (await ports.isOver(attempt))) await ports.leave(attempt)
  }

  async function work(source: InstanceId): Promise<Next> {
    for (;;) {
      if (stopping.signal.aborted) return 'rest'
      await leaveWhatIsOver(source)
      const step = await upkeep.step(source, stopping.signal)
      switch (step.kind) {
        case 'more':
          continue
        case 'ended':
          await ports.ended(step.copy, step.end)
          tidying.wake('all')
          continue
        case 'waiting':
          return { at: step.untilMs }
        case 'idle':
          return 'rest'
        case 'hindered':
          throw new Error(step.reason)
      }
    }
  }

  const landing = rested<InstanceId>(
    time,
    async source => {
      try {
        const next = await work(source)
        hindered.delete(source)
        telling.wake('all')
        return next
      } catch (error) {
        if (stopping.signal.aborted) return 'rest'
        if (!hindered.has(source)) warn(`a landing in ${source} waits: ${String(error)}`)
        hindered.add(source)
        throw error
      }
    },
    options,
  )

  const looking = rested<'all'>(
    time,
    async () => {
      if (stopping.signal.aborted) return 'rest'
      const { sources, nextMs } = await upkeep.due(SOURCES_AT_ONCE)
      for (const source of sources) if (!hindered.has(source)) landing.wake(source)
      if (sources.length >= SOURCES_AT_ONCE) return { after: retryMs }
      return nextMs === null ? 'rest' : { at: nextMs }
    },
    options,
  )

  let [timesOwed, timesOpen] = [0, 0]
  const tidying = rested<'all'>(
    time,
    async () => {
      if (stopping.signal.aborted) return 'rest'
      const { owed, open } = await upkeep.tidy()
      const { nextMs } = await upkeep.forget()
      const waits: number[] = []
      if (owed > 0) waits.push(doubled(FIRST_CLEARING_MS, (timesOwed += 1) - 1, CLEARING_CAP_MS))
      else timesOwed = 0
      if (open > 0) waits.push(doubled(FIRST_LOOK_MS, (timesOpen += 1) - 1, LOOK_CAP_MS))
      else timesOpen = 0
      if (nextMs !== null) waits.push(Math.max(retryMs, nextMs - time.now()))
      return waits.length === 0 ? 'rest' : { after: Math.min(...waits) }
    },
    options,
  )

  const telling = rested<'all'>(
    time,
    async () => {
      if (stopping.signal.aborted) return 'rest'
      const words = await upkeep.words(WORDS_AT_ONCE)
      let left = 0
      for (const word of words) {
        const taken = await ports.tell(word)
        if (taken === null) left += 1
        else await upkeep.wordTaken(word.telling, taken)
      }
      if (left > 0) throw new Error(`${String(left)} sessions cannot be told now`)
      return words.length >= WORDS_AT_ONCE ? { after: 0 } : 'rest'
    },
    options,
  )

  looking.wake('all')
  tidying.wake('all')
  telling.wake('all')
  return {
    look() {
      looking.wake('all')
      telling.wake('all')
    },
    asked(source) {
      hindered.delete(source)
      timesOpen = 0
      landing.wake(source)
    },
    stop() {
      stopping.abort()
      for (const loop of [landing, looking, tidying, telling]) loop.stop()
    },
  }
}

import type { ScheduleInstant } from '@omne-harness/schedule-contract'
import { coordinateJob } from './coordinate.ts'
import { admitCommand, iso, refreshCommand, type DispatcherPorts } from './prepare.ts'
import { handNotice } from './notices.ts'
import { handDelivery } from './deliveries.ts'
import { createJobCommands } from './job-commands.ts'
import { atRest, onlyWatching } from './rest.ts'
import type { DispatchCommand } from './types.ts'

export type { CancelAnswer, DirectAnswer } from './job-commands.ts'

export {
  reminderDeadline,
  type DispatcherPorts,
  type DispatcherTime,
  type OwnerStanding,
  type Prediction,
  type PredictionPage,
} from './prepare.ts'

export type RoundReport = Readonly<{
  kind: 'done' | 'unavailable'
  refreshed: number
  disposed: number
}>

/** The store as the dispatcher uses it: readers hear of each committed change, the heartbeat aside. */
function telling(ports: DispatcherPorts): DispatcherPorts['store'] {
  const { store, changed } = ports
  if (changed === undefined) return store
  return {
    ...store,
    async commit(command) {
      const result = await store.commit(command)
      if (result.kind === 'committed' && command.kind !== 'beat') changed()
      return result
    },
  }
}

const IDLE: RoundReport = { kind: 'done', refreshed: 0, disposed: 0 }

const elsewhere = async (ports: DispatcherPorts): Promise<boolean> =>
  ports.owns !== undefined && !(await ports.owns())

export function createDispatcher(ports: DispatcherPorts) {
  const { time, policy } = ports
  const store = telling(ports)
  let stopping = false
  let inflight: Promise<RoundReport> | undefined
  let idle: 'resting' | 'watching' | null = null
  const watchMs = Math.max(policy.intervalMs, Math.floor(policy.gapMs / 2))
  let beatAt = 0
  let cancelWait = (): void => {}
  let cancelHint = (): void => {}

  const committed = async (command: DispatchCommand | null) =>
    command !== null && (await store.commit(command)).kind === 'committed'

  /** One round: the heartbeat first, then what management changed, then every due slot, each in its own commit. */
  async function once(): Promise<RoundReport> {
    idle = null
    let refreshed = 0
    let disposed = 0
    let earliest: ScheduleInstant | null = null
    beatAt = time.now()
    await store.commit({
      kind: 'beat',
      owner: ports.owner,
      at: iso(beatAt),
      gapMs: policy.gapMs,
    })
    for (let step = 0; step < policy.roundLimit && !stopping; step += 1) {
      const at = iso(time.now())
      const pending = await store.pending(at, policy.roundLimit)
      if (pending.kind === 'unavailable') return { kind: 'unavailable', refreshed, disposed }
      const { stale, due, watch, jobs } = pending.value
      earliest = pending.value.earliest
      let moved = 0
      for (const item of stale)
        moved += Number(await committed(await refreshCommand(ports, item, at)))
      refreshed += moved
      for (const item of due) {
        const done = Number(await committed(await admitCommand(ports, item, watch, at)))
        disposed += done
        moved += done
      }
      const coordination = {
        owner: ports.owner,
        executor: ports.executor,
        commit: committed,
        busyWaitMs: ports.policy.busyWaitMs,
      }
      for (const job of jobs) moved += await coordinateJob(coordination, job, at)
      const telling = { owner: ports.owner, notices: ports.notices, commit: committed }
      for (const item of pending.value.notices) moved += await handNotice(telling, item, at)
      const delivering = { owner: ports.owner, carrier: ports.carrier, commit: committed }
      for (const item of pending.value.deliveries) moved += await handDelivery(delivering, item, at)
      if (moved === 0) {
        if (atRest(pending.value)) idle = 'resting'
        else if (onlyWatching(pending.value)) idle = 'watching'
        break
      }
    }
    if (earliest !== null) hint(earliest)
    else if (idle === 'resting') cancelHint()
    return { kind: 'done', refreshed, disposed }
  }

  function round(): Promise<RoundReport> {
    if (stopping) return Promise.resolve(IDLE)
    const owned = async () => {
      if (!(await elsewhere(ports))) return once()
      if (idle === 'watching') idle = null
      return IDLE
    }
    inflight ??= owned().finally(() => {
      inflight = undefined
    })
    return inflight
  }

  /** A wall-clock hint for the next due slot; the periodic round stays the authority. */
  function hint(at: ScheduleInstant): void {
    cancelHint()
    if (stopping) return
    cancelHint = time.at(Date.parse(at), cycle)
  }

  /** The next heartbeat is due on both clocks: a wall moved forward under the wait, as after a sleep of the host, brings it at once. */
  function untilNextBeat(): () => void {
    const waits: (() => void)[] = []
    const cancel = (): void => waits.forEach(stop => stop())
    const fire = (): void => {
      cancel()
      cycle()
    }
    waits.push(time.after(watchMs, fire), time.at(beatAt + watchMs, fire))
    return cancel
  }

  function arm(): void {
    cancelWait()
    if (stopping || idle === 'resting') return
    cancelWait = idle === 'watching' ? untilNextBeat() : time.after(policy.intervalMs, cycle)
  }

  function cycle(): void {
    void round()
      .catch(error => ports.report?.(error))
      .finally(arm)
  }

  /** A round soon, after the one in flight: a commit may have changed what is pending. At rest it is the only start. */
  function wake(): void {
    if (stopping) return
    const settled = inflight?.catch(() => undefined) ?? Promise.resolve()
    void settled
      .then(round)
      .catch(error => ports.report?.(error))
      .finally(arm)
  }

  /** After a commit to the scope made elsewhere: at rest or only watching, a read decides, so the heartbeat of a round starts no round. */
  async function look(): Promise<void> {
    await inflight?.catch(() => undefined)
    if (stopping || idle === null || (await elsewhere(ports))) return
    const pending = await store.pending(iso(time.now()), policy.roundLimit)
    if (idle === null) return
    const unchanged = idle === 'resting' ? atRest : onlyWatching
    if (pending.kind === 'unavailable' || !unchanged(pending.value)) wake()
  }

  const { cancel, startDirect } = createJobCommands({ ...ports, store, wake })

  return {
    round,
    cancel,
    startDirect,
    wake,
    look,
    start: cycle,
    async close(): Promise<void> {
      stopping = true
      cancelWait()
      cancelHint()
      await inflight?.catch(() => undefined)
    },
  }
}

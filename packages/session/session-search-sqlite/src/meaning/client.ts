import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import type { EntryId, SessionId, SessionRevision } from '@omne-harness/session-contract'
import type { HistoryMeaning } from '@omne-harness/session-search'
import { directoryOf } from '../files.ts'
import { createThread, threadFile } from '../thread.ts'
import { dropVectors } from './file.ts'
import type { MeaningOptions, MeaningStore } from './store.ts'

export type SqliteHistoryMeaningOptions = MeaningOptions &
  Readonly<{
    /** How long it takes rows in at a stretch, and how many times as long it rests after: what is left of a core for others. */
    pace: Readonly<{ stretchMs: number; restTimes: number }>
    /** How long a search may wait for it: past that, it goes on with the words alone. */
    answerWithinMs: number
    idleMs: number
  }>

export type SqliteHistoryMeaning = HistoryMeaning &
  Readonly<{
    /** Takes in what the index of a tenant holds and it does not, a little at a time. Settles when nothing is left, and fails where it cannot. */
    follow(tenant: TenantId): Promise<void>
    /** Gives up what it holds of a tenant. */
    drop(tenant: TenantId): Promise<void>
    close(): Promise<void>
  }>

/** Removes from the disk what was held of a tenant, where nothing is open that holds it. */
export function removeHistoryMeaning(root: string, tenant: TenantId): void {
  const text = tenantCodec.encode(tenant)
  if (text.ok) dropVectors(directoryOf(root, text.value))
}

const STRETCH_DEADLINE_MS = 60_000
// Reading the vocabulary fills most of it for a moment; what is long is read a piece at a time after.
const HEAP = { maxOldGenerationSizeMb: 160, maxYoungGenerationSizeMb: 8 }

const nowMs = (): number =>
  /* wall-clock: operation-timing -- How long a stretch of work ran; compared with itself only. */ performance.now()

/** The search by meaning over the files of the history index, in one thread of its own that writes none of them. */
export function createSqliteHistoryMeaning(
  options: SqliteHistoryMeaningOptions,
): SqliteHistoryMeaning {
  const { root, model, pieces, pace, answerWithinMs, idleMs } = options
  const thread = createThread<MeaningStore>({
    file: threadFile('meaning/worker'),
    data: { root, model, pieces } satisfies MeaningOptions,
    deadlineOf: () => STRETCH_DEADLINE_MS,
    idleMs,
    heap: HEAP,
  })
  const following = new Map<string, { again: boolean; done: Promise<void> }>()
  const resting = new Set<() => void>()
  let closed = false
  const textOf = (tenant: TenantId): string | null => {
    const text = tenantCodec.encode(tenant)
    return text.ok ? text.value : null
  }

  const rest = (ms: number) =>
    new Promise<void>(resolve => {
      const wake = () => {
        clearTimeout(timer)
        resting.delete(wake)
        resolve()
      }
      const timer = setTimeout(wake, ms)
      timer.unref()
      resting.add(wake)
    })

  async function takeIn(tenant: string, run: { again: boolean }): Promise<void> {
    for (let left = 1; !closed && (left > 0 || run.again);) {
      run.again = false
      const began = nowMs()
      left = await thread.call('catchUp', tenant, pace.stretchMs).catch((cause: unknown) => {
        if (closed) return 0
        throw cause
      })
      if (left > 0 && !closed) await rest((nowMs() - began) * pace.restTimes)
    }
  }

  return {
    async nearest(request) {
      const tenant = textOf(request.tenant)
      if (tenant === null || closed) return fail('unavailable')
      const late = new Promise<null>(resolve => {
        setTimeout(() => resolve(null), answerWithinMs).unref()
      })
      const answer = await Promise.race([
        thread.call('nearest', { ...request, tenant }).catch(() => null),
        late,
      ])
      if (answer === null) return fail('unavailable')
      return succeed(
        answer.map(row => ({
          ...row,
          session: row.session as SessionId,
          position: row.position as EntryId,
          revision: row.revision as SessionRevision,
        })),
      )
    },
    follow(tenant) {
      const text = textOf(tenant)
      if (text === null || closed) return Promise.resolve()
      const held = following.get(text)
      if (held !== undefined) {
        held.again = true
        return held.done
      }
      const run = { again: false, done: Promise.resolve() }
      run.done = takeIn(text, run).finally(() => following.delete(text))
      following.set(text, run)
      return run.done
    },
    async drop(tenant) {
      const text = textOf(tenant)
      if (text !== null) await thread.call('drop', text).catch(() => undefined)
    },
    async close() {
      closed = true
      for (const wake of resting) wake()
      await thread.close()
    },
  }
}

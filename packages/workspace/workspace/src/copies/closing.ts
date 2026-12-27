import { randomUUID } from 'node:crypto'
import { because, isRecordedFrom } from '@omne-harness/workspace-contract'
import type { CopyWhy, InstanceId, OperationId } from '@omne-harness/workspace-contract'
import type { CopyRecord } from '../copy-txn.ts'
import type { CloseCopyResult } from '../transactions/copies.ts'
import type { CopyDeps } from './dependencies.ts'
import { createLastOf, withLeftOut } from './last-of-copy.ts'
import { tenantOf } from './places.ts'
import { committed, kept, readIn } from './trouble.ts'

/** Longer than building one may take: whoever began it and has not ended it by then is gone. */
export const BUILD_WITHIN_MS = 10 * 60_000
const ABANDONED_MS = 15 * 60_000
/** A copy nothing was done in is not taken for one that is done with before somebody can have begun. */
const UNTOUCHED_MS = 15 * 60_000
const MOST_LOOKED_AT = 10_000
/** A repository that is not there may only be away. If it comes back later than that, the next copy of it that goes takes this registration away as well. */
const REGISTERED_MS = 24 * 60 * 60_000

export type Tidied = Readonly<{
  owed: number
  /** Copies that may come to be done with: whoever knows of the end of a session has them looked at again. */
  open: number
}>

export type CopyClosing = Readonly<{
  close(
    asked: Readonly<{
      copy: InstanceId
      tenant: string
      why: CopyWhy
      keepMs: number
      asOf: CopyRecord | null
      operation?: OperationId
    }>,
  ): Promise<CloseCopyResult>
  /** In this process one at a time takes the directory of a copy away or lays it out. */
  alone<T>(copy: InstanceId, work: () => Promise<T>): Promise<T>
  clear(record: Pick<CopyRecord, 'copy'>): Promise<'cleared' | 'owed'>
  closeDone(tenant: string | null): Promise<number>
  openOf(tenant: string): Promise<readonly CopyRecord[]>
  tidy(): Promise<Tidied>
}>

export function createClosing(deps: CopyDeps): CopyClosing {
  const { store, copies, now } = deps
  const lastOf = createLastOf(deps)
  const laidOut = async () => readIn(await store.copiesLaidOut(MOST_LOOKED_AT))
  const isOpen = ({ state }: CopyRecord) => state.kind !== 'closed'

  const turns = new Map<InstanceId, Promise<unknown>>()
  function alone<T>(copy: InstanceId, work: () => Promise<T>): Promise<T> {
    const mine = (turns.get(copy) ?? Promise.resolve()).then(work, work)
    const over = mine
      .catch(() => undefined)
      .then(() => {
        if (turns.get(copy) === over) turns.delete(copy)
      })
    turns.set(copy, over)
    return mine
  }
  const clearAlone = (of: Pick<CopyRecord, 'copy'>) => alone(of.copy, () => clear(of))

  async function close({
    copy,
    tenant,
    why,
    keepMs,
    asOf,
    operation = undefined,
  }: Parameters<CopyClosing['close']>[0]): Promise<CloseCopyResult> {
    const record = asOf ?? readIn(await store.copy(copy))
    if (record === null) return { kind: 'not-permitted' }
    const { source } = record.origin
    const { standing } = readIn(await store.sourceAt(source))
    const ask = standing?.asks.find(each => each.copy === copy)
    const last = record.state.kind === 'closed' ? null : await lastIfItCan(record)
    const answer = committed(
      await store.onCopies('close-copy', {
        copy,
        tenant,
        why: withLeftOut(why, last),
        keepMs,
        last: last?.checkpoint ?? null,
        asOfMs: asOf?.changedAtMs ?? null,
        operation: operation ?? null,
        atMs: now(),
      }),
    )
    if (answer.kind === 'closed' && ask !== undefined) deps.landingAsked?.(source)
    return answer
  }

  /** Before its directory goes it is recorded again, and it does not go unless that can be done. */
  const lastIfItCan = (record: CopyRecord) =>
    lastOf(record, true).catch(error => {
      deps.diagnose(`what the copy ${record.copy} had last is only in its directory: ${error}`)
      return null
    })

  /** From its directory as long as that is whole. Once its time is over nobody can have it back, so nothing waits for that. */
  async function lastBeforeItGoes(record: CopyRecord) {
    if (!isRecordedFrom(record.more.lodging)) return null
    const { state } = record
    const isOver = state.kind === 'closed' && now() >= state.keptUntilMs
    return lastOf(record, true).catch(error => {
      if (!isOver) throw error
      return null
    })
  }

  async function clear({ copy }: Pick<CopyRecord, 'copy'>): Promise<'cleared' | 'owed'> {
    const record = readIn(await store.copy(copy))
    if (record?.state.kind !== 'closed') return 'cleared'
    const { workspace, directory, state, changedAtMs, why, more } = record
    const sinceMs = now()
    if ((await deps.processes.anyBelow(directory)) !== 'none') return 'owed'
    const checkpoints = copies.checkpointsOf(workspace)
    // Seen before the commit: whatever is laid out there after it is another one, and is left alone.
    const seen = kept(await checkpoints.standingAt(directory))
    const last = await lastBeforeItGoes(record)
    const token = randomUUID()
    const gone = last === null ? [] : kept(await checkpoints.leftOutGone(directory)).paths
    const { kind } = committed(
      await store.onCopies('copy-going', {
        copy,
        token,
        seen: more.lodging,
        last: last?.checkpoint ?? null,
        why: withLeftOut(why, last),
        notBrought: gone,
        asOfMs: changedAtMs,
        sinceMs,
      }),
    )
    if (kind === 'coming-back' || kind === 'changed-since') return 'owed'
    if (kind !== 'going') return 'cleared'
    const { registration } = kept(await checkpoints.takeDown(directory, seen))
    if (registration === 'held') {
      if (now() < Math.max(state.keptUntilMs, changedAtMs + REGISTERED_MS)) return 'owed'
      deps.diagnose(`the copy ${copy} may still be registered in a repository that is not there`)
    }
    const went = committed(await store.onCopies('copy-went', { copy, token }))
    return went.kind === 'superseded' ? 'owed' : 'cleared'
  }

  const clearing = (record: CopyRecord) =>
    clearAlone(record).catch(error => {
      deps.diagnose(`the directory of the copy ${record.copy} is still there: ${error.message}`)
      return 'owed' as const
    })

  async function isDone(record: CopyRecord): Promise<boolean> {
    const { origin, state, copy, changedAtMs } = record
    if (state.kind !== 'open') return false
    if (origin.base === origin.start && now() - changedAtMs < UNTOUCHED_MS) return false
    const of = { copy, tenant: origin.tenant, line: origin.line }
    if ((await deps.uses.isInUse(of)) !== false) return false
    const last = await lastOf(record, false)
    return last?.leftOut === null && last.checkpoint === origin.base
  }

  async function closeIfDone(record: CopyRecord): Promise<boolean> {
    if (!(await isDone(record))) return false
    const terms = await deps.terms(tenantOf(record.origin.tenant))
    if (terms === null) return false
    const closed = await close({
      copy: record.copy,
      tenant: record.origin.tenant,
      why: { kind: 'all-landed' },
      keepMs: terms.keepDiscardedMs,
      asOf: record,
    })
    if (closed.kind !== 'closed') return false
    await clearing(closed.copy)
    return true
  }

  async function closeDone(tenant: string | null): Promise<number> {
    let closed = 0
    for (const record of (await laidOut()).filter(isOpen)) {
      if (tenant !== null && record.origin.tenant !== tenant) continue
      const isClosed = await closeIfDone(record).catch(error => {
        deps.diagnose(`the copy ${record.copy} was not looked at: ${(error as Error).message}`)
        return false
      })
      if (isClosed) closed += 1
    }
    return closed
  }

  return {
    close,
    alone,
    clear: clearAlone,
    closeDone,
    openOf: async tenant =>
      (await laidOut()).filter(record => isOpen(record) && record.origin.tenant === tenant),

    async tidy() {
      const abandoned = (await laidOut()).filter(
        ({ state, changedAtMs }) =>
          state.kind === 'building' && now() - changedAtMs >= ABANDONED_MS,
      )
      for (const { copy, origin } of abandoned)
        await close({
          copy,
          tenant: origin.tenant,
          why: { kind: 'not-built', reason: because('stopped') },
          keepMs: 0,
          asOf: null,
        })
      await closeDone(null)
      let owed = 0
      const left = await laidOut()
      for (const record of left.filter(each => !isOpen(each)))
        if ((await clearing(record)) === 'owed') owed += 1
      return { owed, open: left.filter(isOpen).length }
    },
  }
}

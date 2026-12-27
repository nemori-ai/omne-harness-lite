import { because } from '@omne-harness/workspace-contract'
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
  clear(record: CopyRecord): Promise<'cleared' | 'owed'>
  closeDone(tenant: string | null): Promise<number>
  openOf(tenant: string): Promise<readonly CopyRecord[]>
  tidy(): Promise<Tidied>
}>

export function createClosing(deps: CopyDeps): CopyClosing {
  const { store, copies, now } = deps
  const lastOf = createLastOf(deps)
  const laidOut = async () => readIn(await store.copiesLaidOut(MOST_LOOKED_AT))
  const isOpen = ({ state }: CopyRecord) => state.kind !== 'closed'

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

  async function clear(record: CopyRecord): Promise<'cleared' | 'owed'> {
    const { copy, workspace, directory, state, changedAtMs } = record
    if ((await deps.processes.anyBelow(directory)) !== 'none') return 'owed'
    const going = committed(await store.onCopies('copy-going', { copy, atMs: now() }))
    if (going.kind !== 'going') return going.kind === 'coming-back' ? 'owed' : 'cleared'
    const keptUntilMs = state.kind === 'closed' ? state.keptUntilMs : Number.POSITIVE_INFINITY
    const last = await lastOf(record, true).catch(error => {
      // Nobody can have it back any more, so nothing waits for what it had last.
      if (now() < keptUntilMs) throw error
      return null
    })
    if (last !== null && last.checkpoint !== record.last) {
      const why = withLeftOut(record.why, last)
      const noted = { copy, last: last.checkpoint, why, atMs: now() }
      committed(await store.onCopies('copy-last', noted))
    }
    const { registration } = kept(await copies.checkpointsOf(workspace).takeDown(directory))
    if (registration === 'held') {
      if (now() < Math.max(keptUntilMs, changedAtMs + REGISTERED_MS)) return 'owed'
      deps.diagnose(`the copy ${copy} may still be registered in a repository that is not there`)
    }
    committed(await store.onCopies('copy-cleared', { copy, atMs: now() }))
    return 'cleared'
  }

  const clearing = (record: CopyRecord) =>
    clear(record).catch(error => {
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
    clear,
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

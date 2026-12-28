import { because } from '@omne-harness/workspace-contract'
import type { CopyWhy, InstanceId, OperationId } from '@omne-harness/workspace-contract'
import type { CopyRecord } from '../copy-txn.ts'
import type { CloseCopyResult } from '../transactions/copies.ts'
import { createClearing } from './clearing.ts'
import type { CopyDeps } from './dependencies.ts'
import { createLastOf, isKeptFor, withLeftOut } from './last-of-copy.ts'
import { tenantOf } from './places.ts'
import { committed, readIn } from './trouble.ts'

/** Longer than building one may take: whoever began it and has not ended it by then is gone. */
export const BUILD_WITHIN_MS = 10 * 60_000
const ABANDONED_MS = 15 * 60_000
const UNTOUCHED_MS = 15 * 60_000
const MOST_LOOKED_AT = 10_000

export type Tidied = Readonly<{
  owed: number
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
  const { store, now } = deps
  const lastOf = createLastOf(deps)
  const clear = createClearing(deps, lastOf)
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
    if (isKeptFor(why, last)) return { kind: 'changed-since' }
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

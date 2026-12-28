import { randomUUID } from 'node:crypto'
import { isRecordedFrom } from '@omne-harness/workspace-contract'
import type { CopyRecord } from '../copy-txn.ts'
import type { CopyDeps } from './dependencies.ts'
import { isKeptFor, withLeftOut, type createLastOf } from './last-of-copy.ts'
import { committed, kept, readIn } from './trouble.ts'

/** A repository that is not there may only be away. If it comes back later than that, the next copy of it that goes takes this registration away as well. */
const REGISTERED_MS = 24 * 60 * 60_000

/** The directory of a closed copy goes, once what it had last is on record. */
export function createClearing(deps: CopyDeps, lastOf: ReturnType<typeof createLastOf>) {
  const { store, copies, now } = deps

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
    if (isKeptFor(why, last)) return 'owed'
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

  return clear
}

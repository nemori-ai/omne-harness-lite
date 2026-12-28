import type { CheckpointId, CopyGoneBack } from '@omne-harness/workspace-contract'
import { heldBy, type CopyRecord, type Taking } from '../copy-txn.ts'
import type { Early } from '../landing/early.ts'
import { lineOf, type CopyDeps } from './dependencies.ts'
import type { Places } from './places.ts'
import { committed, Hindered, kept, readIn } from './trouble.ts'

type Place = Readonly<{ checkpoint: CheckpointId; base: CheckpointId }>

/** How it is now is on record first, so going back can be gone back on as well. */
export const createGoingBack =
  ({ store, copies, now, diagnose }: CopyDeps, places: Places, early: Early) =>
  async (seen: CopyRecord, asked: Place | 'before-it-went-back'): Promise<CopyGoneBack> => {
    const record = await early.whole(seen)
    if (record === null) return { kind: 'refused', reason: 'landing' }
    const { copy, workspace, origin, more } = record
    const to = asked === 'before-it-went-back' ? more.wentBack : asked
    if (to === null) return { kind: 'refused', reason: 'never-went-back' }
    const found = await places.find(origin.tenant, workspace, copy)
    if (found.kind !== 'place') throw new Hindered('now', found.kind)
    const was = await early.stand(origin.tenant, copy)
    if ('missing' in was) throw new Hindered('now', was.missing)
    const checkpoints = copies.checkpointsOf(workspace)
    kept(await checkpoints.hold(lineOf.early(copy), [was.checkpoint, to.checkpoint, to.base]))
    // For longer than this round: that is where it can be put back to.
    kept(await checkpoints.hold(lineOf.copy(copy), [was.checkpoint, origin.base]))
    const taking: Taking = {
      left: was.checkpoint,
      into: to.checkpoint,
      base: to.base,
      rework: null,
      brought: null,
      sinceMs: now(),
    }
    const going = { copy, tenant: origin.tenant, from: origin.base, taking, atMs: now() }
    const answer = await store.onCopies('go-back', going)
    if (answer.kind === 'unknown') return { kind: 'unknown' }
    const { kind } = committed(answer)
    if (kind === 'stale') throw new Hindered('now', 'the copy changed meanwhile')
    if (kind === 'not-permitted') return { kind }
    if (kind !== 'begun') return { kind: 'refused', reason: kind }
    try {
      const now = readIn(await store.copy(copy)) ?? record
      const isHeld = heldBy(now)
      const gone = [...heldBy(record)].filter(each => !isHeld.has(each))
      if (gone.length > 0) await checkpoints.release(lineOf.copy(copy), gone)
      await early.goOn(now, taking)
      return { kind: 'gone-back', was }
    } catch (error) {
      // On record is that it goes back, so whoever works in it next finds it there or brings it there.
      diagnose(`the copy ${copy} is going back still: ${String(error)}`)
      return { kind: 'going-back', was }
    }
  }
export type GoingBack = ReturnType<typeof createGoingBack>

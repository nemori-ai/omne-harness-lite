import type {
  CheckpointId,
  CopyBroughtBack,
  CopyGoneBack,
  CopyTerms,
  OperationId,
} from '@omne-harness/workspace-contract'
import type { CopyRecord, Taking } from '../copy-txn.ts'
import type { Early } from '../landing/early.ts'
import type { CopyClosing } from './closing.ts'
import { lineOf, type CopyDeps } from './dependencies.ts'
import { NotBuilt, type LayingOut } from './laying-out.ts'
import type { Places } from './places.ts'
import { settingsIn } from './settings-of-copy.ts'
import { committed, Hindered, kept, readIn } from './trouble.ts'

/** What is written beside the files while they are laid out. */
const ROOM_BESIDE = 64 * 1024 * 1024

export function createComingBack(
  deps: CopyDeps,
  places: Places,
  parts: Readonly<{ closing: CopyClosing; laying: LayingOut; early: Early }>,
) {
  const { store, copies, directories, now } = deps
  const { closing, laying, early } = parts

  async function layOutAgain(
    record: CopyRecord,
    tenant: string,
    operation: OperationId | null,
  ): Promise<CopyBroughtBack> {
    const { copy, workspace, origin } = record
    const from = await places.find(origin.tenant, workspace, origin.source)
    if (from.kind === 'not-permitted') return from
    if (from.kind === 'gone') return { kind: 'refused', reason: 'source-gone' }
    const checkpoints = copies.checkpointsOf(workspace)
    const at = record.last ?? origin.base
    const read = await settingsIn({ ...deps, places }, checkpoints, at, {
      tenant: origin.tenant,
      workspace,
      source: origin.source,
    })
    // What cannot be read is told when the copy is to land; here only what else is brought along is asked.
    const settings =
      read.kind === 'read' ? read.settings : { prepare: null, check: null, bring: [] }
    const { material, occupancy } = await laying.layFiles({}, from.place, record, at, settings)
    const back = { copy, tenant, material, occupancy, operation, atMs: now() }
    const { kind } = committed(await store.onCopies('came-back', back))
    if (kind !== 'open') throw new Hindered('now', 'another brought it back')
    return { kind: 'open' }
  }

  return {
    async bringBack(
      record: CopyRecord,
      tenant: string,
      { most }: CopyTerms,
      operation: OperationId | null,
    ): Promise<CopyBroughtBack> {
      const { copy, workspace, directory, origin, last } = record
      const begin = async (isInPlace: boolean) => {
        const asked = { copy, tenant, most, isInPlace, operation, atMs: now() }
        const commit = async () => committed(await store.onCopies('bring-back', asked)).kind
        const kind = await commit()
        return kind === 'too-many' && (await closing.closeDone(origin.tenant)) > 0 ? commit() : kind
      }
      const isThere = !record.isCleared && (await directories.isThere(directory))
      let begun = await begin(isThere)
      if (begun === 'going') {
        if ((await closing.clear(record)) !== 'cleared')
          throw new Hindered('now', 'its directory is still in use')
        begun = await begin(false)
      }
      switch (begun) {
        case 'open':
        case 'not-permitted':
          return { kind: begun }
        case 'too-many':
          return { kind: 'too-many', most }
        case 'not-discarded':
          return { kind: 'no-change' }
        case 'expired':
        case 'not-built':
        case 'source-gone':
          return { kind: 'refused', reason: begun }
        case 'going':
          throw new Hindered('now', 'its directory is being taken away')
        case 'begun':
          break
      }
      const { bytes } = kept(
        await copies.checkpointsOf(workspace).bytesIn(last ?? origin.base, null),
      )
      const missingBytes = bytes + ROOM_BESIDE - (await directories.freeBytes(deps.copiesDirectory))
      if (missingBytes > 0) return { kind: 'no-room', missingBytes }
      try {
        return await layOutAgain(record, tenant, operation)
      } catch (error) {
        if (error instanceof NotBuilt) throw new Hindered('now', error.message)
        throw error
      }
    },

    /** How it is now is on record first, so going back can be gone back on as well. */
    async goBack(
      record: CopyRecord,
      asked: Readonly<{ checkpoint: CheckpointId; base: CheckpointId }> | 'before-it-went-back',
    ): Promise<CopyGoneBack> {
      const { copy, workspace, origin, more } = record
      const to = asked === 'before-it-went-back' ? more.wentBack : asked
      if (to === null) return { kind: 'refused', reason: 'never-went-back' }
      const found = await places.find(origin.tenant, workspace, copy)
      if (found.kind !== 'place') throw new Hindered('now', found.kind)
      const stood = await early.stand(origin.tenant, copy)
      if ('missing' in stood) throw new Hindered('now', stood.missing)
      const checkpoints = copies.checkpointsOf(workspace)
      kept(await checkpoints.hold(lineOf.early(copy), [stood.checkpoint, to.checkpoint, to.base]))
      const taking: Taking = {
        left: stood.checkpoint,
        into: to.checkpoint,
        base: to.base,
        rework: null,
        brought: null,
        sinceMs: now(),
      }
      const going = { copy, tenant: origin.tenant, from: origin.base, taking, atMs: now() }
      const { kind } = committed(await store.onCopies('go-back', going))
      if (kind === 'stale') throw new Hindered('now', 'the copy changed meanwhile')
      if (kind === 'not-permitted') return { kind }
      if (kind !== 'begun') return { kind: 'refused', reason: kind }
      await early.goOn(readIn(await store.copy(copy))!, taking)
      return { kind: 'gone-back', was: stood }
    },
  }
}

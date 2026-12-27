import { randomUUID } from 'node:crypto'
import type {
  CheckpointId,
  CopyBroughtBack,
  CopyGoneBack,
  CopyTerms,
  InstanceId,
  OperationId,
  SeenAt,
} from '@omne-harness/workspace-contract'
import type { CopyRecord, Taking } from '../copy-txn.ts'
import type { BringBackResult } from '../transactions/coming-back.ts'
import type { Early } from '../landing/early.ts'
import type { CopyClosing } from './closing.ts'
import { lineOf, type CopyDeps } from './dependencies.ts'
import { NotBuilt, type LayingOut } from './laying-out.ts'
import type { Places } from './places.ts'
import { settingsIn } from './settings-of-copy.ts'
import { committed, Hindered, kept, readIn } from './trouble.ts'

/** What is written beside the files while they are laid out. */
const ROOM_BESIDE = 64 * 1024 * 1024
const TRIES = 3

export function createComingBack(
  deps: CopyDeps,
  places: Places,
  parts: Readonly<{ closing: CopyClosing; laying: LayingOut; early: Early }>,
) {
  const { store, copies, directories, now } = deps
  const { closing, laying, early } = parts

  type Asked = Readonly<{
    copy: InstanceId
    tenant: string
    most: number
    operation: OperationId | null
  }>

  async function begin(asked: Asked, token: string | null, record: CopyRecord) {
    const { more, changedAtMs: asOfMs } = record
    const command = { ...asked, token, seen: more.lodging, asOfMs, atMs: now() }
    const commit = async () => committed(await store.onCopies('bring-back', command)).kind
    const kind = await commit()
    return kind === 'too-many' && (await closing.closeDone(record.origin.tenant)) > 0
      ? commit()
      : kind
  }

  /** Laid out beside its place, and only then there. Null: another was there by then. */
  async function layAnew(
    { copy, tenant, operation }: Asked,
    record: CopyRecord,
    token: string,
    seen: SeenAt,
  ): Promise<CopyBroughtBack | null> {
    const { workspace, origin, directory } = record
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
    kept(await checkpoints.takeDown(directory, seen))
    const beside = checkpoints.besideOf(directory, token)
    let own: string | null = null
    const takeOwnDown = async () => {
      await checkpoints.takeDown(beside)
      await checkpoints.takeDown(directory, { identity: own, beside: [] })
    }
    let as: Awaited<ReturnType<typeof laying.known>>
    try {
      await laying.layFiles({}, from.place, record, beside, at, settings)
      own = kept(await checkpoints.standingAt(beside)).identity
      const { kind } = kept(await checkpoints.moveIn({ beside, directory }))
      if (kind === 'occupied') {
        await takeOwnDown()
        return null
      }
      as = await laying.known(from.place, directory)
    } catch (error) {
      await takeOwnDown()
      // Whoever asked after this one takes what is laid out here out of its way: that is no trouble of the disk.
      const now = readIn(await store.copy(copy))?.more.lodging
      if (now?.kind === 'coming' && now.token === token) throw error
      return null
    }
    const back = { ...as, copy, tenant, token, operation, atMs: now() }
    const answer = await store.onCopies('came-back', back)
    if (answer.kind === 'committed' && answer.value.kind === 'open') return { kind: 'open' }
    // It may be a copy again though the answer was lost: what is on record decides whose directory that is.
    const { state } = readIn(await store.copy(copy)) ?? record
    const { identity } = kept(await checkpoints.standingAt(directory))
    if (state.kind !== 'closed' && identity === own) return { kind: 'open' }
    await takeOwnDown()
    return null
  }

  const answered = (
    kind: Exclude<BringBackResult['kind'], 'begun' | 'not-there'>,
    most: number,
  ): CopyBroughtBack => {
    switch (kind) {
      case 'open':
      case 'not-permitted':
        return { kind }
      case 'too-many':
        return { kind, most }
      case 'not-discarded':
        return { kind: 'no-change' }
      case 'expired':
      case 'not-built':
      case 'source-gone':
        return { kind: 'refused', reason: kind }
    }
  }

  async function once(asked: Asked): Promise<CopyBroughtBack | null> {
    const record = readIn(await store.copy(asked.copy))
    if (record === null) return { kind: 'not-permitted' }
    const { workspace, directory, origin, last, more } = record
    const checkpoints = copies.checkpointsOf(workspace)
    const seen = kept(await checkpoints.standingAt(directory))
    if (more.lodging.kind === 'whole' && seen.identity !== null) {
      const kind = await begin(asked, null, record)
      return kind === 'begun' || kind === 'not-there' ? null : answered(kind, asked.most)
    }
    const { bytes } = kept(await checkpoints.bytesIn(last ?? origin.base, null))
    const missingBytes = bytes + ROOM_BESIDE - (await directories.freeBytes(deps.copiesDirectory))
    if (missingBytes > 0) return { kind: 'no-room', missingBytes }
    const token = randomUUID()
    const kind = await begin(asked, token, record)
    if (kind === 'begun') return layAnew(asked, record, token, seen)
    return kind === 'not-there' ? null : answered(kind, asked.most)
  }

  return {
    /** Asked for by several at once, one lays it out: whoever is behind finds it there. */
    async bringBack(
      { copy }: Pick<CopyRecord, 'copy'>,
      tenant: string,
      { most }: CopyTerms,
      operation: OperationId | null,
    ): Promise<CopyBroughtBack> {
      return closing.alone(copy, async () => {
        try {
          for (let left = TRIES; left > 0; left -= 1) {
            const answer = await once({ copy, tenant, most, operation })
            if (answer !== null) return answer
          }
        } catch (error) {
          if (error instanceof NotBuilt) throw new Hindered('now', error.message)
          throw error
        }
        throw new Hindered('now', 'others bring it back or take it away')
      })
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

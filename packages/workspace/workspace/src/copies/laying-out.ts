import {
  reason,
  type CheckpointId,
  type Checkpoints,
  type CopyBuilding,
  type CopyNotBuilt,
  type CopySettings,
  type CopyTerms,
  type InstanceId,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import type { CopyRecord } from '../copy-txn.ts'
import { recognise } from '../gate.ts'
import type { BeginCopyCommand } from '../transactions/copies.ts'
import { BUILD_WITHIN_MS, type CopyClosing } from './closing.ts'
import { lineOf, type CopyDeps } from './dependencies.ts'
import type { Place } from './places.ts'
import { committed, Hindered, kept, readIn } from './trouble.ts'
import { viewOf } from './view.ts'

const LOCAL = '.omne.local' as RelativePath
const OLDEST_TOLD = 5
const TOO_MANY = reason('too-many-copies')

export class NotBuilt extends Error {
  readonly refusal: CopyNotBuilt
  constructor(refusal: CopyNotBuilt) {
    super(refusal.why)
    this.refusal = refusal
  }
}

export type BuildTold = Readonly<{ building?: (now: CopyBuilding) => void; signal?: AbortSignal }>

/** One copy, from its place among those the tenant may have to an instance like any other. */
export function createLayingOut(deps: CopyDeps, closing: CopyClosing) {
  const { store, copies, directories, now } = deps

  function expectWanted({ signal }: BuildTold, untilMs = Number.POSITIVE_INFINITY): void {
    if (signal?.aborted === true || now() > untilMs) throw new NotBuilt({ why: 'stopped' })
  }

  /** Those that are done with make room before anybody is refused. */
  async function begin({ most }: CopyTerms, command: BeginCopyCommand): Promise<CopyRecord> {
    const commit = async () => committed(await store.onCopies('begin-copy', command))
    let begun = await commit()
    if (begun.kind === 'not-performed' && begun.reason === TOO_MANY)
      if ((await closing.closeDone(command.tenant)) > 0) begun = await commit()
    if (begun.kind === 'done') return readIn(await store.copy(begun.value.copy))!
    if (begun.kind !== 'not-performed') throw new Hindered('never', begun.kind)
    if (begun.reason !== TOO_MANY) throw new Hindered('never', begun.reason)
    const oldest = (await closing.openOf(command.tenant))
      .toSorted((one, other) => one.changedAtMs - other.changedAtMs)
      .slice(0, OLDEST_TOLD)
      .map(viewOf)
    throw new NotBuilt({ why: 'too-many', most, oldest })
  }

  async function giveUp(record: CopyRecord, why: string): Promise<void> {
    deps.diagnose(`the copy ${record.copy} was not built: ${why}`)
    try {
      const closed = await closing.close({
        copy: record.copy,
        tenant: record.origin.tenant,
        why: { kind: 'not-built', reason: why },
        keepMs: 0,
        asOf: null,
      })
      if (closed.kind !== 'closed') return
      await closing.clear(closed.copy)
      await copies.checkpointsOf(record.workspace).release(lineOf.copy(record.copy))
    } catch (error) {
      deps.diagnose(
        `the copy ${record.copy} that was not built is left: ${(error as Error).message}`,
      )
    }
  }

  async function recordedNow(
    copy: InstanceId,
    { root, as }: Place,
    checkpoints: Checkpoints,
  ): Promise<CheckpointId> {
    const asked = { directory: root.root, as, line: lineOf.early(copy) }
    return kept(await checkpoints.record({ ...asked, leavesRepositoriesOut: true })).checkpoint
  }

  /** The files of a checkpoint as a working copy, and beside them what is in none. */
  async function layFiles(
    told: BuildTold,
    place: Place,
    { copy, workspace, origin, more }: CopyRecord,
    directory: string,
    from: CheckpointId,
    settings: CopySettings,
  ): Promise<readonly RelativePath[]> {
    const untilMs = now() + BUILD_WITHIN_MS
    const checkpoints = copies.checkpointsOf(workspace)
    const source = place.root.root
    kept(await checkpoints.hold(lineOf.copy(copy), [from]))
    told.building?.({ source: origin.source, at: 'laying-out' })
    const of = place.as === 'working-copy' ? source : null
    const laid = kept(await checkpoints.lay({ checkpoint: from, directory, of }))
    if (laid.kind === 'occupied') throw new Hindered('now', 'the place for the copy is taken')
    expectWanted(told, untilMs)
    told.building?.({ source: origin.source, at: 'bringing' })
    const paths = [LOCAL, ...settings.bring.filter(path => path !== LOCAL)]
    const but = more.notBrought ?? []
    const asked = { from: source, to: directory, paths, but }
    const { brought, left } = await directories.bring(asked)
    const isMore = brought.some(path => path !== LOCAL)
    // Only what is ignored there now is brought: anything else its people and its agents share.
    const unlessIn = isMore ? await recordedNow(copy, place, checkpoints) : null
    const leaving = { directory, as: place.as, paths: [...brought, ...but] }
    kept(await checkpoints.leaveOut({ ...leaving, ...(unlessIn !== null && { unlessIn }) }))
    expectWanted(told, untilMs)
    return left.filter(path => path !== LOCAL)
  }

  async function known({ type }: Place, directory: string) {
    const recognised = await recognise(type, directory)
    if ('unavailable' in recognised) throw new Hindered('now', recognised.unavailable)
    if ('refused' in recognised) throw new Hindered('never', recognised.refused)
    const { material, occupancy } = recognised.ok
    return { material, occupancy }
  }

  /** From here on there is a record of it, so that whatever is made can be taken away again. */
  async function layOut(
    told: BuildTold,
    place: Place,
    record: CopyRecord,
    settings: CopySettings,
  ): Promise<readonly RelativePath[]> {
    const { start, tenant } = record.origin
    const { copy, directory } = record
    const left = await layFiles(told, place, record, directory, start, settings)
    const stored = {
      ...(await known(place, directory)),
      copy,
      tenant,
      node: deps.node,
      address: directory,
    }
    const built = committed(await store.onCopies('copy-built', { ...stored, atMs: now() }))
    if (built.kind !== 'built') throw new Hindered('never', built.kind)
    return left
  }

  return { expectWanted, begin, layFiles, known, layOut, giveUp }
}
export type LayingOut = ReturnType<typeof createLayingOut>

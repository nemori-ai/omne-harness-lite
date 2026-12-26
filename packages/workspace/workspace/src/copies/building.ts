import { basename, join } from 'node:path'
import type { Access } from '@omne-harness/legal-identity'
import {
  operationId,
  reason,
  ROOT_PATH,
  type CheckpointId,
  type CopiesBuilt,
  type CopyBuilding,
  type CopyLeftOut,
  type CopyNotBuilt,
  type CopySettings,
  type CopyTerms,
  type LineOfWork,
  type OperationId,
  type RelativePath,
  type RootInCopy,
  type RootOfWork,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import type { CopyRecord } from '../copy-txn.ts'
import { digestOf, recognise, tenantText, unavailable, workspaceText } from '../gate.ts'
import { BUILD_WITHIN_MS, type CopyClosing } from './closing.ts'
import { lineOf, type CopyDeps } from './dependencies.ts'
import type { Place, Places } from './places.ts'
import { cover, type Covered, type RootPlaced } from './roots.ts'
import { settingsIn } from './settings-of-copy.ts'
import { committed, Hindered, kept, readIn } from './trouble.ts'
import { viewOf } from './view.ts'

/** What git writes beside the files, and what is written while they are laid out. */
const ROOM_BESIDE = 64 * 1024 * 1024
const LOCAL = '.omne.local' as RelativePath
const OLDEST_TOLD = 5
const TOO_MANY = reason('too-many-copies')

export type BuildAsked = Readonly<{
  operation: OperationId
  line: LineOfWork
  name: string
  roots: readonly RootOfWork[]
}>
export type BuildTold = Readonly<{ building?: (now: CopyBuilding) => void; signal?: AbortSignal }>

class Conflict extends Error {}
class NotBuilt extends Error {
  readonly refusal: CopyNotBuilt
  constructor(refusal: CopyNotBuilt) {
    super(refusal.why)
    this.refusal = refusal
  }
}

type Building = Readonly<{
  tenant: string
  asked: BuildAsked
  told: BuildTold
  terms: CopyTerms
}>

type OneBuilt = Readonly<{
  record: CopyRecord
  isNew: boolean
  settings: CopySettings
  leftOut: CopyLeftOut
}>

const askedName = (name: string) => name.replace(/\s+/gu, ' ').trim()

export function createBuilding(deps: CopyDeps, places: Places, closing: CopyClosing) {
  const { store, copies, directories, now } = deps

  /** A name of its own for each copy of the group, the same whenever the group is asked for. */
  const operationOf = (operation: OperationId, { at }: Place) =>
    operationId(`copy-${digestOf([operation, at.instance])}`)!

  async function settingsFor(
    { tenant }: Building,
    { at }: Place,
    workspace: string,
    of: CheckpointId,
  ) {
    const checkpoints = copies.checkpointsOf(workspace)
    const source = at.instance
    const read = await settingsIn({ ...deps, places }, checkpoints, of, {
      tenant,
      workspace,
      source,
    })
    if (read.kind === 'unreadable')
      throw new NotBuilt({ why: 'settings-unreadable', file: read.file, reason: read.reason })
    if (read.settings.check !== null)
      throw new NotBuilt({ why: 'has-check', command: read.settings.check })
    return read.settings
  }

  async function expectRoom(bytes: number): Promise<void> {
    const free = await directories.freeBytes(deps.copiesDirectory)
    const missingBytes = bytes + ROOM_BESIDE - free
    if (missingBytes > 0) throw new NotBuilt({ why: 'no-room', missingBytes })
  }

  function expectWanted({ signal }: BuildTold, untilMs = Number.POSITIVE_INFINITY): void {
    if (signal?.aborted === true || now() > untilMs) throw new NotBuilt({ why: 'stopped' })
  }

  /** Those that are done with make room before anybody is refused. */
  async function begin(
    { tenant, terms }: Building,
    command: Parameters<typeof store.onCopies<'begin-copy'>>[1],
  ): Promise<CopyRecord> {
    const commit = async () => committed(await store.onCopies('begin-copy', command))
    let begun = await commit()
    if (begun.kind === 'not-performed' && begun.reason === TOO_MANY)
      if ((await closing.closeDone(tenant)) > 0) begun = await commit()
    if (begun.kind === 'done') return readIn(await store.copy(begun.value.copy))!
    if (begun.kind !== 'not-performed') throw new Hindered('never', begun.kind)
    if (begun.reason !== TOO_MANY) throw new Hindered('never', begun.reason)
    const oldest = (await closing.openOf(tenant))
      .toSorted((one, other) => one.changedAtMs - other.changedAtMs)
      .slice(0, OLDEST_TOLD)
      .map(viewOf)
    throw new NotBuilt({ why: 'too-many', most: terms.most, oldest })
  }

  async function giveUp(record: CopyRecord, why: string): Promise<void> {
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

  /** From here on there is a record of it, so that whatever is made can be taken away again. */
  async function layOut(
    building: Building,
    { place }: RootPlaced,
    record: CopyRecord,
    settings: CopySettings,
  ): Promise<readonly RelativePath[]> {
    const { told } = building
    const untilMs = now() + BUILD_WITHIN_MS
    const checkpoints = copies.checkpointsOf(record.workspace)
    const { directory, origin } = record
    const source = place.root.root
    kept(await checkpoints.hold(lineOf.copy(record.copy), [origin.start]))
    told.building?.({ source: origin.source, at: 'laying-out' })
    const of = place.as === 'working-copy' ? source : null
    const laid = kept(await checkpoints.lay({ checkpoint: origin.start, directory, of }))
    if (laid.kind === 'occupied') throw new Hindered('now', 'the place for the copy is taken')
    expectWanted(told, untilMs)
    told.building?.({ source: origin.source, at: 'bringing' })
    const paths = [LOCAL, ...settings.bring.filter(path => path !== LOCAL)]
    const left = await directories.bring({ from: source, to: directory, paths })
    const recognised = await recognise(place.type, directory)
    if ('unavailable' in recognised) throw new Hindered('now', recognised.unavailable)
    if ('refused' in recognised) throw new Hindered('never', recognised.refused)
    expectWanted(told, untilMs)
    const { material, occupancy } = recognised.ok
    const {
      copy,
      origin: { tenant },
    } = record
    const stored = { copy, tenant, node: deps.node, address: directory, occupancy, material }
    const built = committed(await store.onCopies('copy-built', { ...stored, atMs: now() }))
    if (built.kind !== 'built') throw new Hindered('never', built.kind)
    return left.filter(path => path !== LOCAL)
  }

  async function knownFor(
    { tenant }: Building,
    operation: OperationId,
    digest: string,
  ): Promise<CopyRecord | null> {
    const known = readIn(await store.operation(tenant, operation))
    if (known === null) return null
    if (known.digest !== digest) throw new Conflict()
    const { copy } = known.value as Readonly<{ copy: string }>
    const record = readIn(await store.copy(copy))
    if (record === null || record.state.kind === 'closed') throw new NotBuilt({ why: 'stopped' })
    // Whoever builds it is another process, or none any more: either way this one is not to.
    if (record.state.kind === 'building') throw new Hindered('now', 'the copy is being built')
    return record
  }

  async function buildOne(building: Building, { outer }: Covered): Promise<OneBuilt> {
    const { tenant, asked, told, terms } = building
    const { place } = outer
    const source = place.at.instance
    const workspace = workspaceText(place.at.workspace)!
    const operation = operationOf(asked.operation, place)
    const digest = digestOf({ workspace, source, line: asked.line })
    const checkpoints = copies.checkpointsOf(workspace)
    const known = await knownFor(building, operation, digest)
    if (known !== null)
      return {
        record: known,
        isNew: false,
        settings: await settingsFor(building, place, workspace, known.origin.start),
        leftOut: { source, repositories: [], notBrought: [] },
      }

    told.building?.({ source, at: 'recording' })
    const line = lineOf.source(source)
    const recording = { directory: place.root.root, as: place.as, line }
    const recorded = kept(await checkpoints.record(recording, told.signal))
    expectWanted(told)
    const start = recorded.checkpoint
    const settings = await settingsFor(building, place, workspace, start)
    await expectRoom(kept(await checkpoints.bytesIn(start)).bytes)
    const copy = deps.minting.instance()
    const record = await begin(building, {
      tenant,
      operation,
      digest,
      copy,
      workspace,
      origin: { source, start, base: start, line: asked.line, name: askedName(asked.name) },
      branch: place.checkout?.branch ?? null,
      directory: join(deps.copiesDirectory, copy, basename(place.root.root) || 'copy'),
      most: terms.most,
      atMs: now(),
    })
    try {
      const notBrought = await layOut(building, outer, record, settings)
      await checkpoints.release(line)
      const repositories = recorded.repositoriesLeftOut
      return {
        record: readIn(await store.copy(copy))!,
        isNew: true,
        settings,
        leftOut: { source, repositories, notBrought },
      }
    } catch (error) {
      await giveUp(record, (error as Error).message)
      throw error
    }
  }

  /** Where the roots of one copy are in it. A root that is not in its checkpoint is not there at all. */
  async function rootsIn({ inside }: Covered, built: OneBuilt): Promise<readonly RootInCopy[]> {
    const { copy, directory, workspace, origin } = built.record
    const found = await places.find(origin.tenant, workspace, copy)
    if (found.kind !== 'place') throw new Hindered('now', 'the copy cannot be found')
    const { root } = found.place
    return Promise.all(
      inside.map(async ({ root: { asked: of }, below }) => {
        const isEmpty = built.leftOut.repositories.some(
          path => below === path || below.startsWith(`${path}/`),
        )
        const there = await deps.contents.stat({ ...root, path: below })
        if (isEmpty || there.kind !== 'read' || there.value.kind !== 'directory')
          throw new NotBuilt({
            why: 'unsupported',
            reason: `${below} is another root of this work, and it is not part of the copy it lies in`,
          })
        return {
          of,
          copy,
          below,
          directory: below === ROOT_PATH ? directory : join(directory, ...below.split('/')),
        }
      }),
    )
  }

  async function buildAll(
    building: Building,
    placed: readonly RootPlaced[],
  ): Promise<Extract<CopiesBuilt, { kind: 'built' }>> {
    const { copies: covered, asTheyAre } = cover(placed)
    const built: OneBuilt[] = []
    const roots: RootInCopy[] = asTheyAre.map(({ asked: of, place }) => ({
      of,
      copy: null,
      below: ROOT_PATH,
      directory: place.root.root,
    }))
    try {
      for (const each of covered) {
        const one = await buildOne(building, each)
        built.push(one)
        roots.push(...(await rootsIn(each, one)))
      }
    } catch (error) {
      for (const { record, isNew } of built)
        if (isNew) await giveUp(record, 'another was not built')
      throw error
    }
    return {
      kind: 'built',
      roots: placed.map(({ asked }) => roots.find(({ of }) => of === asked)!),
      leftOut: built
        .map(({ leftOut }) => leftOut)
        .filter(({ repositories, notBrought }) => repositories.length + notBrought.length > 0),
      prepare: built.flatMap(({ record, settings: { prepare } }) =>
        prepare === null ? [] : { copy: record.copy, command: prepare },
      ),
    }
  }

  return async function build<P>(
    instances: Pick<WorkspaceInstances<P>, 'verify'>,
    access: Access<P>,
    asked: BuildAsked,
    told: BuildTold,
  ): Promise<CopiesBuilt> {
    const tenant = tenantText(access)
    if (tenant === null) return { kind: 'not-permitted' }
    if (asked.roots.length === 0 || askedName(asked.name) === '')
      return { kind: 'refused', refusal: { why: 'bad-request' } }
    try {
      const terms = await deps.terms(access.tenant)
      if (terms === null) return unavailable('copy-settings')
      kept(await copies.support())
      const placed: RootPlaced[] = []
      for (const root of asked.roots) {
        const verified = await instances.verify(access, root)
        if (verified.kind !== 'attachable') return verified
        const found = await places.find(tenant, workspaceText(root.workspace) ?? '', root.instance)
        if (found.kind === 'gone')
          return { kind: 'instance-unavailable', reason: reason(found.reason) }
        if (found.kind !== 'place') return found
        const above = readIn(await store.copy(root.instance))
        if (above !== null && above.origin.tenant !== tenant) return { kind: 'not-permitted' }
        placed.push({ asked: root, place: found.place })
      }
      return await buildAll({ tenant, asked, told, terms }, placed)
    } catch (error) {
      if (error instanceof NotBuilt) return { kind: 'refused', refusal: error.refusal }
      if (error instanceof Conflict) return { kind: 'conflict' }
      if (told.signal?.aborted === true) return { kind: 'refused', refusal: { why: 'stopped' } }
      if (!(error instanceof Hindered)) return unavailable(String(error))
      return error.is === 'never'
        ? { kind: 'refused', refusal: { why: 'unsupported', reason: error.message } }
        : unavailable(error.message)
    }
  }
}

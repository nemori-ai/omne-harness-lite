import { basename, join } from 'node:path'
import type { Access } from '@omne-harness/legal-identity'
import {
  operationId,
  reason,
  ROOT_PATH,
  type CheckpointId,
  type CopiesBuilt,
  type CopyLeftOut,
  type CopySettings,
  type CopyTerms,
  type LineOfWork,
  type OperationId,
  type RootInCopy,
  type RootOfWork,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import type { CopyRecord } from '../copy-txn.ts'
import { digestOf, tenantText, unavailable, workspaceText } from '../gate.ts'
import type { CopyClosing } from './closing.ts'
import { lineOf, type CopyDeps } from './dependencies.ts'
import { createLayingOut, NotBuilt, type BuildTold, type LayingOut } from './laying-out.ts'
import type { Place, Places } from './places.ts'
import { cover, type Covered, type RootPlaced } from './roots.ts'
import { settingsIn } from './settings-of-copy.ts'
import { Hindered, kept, readIn } from './trouble.ts'

/** What git writes beside the files, and what is written while they are laid out. */
const ROOM_BESIDE = 64 * 1024 * 1024

export type BuildAsked = Readonly<{
  operation: OperationId
  line: LineOfWork
  name: string
  roots: readonly RootOfWork[]
}>
class Conflict extends Error {}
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

/** A name of its own for each copy of the group, the same whenever the group is asked for. */
const operationOf = (operation: OperationId, { at }: Place) =>
  operationId(`copy-${digestOf([operation, at.instance])}`)!

function createOneBuilding(deps: CopyDeps, places: Places, laying: LayingOut) {
  const { store, copies, directories, now } = deps
  const { begin, expectWanted, giveUp, layOut } = laying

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

  return async function buildOne(building: Building, { outer }: Covered): Promise<OneBuilt> {
    const { tenant, asked, told, terms } = building
    const { place, isCopy } = outer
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
    await expectRoom(kept(await checkpoints.bytesIn(start, null)).bytes)
    const copy = deps.minting.instance()
    const record = await begin(terms, {
      tenant,
      operation,
      digest,
      copy,
      workspace,
      origin: { source, start, base: start, line: asked.line, name: askedName(asked.name) },
      branch: isCopy ? null : (place.checkout?.branch ?? place.checkout?.detachedAt ?? null),
      directory: join(deps.copiesDirectory, copy, basename(place.root.root) || 'copy'),
      as: place.as,
      most: terms.most,
      atMs: now(),
    })
    try {
      const notBrought = await layOut(told, place, record, settings)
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
}

export function createBuilding(deps: CopyDeps, places: Places, closing: CopyClosing) {
  const { store, copies } = deps
  const laying = createLayingOut(deps, closing)
  const buildOne = createOneBuilding(deps, places, laying)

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
        if (isNew) await laying.giveUp(record, 'another was not built')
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
        placed.push({ asked: root, place: found.place, isCopy: above !== null })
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

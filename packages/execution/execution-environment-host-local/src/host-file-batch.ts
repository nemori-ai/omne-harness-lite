import { openFileDirectory } from './open-file-directory.ts'
import { isUnmet, refusedFor, type FileChanges } from './content-swap/file-changes.ts'
import { contentOf, meets } from './content-swap/file-content.ts'
import type { Condition } from './content-swap/file-swap.ts'
import { readFlags, type HeldDirectory, type Place } from './content-swap/held-directory.ts'
import type { NameGuard } from './content-swap/name-guard.ts'
import { isSame, openedAt, replacementFailure, statAt } from './content-swap/places.ts'
import type { LeftoverDiagnostic } from './content-swap/side-clearing.ts'
import { sideNames } from './content-swap/side-names.ts'
import { moveInPlace, renameInPlace, unlinkOwn, writeStaged } from './content-swap/staged-file.ts'
import { forPath, TurnOver } from './content-swap/turn-work.ts'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tenantCodec } from '@omne-harness/legal-identity'
import type {
  FacilityReason,
  FacilityResult,
  FileBatchEntry,
  FileBatchOutcome,
  FileBatchRecognition,
  FileBatchRef,
  FileSetAside,
  FileSetAsideAt,
  FileSetAsideFull,
  FileSystemFacility,
  FileVersion,
} from '@omne-harness/execution-environment-contract'
import {
  changeFailure,
  errorCode,
  failed,
  gate,
  isHostPath,
  nothingBelow,
  pathWithoutTrailingSlash,
  reject,
  tokenOf,
  unknown,
  versionOf,
  type CloseHandle,
  type FileStats,
  type ScopedPaths,
} from './host-paths.ts'

export type FileBatchEnvironment = Readonly<{
  paths: ScopedPaths
  guard: NameGuard
  changes: Pick<FileChanges, 'conditionAt' | 'replaceStaged'>
  stateDirectory: string | undefined
  generation: string
  running: Set<string>
  sealed(): boolean
  close: CloseHandle
  drain(): Promise<void>
  diagnose?: ((diagnostic: HostFileDiagnostic) => void) | undefined
}>

export type HostFileDiagnostic =
  | Readonly<{
      kind: 'temporaryFileRemains'
      batch: string
      path: string
      temporary: string
      code?: string
    }>
  | LeftoverDiagnostic
  | Readonly<{ kind: 'madeElsewhere'; path: string; requestId: string }>
  | Readonly<{
      /** A request refused unavailable because of what the host lacks: which of it, for which request. */
      kind: 'filesUnavailable'
      source: 'prerequisite' | 'helper' | 'root' | 'state'
      operation: string
      requestId: string
    }>

type Files = FileSystemFacility<unknown>
type CommitRequest = Parameters<Files['commitBatch']>[0]
type RecoverRequest = Parameters<Files['recoverBatch']>[0]

export type FileBatch = Pick<Files, 'commitBatch' | 'recoverBatch'>

export type VersionedEntry = Extract<FileBatchEntry, { expectedVersion: FileVersion | null }>
export type VersionedCommit = Omit<CommitRequest, 'entries'> &
  Readonly<{ entries: readonly VersionedEntry[] }>
export type VersionedFileBatch = Pick<FileBatch, 'recoverBatch'> &
  Readonly<{ commitBatch(request: VersionedCommit): ReturnType<FileBatch['commitBatch']> }>

type ManifestEntry = Readonly<{
  path: string
  named: string
  expectedVersion: string | null
  sha256: string
  size: number
  temp: string
}>

type ManifestState = 'staging' | 'publishing' | 'committed' | 'conflict'

export type Manifest = Readonly<{
  version: 1
  id: string
  generation: string
  tenant: string
  state: ManifestState
  entries: readonly ManifestEntry[]
  receipts: readonly string[]
}>

const batchIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u
const manifestStates: readonly string[] = ['staging', 'publishing', 'committed', 'conflict']

const digestOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}

function isManifestEntry(value: unknown): value is ManifestEntry {
  return (
    isRecord(value) &&
    typeof value['path'] === 'string' &&
    typeof value['named'] === 'string' &&
    (value['expectedVersion'] === null || typeof value['expectedVersion'] === 'string') &&
    typeof value['sha256'] === 'string' &&
    typeof value['size'] === 'number' &&
    typeof value['temp'] === 'string'
  )
}

function isManifest(value: unknown): value is Manifest {
  return (
    isRecord(value) &&
    value['version'] === 1 &&
    typeof value['id'] === 'string' &&
    typeof value['generation'] === 'string' &&
    typeof value['tenant'] === 'string' &&
    typeof value['state'] === 'string' &&
    manifestStates.includes(value['state']) &&
    Array.isArray(value['entries']) &&
    value['entries'].every(isManifestEntry) &&
    Array.isArray(value['receipts']) &&
    value['receipts'].every(receipt => typeof receipt === 'string')
  )
}

export async function writeManifest(file: string, manifest: Manifest): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`
  const handle = await open(
    temporary,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
    0o600,
  )
  try {
    await handle.writeFile(JSON.stringify(manifest))
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await rename(temporary, file)
  } catch (error) {
    await unlink(temporary).catch(() => undefined)
    throw error
  }
}

type Entries = CommitRequest['entries']
type Located = Place & Readonly<{ entry: FileBatchEntry }>
type Replaced = Readonly<{ stat: FileStats; condition: Condition | undefined }>

/** What is to be put at one name: over `was`, or where there is nothing. */
type Staged = Place &
  Readonly<{
    path: string
    bytes: Uint8Array
    named: string
    temp: string
    was: Replaced | undefined
  }>
type Ready = Staged & Readonly<{ staged: FileStats }>

type Stop = 'conflict' | 'closed' | 'effectUnknown' | 'unavailable'

type Recorded = Readonly<{ manifest: Manifest; file: string; receipts: string[] }>
type Publication = Readonly<{
  receipts: readonly string[]
  kept: readonly FileSetAsideAt[]
  leftover: readonly FileSetAsideAt[]
  stop: Stop | undefined
  at: number
}>

function outcomeOf(requestId: string, value: FileBatchOutcome): FacilityResult<FileBatchOutcome> {
  return { kind: 'done', requestId, value }
}

const withLeftover = (
  answer: FacilityResult<FileBatchOutcome>,
  cleared: readonly FileSetAsideAt[],
): FacilityResult<FileBatchOutcome> =>
  answer.kind === 'done' && cleared.length > 0
    ? {
        ...answer,
        value: { ...answer.value, leftover: [...cleared, ...(answer.value.leftover ?? [])] },
      }
    : answer

const asideOf = ({ kept, leftover }: Pick<Publication, 'kept' | 'leftover'>) => ({
  ...(kept.length > 0 && { kept }),
  ...(leftover.length > 0 && { leftover }),
})

/** How far a batch has come, for whoever answers before it has come to its end. */
type Progress = { batch?: FileBatchRef; readonly published: string[] }

function answerOver(
  requestId: string,
  { batch, published }: Progress,
  error: unknown,
): FacilityResult<FileBatchOutcome> {
  if (batch === undefined || !(error instanceof TurnOver)) return unknown(requestId)
  return outcomeOf(requestId, {
    batch,
    published: [...published],
    ...asideOf(error),
    kind: 'unknown',
    reason: 'effectUnknown',
  })
}

export function entriesRefusal(entries: Entries): FacilityReason | undefined {
  if (entries.length === 0) return 'invalidInput'
  const targets = entries.map(entry => entry.path)
  if (!targets.every(isHostPath)) return 'invalidInput'
  if (targets.some(target => target.length > 1 && target.endsWith('/'))) return 'invalidInput'
  if (entries.some(entry => entry.named === null || entry.named.token === ''))
    return 'notAuthorized'
  if (new Set(targets.map(pathWithoutTrailingSlash)).size !== targets.length) return 'invalidInput'
  return undefined
}

export function recoverRefusalOf(
  request: RecoverRequest,
  stateDirectory: string | undefined,
): FacilityReason | undefined {
  if (request.binding.kind !== 'host_machine') return 'unsupported'
  if (!batchIdPattern.test(request.batch.id)) return 'invalidInput'
  return stateDirectory === undefined ? 'unavailable' : undefined
}

async function targetRefusal(
  requestId: string,
  { entry, parent }: Located,
  existing: FileStats | undefined,
): Promise<FacilityResult<never> | undefined> {
  const named = entry.named?.token
  const version = 'expectedVersion' in entry ? entry.expectedVersion : undefined
  if (version === null) {
    if (tokenOf(await parent.stat()).token !== named) return reject(requestId, 'conflict')
    return existing === undefined ? undefined : reject(requestId, 'conflict')
  }
  if (existing === undefined) return reject(requestId, 'notFound')
  if (tokenOf(existing).token !== named) return reject(requestId, 'conflict')
  if (!existing.isFile() || existing.nlink > 1n) return reject(requestId, 'unsupported')
  return version === undefined || versionOf(existing) === version
    ? undefined
    : reject(requestId, 'conflict')
}

async function stageItem(item: Staged, close: CloseHandle, staged: Ready[]): Promise<void> {
  const { parent, name, temp, bytes, was } = item
  const like = was && { name, stat: was.stat }
  await writeStaged({ parent, name: temp }, { bytes, executable: undefined }, like, {
    close,
    onCreated: async created => {
      staged.push({ ...item, staged: created })
    },
    onLeft: left => {
      if (staged.at(-1)?.temp === temp) staged[staged.length - 1] = { ...item, staged: left }
    },
  })
  await parent.mayTake(temp)
}

async function discardAll(items: readonly Ready[]): Promise<boolean> {
  let all = true
  for (const item of items)
    try {
      await unlinkOwn({ parent: item.parent, name: item.temp }, item.staged)
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') all = false
    }
  return all
}

async function publishOnVersion(item: Ready, was: FileStats): Promise<Stop | undefined> {
  try {
    const current = await statAt(item)
    if (
      current === undefined ||
      tokenOf(current).token !== item.named ||
      versionOf(current) !== versionOf(was)
    )
      return 'conflict'
    await renameInPlace(item, item.staged)
    await item.parent.sync()
    return undefined
  } catch {
    return 'effectUnknown'
  }
}

async function removeLeft(
  item: Ready,
  batch: string,
  report: (diagnostic: HostFileDiagnostic) => void,
): Promise<void> {
  try {
    await item.parent.remove(item.temp)
  } catch (error) {
    const code = errorCode(error)
    if (code !== 'ENOENT')
      report({
        kind: 'temporaryFileRemains',
        batch,
        path: item.path,
        temporary: item.temp,
        ...(code === undefined ? {} : { code }),
      })
  }
}

async function publishNew(
  item: Ready,
  batch: string,
  report: (diagnostic: HostFileDiagnostic) => void,
): Promise<Stop | undefined> {
  let isLeft: boolean
  try {
    isLeft = (await moveInPlace(item, item.staged)) === 'linked'
  } catch (error) {
    return errorCode(error) === 'EEXIST' ? 'conflict' : 'effectUnknown'
  }
  if (isLeft) await removeLeft(item, batch, report)
  return item.parent.sync().then(
    () => undefined,
    () => 'effectUnknown' as const,
  )
}

export function isBatchOf(manifest: Manifest, tenant: string, batch: FileBatchRef): boolean {
  return (
    manifest.tenant === tenant &&
    manifest.id === batch.id &&
    manifest.generation === batch.generation
  )
}

export async function loadManifest(file: string): Promise<Manifest | 'absent' | 'unreadable'> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? 'absent' : 'unreadable'
  }
  return isManifest(parsed) ? parsed : 'unreadable'
}

export function batchRecognitionState(
  manifest: Manifest,
  receipts: number,
  generation: string,
  running: ReadonlySet<string>,
): FileBatchRecognition['state'] {
  if (receipts === manifest.entries.length) return 'complete'
  if (manifest.state === 'conflict') return 'conflict'
  if (manifest.generation !== generation) return 'interrupted'
  return running.has(manifest.id) ? 'pending' : 'partial'
}

const manifestLocation = (stateDirectory: string | undefined, tenant: string, id: string) => {
  const directory = join(
    stateDirectory ?? '',
    'batches',
    createHash('sha256').update(tenant).digest('hex'),
  )
  return { directory, file: join(directory, `${id}.json`) }
}

function createBatchRecovery(env: FileBatchEnvironment): FileBatch['recoverBatch'] {
  async function recoverBatch(request: RecoverRequest): ReturnType<FileBatch['recoverBatch']> {
    const { requestId, batch } = request
    const unsound = recoverRefusalOf(request, env.stateDirectory)
    if (unsound !== undefined) return reject(requestId, unsound)
    await env.drain()
    // Recovery finds the entries of the batch below the write root it wrote them under.
    if (!(await env.paths('write').available())) return reject(requestId, 'unavailable')
    const tenant = tenantCodec.encode(request.access.tenant)
    if (!tenant.ok) return reject(requestId, 'notAuthorized')

    const loaded = await loadManifest(
      manifestLocation(env.stateDirectory, tenant.value, batch.id).file,
    )
    if (loaded === 'absent') return reject(requestId, 'notFound')
    if (loaded === 'unreadable') return unknown(requestId)
    if (!isBatchOf(loaded, tenant.value, batch)) return reject(requestId, 'notFound')

    const recognition = await recognize(loaded)
    return recognition === undefined
      ? unknown(requestId)
      : { kind: 'done', requestId, value: recognition }
  }

  async function recognize(manifest: Manifest): Promise<FileBatchRecognition | undefined> {
    const published = manifest.entries
      .filter(entry => manifest.receipts.includes(entry.path))
      .map(entry => entry.path)
    const matchingPrepared: string[] = []
    const conflicting: string[] = []
    for (const entry of manifest.entries) {
      if (manifest.receipts.includes(entry.path)) continue
      const seen = await observe(entry)
      if (seen === undefined) return undefined
      if (seen === 'absent') {
        if (entry.expectedVersion !== null) conflicting.push(entry.path)
      } else if (seen.matches) matchingPrepared.push(entry.path)
      else if (entry.expectedVersion === null || seen.version !== entry.expectedVersion)
        conflicting.push(entry.path)
    }
    const ref: FileBatchRef = { id: manifest.id, generation: manifest.generation }
    return {
      batch: ref,
      state: batchRecognitionState(manifest, published.length, env.generation, env.running),
      published,
      matchingPrepared,
      conflicting,
    }
  }

  async function observe(
    entry: ManifestEntry,
  ): Promise<'absent' | Readonly<{ version: string; matches: boolean }> | undefined> {
    const located = await env.paths('write').locate(entry.path)
    if (!located.ok) return nothingBelow(located.failure) ? 'absent' : undefined
    const { parent, name } = located.value
    try {
      let stat: FileStats
      try {
        stat = await parent.look(name)
      } catch (error) {
        return errorCode(error) === 'ENOENT' ? 'absent' : undefined
      }
      const version = versionOf(stat)
      if (!stat.isFile() || stat.size !== BigInt(entry.size)) return { version, matches: false }
      const handle = await parent.open(name, readFlags)
      try {
        return { version, matches: digestOf(await handle.readFile()) === entry.sha256 }
      } finally {
        await env.close(handle)
      }
    } catch {
      return undefined
    } finally {
      await env.close(parent)
    }
  }

  return recoverBatch
}

/** Looked at before anything is put in place, so that a batch that cannot be whole changes nothing. */
async function holds(place: Place, { expected }: Condition, close: CloseHandle): Promise<boolean> {
  const file = await openedAt(place)
  if (file === undefined) return false
  try {
    return meets(await contentOf(file), expected)
  } finally {
    await close(file)
  }
}

async function conditionOf(
  changes: FileBatchEnvironment['changes'],
  parent: HeldDirectory,
  was: FileStats | undefined,
  entry: FileBatchEntry,
) {
  return was !== undefined && 'expected' in entry
    ? changes.conditionAt(parent, was, entry.expected)
    : undefined
}

const STOPPED = {
  done: undefined,
  conflict: 'conflict',
  refused: 'unavailable',
  unknown: 'effectUnknown',
} as const

function noteAside(
  path: string,
  swapped: FileSetAside,
  aside: Readonly<{ kept: FileSetAsideAt[]; leftover: FileSetAsideAt[] }>,
): void {
  if (swapped.kept !== undefined) aside.kept.push({ path, kept: swapped.kept })
  if (swapped.leftover !== undefined) aside.leftover.push({ path, kept: swapped.leftover })
}

export function createHostFileBatch(env: FileBatchEnvironment): FileBatch {
  function report(diagnostic: HostFileDiagnostic): void {
    try {
      env.diagnose?.(diagnostic)
    } catch {}
  }

  async function locateAll(
    requestId: string,
    entries: Entries,
    held: HeldDirectory[],
  ): Promise<readonly Located[] | FacilityResult<never>> {
    const located: Located[] = []
    for (const entry of entries) {
      const at = await env.paths('write').locate(entry.path)
      if (!at.ok) return failed(requestId, at.failure)
      const { parent, name, isRoot } = at.value
      held.push(parent)
      if (isRoot) return reject(requestId, 'notAuthorized')
      located.push({ entry, parent, name })
    }
    return located
  }

  async function check(
    requestId: string,
    place: Located,
  ): Promise<Staged | FacilityResult<never> | FileSetAsideFull> {
    const { entry, parent, name } = place
    const existing = await statAt(place)
    const refusal = await targetRefusal(requestId, place, existing)
    if (refusal !== undefined) return refusal
    if (existing !== undefined) {
      const barred = await replacementFailure(place, env.close)
      if (barred !== undefined) return failed(requestId, barred)
    }
    const condition = await conditionOf(env.changes, parent, existing, entry)
    if (condition !== undefined && isUnmet(condition)) return refusedFor(requestId, condition)
    if (condition !== undefined && !(await holds(place, condition, env.close)))
      return reject(requestId, 'conflict')
    return {
      path: entry.path,
      bytes: entry.bytes,
      named: entry.named?.token ?? '',
      parent,
      name,
      temp: sideNames(name, parent.fold).staged,
      was: existing && { stat: existing, condition },
    }
  }

  async function checkAll(requestId: string, located: readonly Located[]) {
    const staged: Staged[] = []
    for (const place of located) {
      const checked = await check(requestId, place)
      if ('kind' in checked) return checked
      if (staged.some(({ was }) => was && checked.was && isSame(was.stat, checked.was.stat)))
        return reject(requestId, 'invalidInput')
      staged.push(checked)
    }
    return staged
  }

  async function commitBatch(
    request: CommitRequest,
  ): ReturnType<FileSystemFacility<unknown>['commitBatch']> {
    const { requestId, entries } = request
    if (request.binding.kind !== 'host_machine') return reject(requestId, 'unsupported')
    const unsound = entriesRefusal(entries)
    if (unsound !== undefined) return reject(requestId, unsound)
    if (env.stateDirectory === undefined) return reject(requestId, 'unavailable')
    await env.drain()
    const refusal = await gate(
      env.paths,
      requestId,
      entries.map(entry => ({ path: entry.path, effect: 'write' as const })),
    )
    if (refusal !== undefined) return refusal
    const tenant = tenantCodec.encode(request.access.tenant)
    if (!tenant.ok) return reject(requestId, 'notAuthorized')

    const held: HeldDirectory[] = []
    const progress: Progress = { published: [] }
    try {
      const located = await locateAll(requestId, entries, held)
      if ('kind' in located) return located
      const directories = new Map<string, string>()
      if (request.observeDirectory && !env.paths('write').rooted) {
        for (const { entry, parent } of located) {
          const directory = (await openFileDirectory(parent, true)).verifiedDirectories?.[0]
          if (directory) directories.set(entry.path, directory)
        }
      }
      const result =
        (await env.guard.alone(located, async ({ uncleared, leftover }) => {
          if (uncleared !== undefined) return refusedFor(requestId, uncleared)
          const staged = await checkAll(requestId, located)
          if ('kind' in staged) return staged
          const published = await recordAndPublish(requestId, staged, tenant.value, progress)
          return withLeftover(published, leftover)
        })) ?? reject(requestId, 'unavailable')
      if (result.kind !== 'done') return result
      const published = result.value.published.flatMap(path => directories.get(path) ?? [])
      return published.length
        ? { ...result, verifiedDirectories: [...new Set(published)].sort() }
        : result
    } catch (error) {
      return answerOver(requestId, progress, error)
    } finally {
      for (const handle of held) await env.close(handle)
    }
  }

  async function recordAndPublish(
    requestId: string,
    staged: readonly Staged[],
    tenant: string,
    progress: Progress,
  ): Promise<FacilityResult<FileBatchOutcome>> {
    const id = randomUUID()
    const { directory, file } = manifestLocation(env.stateDirectory, tenant, id)
    const manifest: Manifest = {
      version: 1,
      id,
      generation: env.generation,
      tenant,
      state: 'staging',
      entries: staged.map(item => ({
        path: item.path,
        named: item.named,
        expectedVersion: item.was === undefined ? null : versionOf(item.was.stat),
        sha256: digestOf(item.bytes),
        size: item.bytes.byteLength,
        temp: item.temp,
      })),
      receipts: [],
    }
    env.running.add(id)
    try {
      try {
        await mkdir(directory, { recursive: true })
        await writeManifest(file, manifest)
        progress.batch = { id, generation: env.generation }
      } catch {
        return reject(requestId, 'unavailable')
      }
      return await stageAndPublish(requestId, staged, {
        manifest,
        file,
        receipts: progress.published,
      })
    } finally {
      env.running.delete(id)
    }
  }

  async function stageAndPublish(
    requestId: string,
    items: readonly Staged[],
    { manifest, file, receipts }: Recorded,
  ): Promise<FacilityResult<FileBatchOutcome>> {
    const staged: Ready[] = []
    try {
      for (const item of items) await stageItem(item, env.close, staged)
      await writeManifest(file, { ...manifest, state: 'publishing' })
    } catch (error) {
      if (!(await discardAll(staged))) return unknown(requestId)
      await unlink(file).catch(() => undefined)
      // The names were clear of anything of ours, so the volume takes two of the batch for one.
      if (errorCode(error) === 'EEXIST' && staged.length > 0)
        return reject(requestId, 'invalidInput')
      return failed(requestId, changeFailure(error))
    }
    const published = await publishAll(staged, { manifest, file, receipts })
    return settle(requestId, staged, manifest, file, published)
  }

  async function publishAll(
    staged: readonly Ready[],
    { manifest, file, receipts }: Recorded,
  ): Promise<Publication> {
    const [kept, leftover]: [FileSetAsideAt[], FileSetAsideAt[]] = [[], []]
    let at = 0
    for (; at < staged.length; at++) {
      const item = staged[at]
      if (item === undefined) break
      if (env.sealed()) return { receipts, kept, leftover, stop: 'closed', at }
      const stop = await forPath(item.path, () => publishItem(item, manifest, { kept, leftover }))
      if (stop !== undefined) return { receipts, kept, leftover, stop, at }
      try {
        await writeManifest(file, {
          ...manifest,
          state: 'publishing',
          receipts: [...receipts, item.path],
        })
      } catch {
        return { receipts, kept, leftover, stop: 'effectUnknown', at }
      }
      receipts.push(item.path)
    }
    return { receipts, kept, leftover, stop: undefined, at }
  }

  async function publishItem(
    item: Ready,
    manifest: Manifest,
    aside: Readonly<{ kept: FileSetAsideAt[]; leftover: FileSetAsideAt[] }>,
  ): Promise<Stop | undefined> {
    const { was } = item
    if (was === undefined) return publishNew(item, manifest.id, report)
    if (was.condition === undefined) return publishOnVersion(item, was.stat)
    const staged = { stat: item.staged, bytes: item.bytes }
    const swapped = await env.changes.replaceStaged(item, was.stat, staged, was.condition)
    if (swapped.kind !== 'refused') noteAside(item.path, swapped, aside)
    return STOPPED[swapped.kind]
  }

  async function settle(
    requestId: string,
    staged: readonly Ready[],
    manifest: Manifest,
    file: string,
    { receipts, kept, leftover, stop, at }: Publication,
  ): Promise<FacilityResult<FileBatchOutcome>> {
    const batch: FileBatchRef = { id: manifest.id, generation: manifest.generation }
    const outcome = { batch, published: receipts, ...asideOf({ kept, leftover }) }
    if (stop === undefined) {
      await writeManifest(file, { ...manifest, state: 'committed', receipts }).catch(
        () => undefined,
      )
      return outcomeOf(requestId, { ...outcome, kind: 'committed' })
    }
    if (stop === 'effectUnknown')
      return outcomeOf(requestId, { ...outcome, kind: 'unknown', reason: 'effectUnknown' })

    await discardAll(staged.slice(at))
    if (stop === 'conflict')
      await writeManifest(file, { ...manifest, state: 'conflict', receipts }).catch(() => undefined)
    return outcomeOf(requestId, { ...outcome, kind: 'unknown', reason: stop })
  }

  return Object.freeze({ commitBatch, recoverBatch: createBatchRecovery(env) })
}

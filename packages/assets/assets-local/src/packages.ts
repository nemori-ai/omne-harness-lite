import { randomUUID } from 'node:crypto'
import { existsSync, type Dirent } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  PackageReadFailure,
  capabilityId,
  createDigester,
  digestBytes,
  judgePackageContent,
  packageDigest,
  pinBody,
  referencesOf,
  streamOf,
  type CapabilityId,
  type CategoryContracts,
  type JsonValue,
  type PackageLayout,
  type PackageManifest,
  type PackageManifestEntry,
  type PackageReader,
  type PackageRejection,
  type PackageSourceFailure,
  type PublishExpectation,
  type Publisher,
} from '@omne-harness/assets'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { DurableFiles } from '@omne-harness/sql-contract'
import { digest } from './encoding.ts'
import { fileParts } from './file-parts.ts'
import type { AssetsMutationResult, AssetsPublishAndHold } from './types.ts'

export type PackageStep = 'staged' | 'swapped' | 'placed' | 'set-aside' | 'pins-read'

export type RecoveryScope = 'own' | 'whole'

export type PackagePublishResult =
  | Readonly<{ kind: 'published'; version: string; changed: boolean }>
  | Readonly<{ kind: 'rejected'; rejection: PackageRejection }>
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{ kind: 'unknown'; operationId: string }>

export type PackageCheckResult =
  | Readonly<{ kind: 'checked'; version: string; references: readonly CapabilityId[] }>
  | Readonly<{ kind: 'rejected'; rejection: PackageRejection }>

export type PackageRecovery = Readonly<{
  discarded: number
  deferred: readonly CapabilityId[]
  mismatched: readonly CapabilityId[]
}>

export type PackageHolding = Omit<AssetsPublishAndHold['holding'], 'scopeRef'>

export interface PublishedPackages {
  publish(input: {
    capability: CapabilityId
    from: PackageReader
    operationId: string
    holding: PackageHolding
    publisher?: Publisher
    expect?: PublishExpectation | undefined
  }): Promise<PackagePublishResult>
  /** The judgment `publish` makes of this directory, short of staging it; it writes nothing (AS-38). */
  check(input: { capability: CapabilityId; from: PackageReader }): Promise<PackageCheckResult>
  reader(input: { assetRef: string; version: string }): PackageReader
  recover(scope?: RecoveryScope): Promise<PackageRecovery>
}

export type PackageLocation =
  | Readonly<{ kind: 'local-directory'; path: string }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'unavailable' }>

export interface LocalPackages extends PublishedPackages {
  locate(input: { assetRef: string; version: string }): Promise<PackageLocation>
}

type VersionRecord = Readonly<{ category: string; name: string; body: JsonValue }>

export type PackageRecords = Readonly<{
  publishAndHold(input: AssetsPublishAndHold): Promise<AssetsMutationResult>
  readAssetRevision(assetRef: string): Promise<Outcome<number, string>>
  readVersionRecord(
    assetRef: string,
    version: string,
  ): Promise<Outcome<VersionRecord | undefined, string>>
}>

export function versionDirectoryName(version: string): string {
  return version.replaceAll(':', '-')
}

const VERSION_DIRECTORY = /^sha256-([0-9a-f]{64})$/

function versionOfDirectory(name: string): string | undefined {
  const hex = VERSION_DIRECTORY.exec(name)?.[1]
  return hex === undefined ? undefined : `sha256:${hex}`
}

export function publishedAssetRef(capability: CapabilityId): string {
  return `${capability.category}/${capability.name}`
}

const CATEGORY_FILE = '.category'

const STAGING = '.staging'
const TRASH = '.trash'
const PIN = 'pin'
const ORIGIN = 'origin'
const SET_ASIDE = 'files'
const SOURCE = 'published-package'

const rejected = (rejection: PackageRejection): PackagePublishResult => ({
  kind: 'rejected',
  rejection,
})

function field(value: JsonValue | undefined, key: string): JsonValue | undefined {
  return value?.kind === 'object'
    ? value.entries.find(entry => entry.key === key)?.value
    : undefined
}

export function manifestOf(body: JsonValue): PackageManifest | undefined {
  const items = field(field(body, 'manifest'), 'entries')
  if (items?.kind !== 'array') return undefined
  const entries = items.items.map(entryOf)
  return entries.every(entry => entry !== undefined) ? { entries } : undefined
}

function entryOf(item: JsonValue): PackageManifestEntry | undefined {
  const path = field(item, 'path')
  const bytes = field(item, 'bytes')
  const entryDigest = field(item, 'digest')
  if (path?.kind !== 'string' || bytes?.kind !== 'number' || entryDigest?.kind !== 'string')
    return undefined
  return { path: path.value, bytes: Number(bytes.lexeme), digest: entryDigest.value }
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : undefined
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') return false
    throw error
  }
}

type PublishRequest = Parameters<PublishedPackages['publish']>[0]

type Place = Readonly<{ manifest: PackageManifest; final: string }>

type Prepared = Readonly<{
  staging: string
  manifest: PackageManifest
  version: string
  body: JsonValue
  place: string
  final: string
}>

type Shared = Readonly<{
  root: string | undefined
  area: string
  holdingScope: string
  categories: CategoryContracts
  records: PackageRecords
}>

type AfterStep = ((step: PackageStep) => void | Promise<void>) | undefined

type PackageDisk = Readonly<{
  pin(staging: string, place: string): Promise<void>
  stage(
    staging: string,
    manifest: PackageManifest,
    from: PackageReader,
  ): Promise<PackageSourceFailure | undefined>
  swap(staging: string, final: string, category: string): Promise<void>
}>

/** What a publish of this directory and its check both judge, in this order, before anything is staged. */
async function judgedPackage(
  shared: Shared,
  capability: CapabilityId,
  from: PackageReader,
): Promise<
  Outcome<
    Readonly<{
      root: string
      layout: PackageLayout
      manifest: PackageManifest
      version: string
      body: JsonValue
    }>,
    PackageRejection
  >
> {
  const { root, categories } = shared
  if (root === undefined) return fail({ kind: 'not-configured' })
  const contract = categories.lookup(capability.category)
  if (contract === undefined) return fail({ kind: 'unknown-category' })
  const layout = contract.layout
  if (layout === undefined) return fail({ kind: 'not-a-directory-category' })
  const judged = await judgePackageContent(contract, from, capability.name)
  return 'ok' in judged ? succeed({ ...judged.ok, root, layout }) : judged
}

const placeIn = (layout: PackageLayout, name: string, version: string): string =>
  join(layout.namespace, name, versionDirectoryName(version))

function recordRejected(reason: string): PackagePublishResult {
  return reason === 'revision_conflict' || reason === 'version_conflict'
    ? { kind: 'conflict' }
    : rejected({ kind: 'record-rejected', reason })
}

async function namesIn(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') return []
    throw error
  }
}

async function textOf(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') return undefined
    throw error
  }
}

async function discardStagings(area: string): Promise<number> {
  const names = await namesIn(area)
  for (const name of names) await rm(join(area, name), { recursive: true, force: true })
  return names.length
}

const isStagingArea = (name: string): boolean => name === STAGING || name.startsWith(`${STAGING}-`)

/** Clears the named staging areas under one root whose name the caller calls retired: no process publishes into them any more. */
export async function discardStagingAreas(
  root: string,
  retired: (name: string) => boolean,
): Promise<number> {
  let discarded = 0
  for (const area of await namesIn(root)) {
    if (!area.startsWith(`${STAGING}-`) || !retired(area.slice(STAGING.length + 1))) continue
    discarded += await discardStagings(join(root, area))
    await rmdir(join(root, area)).catch(() => undefined)
  }
  return discarded
}

async function pinnedPlaces(root: string): Promise<Set<string>> {
  const pinned = new Set<string>()
  for (const area of (await namesIn(root)).filter(isStagingArea))
    for (const staging of await namesIn(join(root, area))) {
      const place = await textOf(join(root, area, staging, PIN))
      if (place !== undefined) pinned.add(place)
    }
  return pinned
}

type Origin = Readonly<{ place: string; assetRef: string; version: string }>

function originOf(text: string | undefined): Origin | undefined {
  try {
    const { place, assetRef, version } = Object(JSON.parse(text ?? 'null')) as Record<
      string,
      unknown
    >
    return typeof place === 'string' && typeof assetRef === 'string' && typeof version === 'string'
      ? { place, assetRef, version }
      : undefined
  } catch {
    return undefined
  }
}

async function setAside(root: string, origin: Origin): Promise<string | undefined> {
  const entry = join(root, TRASH, randomUUID())
  await mkdir(entry, { recursive: true })
  await writeFile(join(entry, ORIGIN), JSON.stringify(origin))
  try {
    await rename(join(root, origin.place), join(entry, SET_ASIDE))
    return entry
  } catch (error) {
    await rm(entry, { recursive: true, force: true })
    if (errorCode(error) === 'ENOENT') return undefined
    throw error
  }
}

async function putBack(root: string, entry: string, place: string): Promise<void> {
  const final = join(root, place)
  await mkdir(dirname(final), { recursive: true })
  try {
    await rename(join(entry, SET_ASIDE), final)
  } catch (error) {
    if (!(await isDirectory(final))) throw error
  }
}

/** Writes one listed file from the source part by part, checking its size and digest as it goes; the draft is never published when they differ. */
async function copied(
  durable: DurableFiles,
  target: string,
  entry: PackageManifestEntry,
  from: PackageReader,
): Promise<PackageSourceFailure | undefined> {
  try {
    await durable.write(target, async draft => {
      const digester = createDigester()
      let bytes = 0
      for await (const part of streamOf(from, entry.path, entry.digest)) {
        bytes += part.byteLength
        if (bytes > entry.bytes) throw new PackageReadFailure('material-unavailable')
        digester.update(part)
        await draft.write(part)
      }
      if (bytes !== entry.bytes || digester.digest() !== entry.digest)
        throw new PackageReadFailure('material-unavailable')
    })
    return undefined
  } catch (error) {
    if (error instanceof PackageReadFailure) return error.failure
    throw error
  }
}

function packageDisk(durable: DurableFiles): PackageDisk {
  return {
    async pin(staging, place) {
      await mkdir(staging, { recursive: true })
      await writeFile(join(staging, PIN), place)
    },
    async stage(staging, manifest, from) {
      const files = join(staging, 'files')
      await mkdir(files, { recursive: true })
      const directories = new Set([files, staging, dirname(staging)])
      for (const entry of manifest.entries) {
        const target = join(files, entry.path)
        await mkdir(dirname(target), { recursive: true })
        for (let dir = dirname(target); dir !== files; dir = dirname(dir)) directories.add(dir)
        const failure = await copied(durable, target, entry, from)
        if (failure !== undefined) return failure
      }
      for (const directory of [...directories].sort((a, b) => b.length - a.length))
        await durable.directory(directory)
      return undefined
    },
    async swap(staging, final, category) {
      const place = dirname(final)
      const namespace = dirname(place)
      await mkdir(place, { recursive: true })
      const named = join(namespace, CATEGORY_FILE)
      if (!existsSync(named)) await durable.write(named, draft => draft.writeFile(category))
      try {
        await rename(join(staging, 'files'), final)
      } catch (error) {
        if (!(await isDirectory(final))) throw error
      }
      for (const directory of [place, namespace, dirname(namespace)])
        await durable.directory(directory)
    },
  }
}

function packagePublisher(
  shared: Shared,
  disk: PackageDisk,
  afterStep: AfterStep,
): (request: PublishRequest) => Promise<PackagePublishResult> {
  const { holdingScope, records } = shared
  const discard = (staging: string) => rm(staging, { recursive: true, force: true })

  async function validate(request: PublishRequest): Promise<Outcome<Prepared, PackageRejection>> {
    const { capability, from } = request
    const judged = await judgedPackage(shared, capability, from)
    if (!('ok' in judged)) return judged
    const { root, layout, manifest, version, body } = judged.ok
    const place = placeIn(layout, capability.name, version)
    return succeed({
      staging: join(root, shared.area, digest(request.operationId)),
      manifest,
      version,
      body,
      place,
      final: join(root, place),
    })
  }

  async function swapIn(
    prepared: Prepared,
    request: PublishRequest,
  ): Promise<PackagePublishResult | undefined> {
    const { staging, manifest, final, place } = prepared
    await discard(staging)
    await disk.pin(staging, place)
    if (!(await isDirectory(final))) {
      let failure: PackageSourceFailure | undefined
      try {
        failure = await disk.stage(staging, manifest, request.from)
      } catch (error) {
        await discard(staging)
        throw error
      }
      if (failure !== undefined) {
        await discard(staging)
        return rejected({ kind: 'source-failed', failure })
      }
      await afterStep?.('staged')
      await disk.swap(staging, final, request.capability.category)
      await afterStep?.('swapped')
    }
    await afterStep?.('placed')
    return undefined
  }

  /** A scan that died may have left the directory out of sight after this publish was recorded: it is swapped in again. */
  async function mend(prepared: Prepared, request: PublishRequest): Promise<void> {
    const { staging, manifest, final } = prepared
    if (await isDirectory(final)) return
    if ((await disk.stage(staging, manifest, request.from)) === undefined)
      await disk.swap(staging, final, request.capability.category)
  }

  async function concluded(
    prepared: Prepared,
    request: PublishRequest,
    recorded: AssetsMutationResult,
  ): Promise<PackagePublishResult> {
    if (recorded.kind === 'unknown') return { kind: 'unknown', operationId: request.operationId }
    if (recorded.kind === 'committed') await mend(prepared, request)
    await discard(prepared.staging)
    return recorded.kind === 'rejected'
      ? recordRejected(recorded.reason)
      : { kind: 'published', version: prepared.version, changed: recorded.changed }
  }

  return async request => {
    const prepared = await validate(request)
    if (!('ok' in prepared)) return rejected(prepared.failure)
    const { capability, operationId } = request
    const ref = publishedAssetRef(capability)
    const revision = await records.readAssetRevision(ref)
    if (!('ok' in revision)) return rejected({ kind: 'record-rejected', reason: revision.failure })
    // A create only of an asset that is there swaps nothing in: its receipt, if any, answers it.
    const createOnly = request.expect === 'absent'
    if (!createOnly || revision.ok === 0) {
      const failed = await swapIn(prepared.ok, request)
      if (failed !== undefined) return failed
    }
    const { version, body } = prepared.ok
    const recorded = await records.publishAndHold({
      operationId,
      assetRef: ref,
      expectedRevision: createOnly ? 0 : revision.ok,
      pinned: pinBody({ identity: capability, version, source: SOURCE, body }),
      holding: { scopeRef: holdingScope, ...request.holding },
      ...(request.publisher === undefined ? {} : { publisher: request.publisher }),
    })
    return concluded(prepared.ok, request, recorded)
  }
}

async function placeOf(
  shared: Shared,
  assetRef: string,
  version: string,
): Promise<Outcome<Place, PackageSourceFailure>> {
  const { root, categories, records } = shared
  if (root === undefined) return fail('unavailable')
  const record = await records.readVersionRecord(assetRef, version)
  if (!('ok' in record)) return fail('unavailable')
  if (record.ok === undefined) return fail('package-not-found')
  const contract = categories.lookup(record.ok.category)
  if (contract === undefined) return fail('unavailable')
  const layout = contract.layout
  const manifest = manifestOf(record.ok.body)
  if (layout === undefined || manifest === undefined) return fail('package-not-found')
  return succeed({ manifest, final: join(root, placeIn(layout, record.ok.name, version)) })
}

function packageReader(
  shared: Shared,
  request: { assetRef: string; version: string },
): PackageReader {
  const { assetRef, version } = request
  let found: Place | undefined
  async function located(): Promise<Outcome<Place, PackageSourceFailure>> {
    try {
      if (found === undefined) {
        const placed = await placeOf(shared, assetRef, version)
        if (!('ok' in placed)) return placed
        found = placed.ok
      }
      return (await isDirectory(found.final)) ? succeed(found) : fail('material-unavailable')
    } catch {
      return fail('unavailable')
    }
  }
  return {
    async manifest() {
      const place = await located()
      return 'ok' in place ? succeed(place.ok.manifest) : place
    },
    async open(path, expected) {
      const place = await located()
      if (!('ok' in place)) return place
      const entry = place.ok.manifest.entries.find(
        one => one.path === path && one.digest === expected,
      )
      if (entry === undefined) return fail('entry-not-found')
      let bytes: Uint8Array
      try {
        const read = await readFile(join(place.ok.final, entry.path))
        bytes = new Uint8Array(read.buffer, read.byteOffset, read.byteLength)
      } catch {
        return fail('material-unavailable')
      }
      return digestBytes(bytes) === expected ? succeed(bytes) : fail('material-unavailable')
    },
    async *stream(path, expected, range) {
      const place = await located()
      if (!('ok' in place)) throw new PackageReadFailure(place.failure)
      const entry = place.ok.manifest.entries.find(
        one => one.path === path && one.digest === expected,
      )
      if (entry === undefined) throw new PackageReadFailure('entry-not-found')
      yield* fileParts(join(place.ok.final, entry.path), entry, range)
    },
  }
}

async function locatePackage(
  shared: Shared,
  request: { assetRef: string; version: string },
): Promise<PackageLocation> {
  if (shared.root === undefined) return { kind: 'absent' }
  try {
    const placed = await placeOf(shared, request.assetRef, request.version)
    if (!('ok' in placed))
      return placed.failure === 'unavailable' ? { kind: 'unavailable' } : { kind: 'absent' }
    return (await isDirectory(placed.ok.final))
      ? { kind: 'local-directory', path: placed.ok.final }
      : { kind: 'absent' }
  } catch {
    return { kind: 'unavailable' }
  }
}

function packageRecovery(
  shared: Shared,
  afterStep: AfterStep,
): (scope?: RecoveryScope) => Promise<PackageRecovery> {
  const { root, categories, records } = shared

  async function recorded(assetRef: string, version: string): Promise<boolean> {
    const record = await records.readVersionRecord(assetRef, version)
    if (!('ok' in record)) throw new Error(record.failure)
    return record.ok !== undefined
  }

  async function unrecorded(category: string, name: string, dir: string) {
    const version = versionOfDirectory(dir)
    const id = capabilityId(category, name)
    if (version === undefined || !id.ok) return undefined
    return (await recorded(publishedAssetRef(id.id), version))
      ? undefined
      : { id: id.id, version, assetRef: publishedAssetRef(id.id) }
  }

  async function wanted(base: string, origin: Origin): Promise<boolean> {
    const pinned = (await pinnedPlaces(base)).has(origin.place)
    await afterStep?.('pins-read')
    return pinned || (await recorded(origin.assetRef, origin.version))
  }

  /** Judges a directory that is out of sight, and says whether it was removed; one that cannot be judged goes back. */
  async function judge(base: string, entry: string): Promise<boolean> {
    const origin = originOf(await textOf(join(entry, ORIGIN)))
    if (origin === undefined || !(await isDirectory(join(entry, SET_ASIDE)))) {
      await rm(entry, { recursive: true, force: true })
      return false
    }
    let keep = true
    try {
      keep = await wanted(base, origin)
    } finally {
      if (keep) await putBack(base, entry, origin.place)
      await rm(entry, { recursive: true, force: true })
    }
    return !keep
  }

  async function removeOrphan(base: string, origin: Origin): Promise<boolean> {
    const entry = await setAside(base, origin)
    if (entry === undefined) return false
    await afterStep?.('set-aside')
    return judge(base, entry)
  }

  return async (scope = 'whole') => {
    if (root === undefined) return { discarded: 0, deferred: [], mismatched: [] }
    let discarded = await discardStagings(join(root, shared.area))
    if (scope === 'own') return { discarded, deferred: [], mismatched: [] }
    for (const left of await namesIn(join(root, TRASH)))
      discarded += Number(await judge(root, join(root, TRASH, left)))
    const deferred = new Map<string, CapabilityId>()
    for (const namespace of await directoriesIn(root)) {
      const category = await categoryOf(root, namespace)
      if (category === undefined) continue
      const present = categories.lookup(category) !== undefined
      for (const name of await directoriesIn(join(root, namespace)))
        for (const dir of await directoriesIn(join(root, namespace, name))) {
          const orphan = await unrecorded(category, name, dir)
          if (orphan === undefined) continue
          const { id, ...origin } = orphan
          if (!present) deferred.set(`${category}\0${name}`, id)
          else
            discarded += Number(
              await removeOrphan(root, { ...origin, place: join(namespace, name, dir) }),
            )
        }
    }
    return { discarded, deferred: [...deferred.values()], mismatched: await mismatchedIn(root) }
  }
}

async function categoryOf(root: string, namespace: string): Promise<string | undefined> {
  try {
    return await readFile(join(root, namespace, CATEGORY_FILE), 'utf8')
  } catch {
    return undefined
  }
}

async function mismatchedIn(root: string): Promise<CapabilityId[]> {
  const found = new Map<string, CapabilityId>()
  for (const namespace of await directoriesIn(root)) {
    const category = await categoryOf(root, namespace)
    if (category === undefined) continue
    for (const name of await directoriesIn(join(root, namespace)))
      for (const version of await directoriesIn(join(root, namespace, name))) {
        const dir = join(root, namespace, name, version)
        if (versionDirectoryName(packageDigest(await entriesIn(dir, ''))) === version) continue
        const id = capabilityId(category, name)
        if (id.ok) found.set(`${category}\0${name}`, id.id)
      }
  }
  return [...found.values()]
}

function packageCheck(shared: Shared): PublishedPackages['check'] {
  return async ({ capability, from }) => {
    const judged = await judgedPackage(shared, capability, from)
    if (!('ok' in judged)) return { kind: 'rejected', rejection: judged.failure }
    const { version, body } = judged.ok
    const pinned = pinBody({ identity: capability, version, source: SOURCE, body })
    const references = await referencesOf(shared.categories, {
      assetRef: publishedAssetRef(capability),
      pinned,
    })
    return { kind: 'checked', version, references }
  }
}

const AREA_NAME = /^[A-Za-z0-9_-]+$/

function areaOf(name: string | undefined): string {
  if (name === undefined) return STAGING
  if (!AREA_NAME.test(name))
    throw new TypeError('the name of a staging area has letters, digits, - and _ only')
  return `${STAGING}-${name}`
}

export function createPublishedPackages(input: {
  root: string | undefined
  stagingArea?: string | undefined
  holdingScope: string
  categories: CategoryContracts
  records: PackageRecords
  afterStep?: AfterStep
  packageDurability: DurableFiles
}): LocalPackages {
  const { root, holdingScope, categories, records } = input
  const shared: Shared = {
    root,
    area: areaOf(input.stagingArea),
    holdingScope,
    categories,
    records,
  }
  const disk = packageDisk(input.packageDurability)
  const publish = packagePublisher(shared, disk, input.afterStep)
  return {
    async publish(request) {
      try {
        return await publish(request)
      } catch {
        return { kind: 'unknown', operationId: request.operationId }
      }
    },
    check: packageCheck(shared),
    reader: request => packageReader(shared, request),
    recover: packageRecovery(shared, input.afterStep),
    locate: request => locatePackage(shared, request),
  }
}

async function directoriesIn(dir: string): Promise<string[]> {
  let items: Dirent[]
  try {
    items = await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return []
    throw error
  }
  return items
    .filter(item => item.isDirectory() && !item.name.startsWith('.'))
    .map(item => item.name)
}

async function entriesIn(dir: string, prefix: string): Promise<{ path: string; digest: string }[]> {
  const entries: { path: string; digest: string }[] = []
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const path = prefix === '' ? item.name : `${prefix}/${item.name}`
    if (item.isDirectory()) entries.push(...(await entriesIn(join(dir, item.name), path)))
    else entries.push({ path, digest: digestBytes(await readFile(join(dir, item.name))) })
  }
  return entries
}

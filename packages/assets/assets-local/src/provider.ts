import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  MAX_ASSET_PAGE,
  projectAssetSettings,
  referencesOf,
  summarizeVersion,
  type AssetSettingsProjection,
  type HeldHolding,
  type HeldPort,
} from '@omne-harness/assets'
import { SettingsIdSchema } from '@omne-harness/settings'
import {
  SettingsProjectionBindingSchema,
  type SettingsProjectionBinding,
} from '@omne-harness/settings-local'
import type { FactCommandV2 } from '@omne-harness/sql-contract'
import { digest, equal, identity, json, withinBudget } from './encoding.ts'
import {
  assetLookupSchema,
  assetResultSchema,
  captureExcludedSchema,
  captureWithinSchema,
  heldCapabilityLookupSchema,
  heldResultSchema,
  changeHoldingSchema,
  domainSchema,
  HANDLER,
  holdSchema,
  LIST_HANDLER,
  listLookupSchema,
  listResultSchema,
  holdingLookupSchema,
  holdingResultSchema,
  installReleaseSchema,
  mutationSchema,
  PARTICIPANT,
  PROTOCOL,
  publishMetadataSchema,
  summaryResultSchema,
  domainResultSchema,
  versionLookupSchema,
  versionResultSchema,
  versionsLookupSchema,
  versionsResultSchema,
  type Failure,
  type Mutation,
} from './schema.ts'
import { createPublishedPackages, type PackageRecords } from './packages.ts'
import {
  freshDomainRevision,
  installReceiptResult,
  publicationRecall,
  receiptResult,
  type SameOperation,
} from './results.ts'
import { createLocalUploads } from './uploads.ts'
import type {
  AssetsCheckResult,
  AssetsHeldList,
  AssetsLocal,
  AssetsLocalOptions,
  AssetsMutationResult,
  AssetsPublish,
  AssetsPublishAndHold,
  AssetsReleaseInstallResult,
  AssetsReleaseItem,
} from './types.ts'
const fail = (reason: Failure['reason']): Failure => ({ kind: 'rejected', reason })

/** What a view that names no target takes: never the holdings of the categories of `excluded`; with `within`, only these holdings, those held no more left out. */
export type CaptureScope = Readonly<{
  excluded: readonly string[]
  within?: readonly string[]
}>

function captureFacts(
  kind: 'capture' | 'capturePublication',
  binding: SettingsProjectionBinding,
  scope: CaptureScope,
): FactCommandV2 {
  return {
    participant: PARTICIPANT,
    facts: {
      kind,
      binding: json(SettingsProjectionBindingSchema.parse(binding)),
      excluded: json(captureExcludedSchema.parse([...new Set(scope.excluded)].sort())),
      ...(scope.within === undefined
        ? {}
        : { within: json(captureWithinSchema.parse([...new Set(scope.within)].sort())) }),
    },
  }
}
const PROJECTION_REJECTIONS = {
  invalid_body: 'invalid_input',
  invalid_declaration: 'invalid_input',
  unknown_category: 'unknown_category',
  provider_unavailable: 'unavailable',
} as const satisfies Record<
  Extract<AssetSettingsProjection, { kind: 'rejected' }>['reason'],
  Failure['reason']
>
/** A management view without named targets captures every holding except those of `scope.excluded`. */
export function assetsSettingsProjectionCommand(
  binding: SettingsProjectionBinding,
  scope: CaptureScope,
): FactCommandV2 {
  return captureFacts('capture', binding, scope)
}
export function assetsPublicationCommand(
  binding: SettingsProjectionBinding,
  scope: CaptureScope,
): FactCommandV2 {
  return captureFacts('capturePublication', binding, scope)
}
async function publishCommand(
  options: AssetsLocalOptions,
  input: AssetsPublish,
  holding?: AssetsPublishAndHold['holding'],
) {
  if (!withinBudget(input)) return fail('limit_exceeded')
  const metadata = publishMetadataSchema.safeParse({
    operationId: input.operationId,
    assetRef: input.assetRef,
    expectedRevision: input.expectedRevision,
  })
  if (!metadata.success) return fail('invalid_input')
  const projection = await projectAssetSettings(options.categories, {
    assetRef: metadata.data.assetRef,
    pinned: input.pinned,
  })
  if (projection.kind === 'rejected') return fail(PROJECTION_REJECTIONS[projection.reason])
  const declaration =
    projection.kind === 'none'
      ? projection
      : {
          kind: 'declared',
          definition: projection.definition,
          definitionRef: {
            providerId: projection.definition.providerId,
            definitionId: projection.definition.definitionId,
            version: projection.definition.version,
            digest: digest(projection.definition),
          },
        }
  const command = mutationSchema.safeParse({
    ...metadata.data,
    kind: holding === undefined ? 'publish' : 'publishAndHold',
    category: input.pinned.identity.category,
    name: input.pinned.identity.name,
    version: input.pinned.version,
    source: input.pinned.source,
    body: input.pinned.body,
    declaration,
    summary: await summarizeVersion(options.categories, input.pinned),
    ...(input.publisher === undefined ? {} : { publisher: input.publisher }),
    ...(holding === undefined ? {} : { holding }),
  })
  return command.success ? command.data : fail('invalid_input')
}
function sameCommand(command: Mutation): SameOperation {
  return recorded => equal(recorded, command)
}
/** A retry reads the asset revision anew, so the recorded expected revision is not part of the input. */
function samePublication(command: Mutation): SameOperation {
  const input = (mutation: Mutation) =>
    'expectedRevision' in mutation ? { ...mutation, expectedRevision: 0 } : mutation
  return recorded => equal(input(recorded), input(command))
}
async function releaseCommand(
  options: AssetsLocalOptions,
  operationId: string,
  rawItems: readonly unknown[],
): Promise<ReturnType<typeof installReleaseSchema.parse> | Failure> {
  const built: unknown[] = []
  for (const rawItem of rawItems) {
    const item = rawItem as AssetsReleaseItem
    const command = await publishCommand(
      options,
      { ...item, operationId, expectedRevision: 0 },
      item.holding,
    )
    if (command.kind === 'rejected') return command
    if (command.kind !== 'publishAndHold') return fail('invalid_input')
    const { kind: _kind, operationId: _operation, expectedRevision: _revision, ...fields } = command
    built.push(fields)
  }
  const parsed = installReleaseSchema.safeParse({
    kind: 'installRelease',
    operationId,
    items: built,
  })
  return parsed.success ? parsed.data : fail('invalid_input')
}

function releaseShape(
  input: unknown,
): Readonly<{ operationId: string; items: readonly unknown[] }> | Failure {
  if (!withinBudget(input)) return fail('limit_exceeded')
  const raw = input as { operationId?: unknown; items?: unknown } | null
  if (raw === null || typeof raw !== 'object' || !Array.isArray(raw.items))
    return fail('invalid_input')
  if (raw.items.length === 0) return fail('invalid_input')
  if (raw.items.length > 128) return fail('limit_exceeded')
  const operationId = SettingsIdSchema.safeParse(raw.operationId)
  if (!operationId.success) return fail('invalid_input')
  const assets = new Set<string>()
  const holdings = new Set<string>()
  for (const rawItem of raw.items) {
    const item = rawItem as { assetRef?: unknown; holding?: { holdingRef?: unknown } } | null
    const assetRef = item?.assetRef
    const holdingRef = item?.holding?.holdingRef
    if (typeof assetRef !== 'string' || typeof holdingRef !== 'string') return fail('invalid_input')
    if (assets.has(assetRef) || holdings.has(holdingRef)) return fail('invalid_input')
    assets.add(assetRef)
    holdings.add(holdingRef)
  }
  return { operationId: operationId.data, items: raw.items }
}

type ReadKind =
  | 'asset'
  | 'holding'
  | 'version'
  | 'heldCapability'
  | 'held'
  | 'summary'
  | 'domain'
  | 'list'
  | 'versions'

const LISTED: readonly ReadKind[] = ['list', 'versions', 'held']

function storageRead(options: Pick<AssetsLocalOptions, 'storage' | 'domain'>) {
  return async (kind: ReadKind, lookup: unknown) => {
    const result = await options.storage.read({
      domain: options.domain,
      handler: LISTED.includes(kind) ? LIST_HANDLER : HANDLER,
      protocol: PROTOCOL,
      requestKey: randomUUID(),
      input: json({ kind, domain: options.domain, lookup }),
    })
    return result.kind === 'read'
      ? result.output
      : fail(
          result.kind === 'unavailable' && result.reason === 'closing' ? 'closing' : 'unavailable',
        )
  }
}

type Store = Pick<
  AssetsLocalOptions,
  'storage' | 'domain' | 'combinationVersion' | 'manifestDigest' | 'onCommitted'
>

function signal(options: Store, revision: number | undefined): void {
  if (revision === undefined) return
  try {
    options.onCommitted?.({ domain: options.domain, revision })
  } catch {
    return
  }
}

type Read = ReturnType<typeof storageRead>
type HeldSync = () => Promise<'synced' | 'missed'>

function missed(held: HeldPort, reason: 'unread' | 'failed'): 'missed' {
  try {
    held.missed(reason)
  } catch {
    return 'missed'
  }
  return 'missed'
}

const heldItemOf = (asset: string, version: string, enabled: boolean) => ({
  asset,
  version,
  disabled: !enabled,
  immutable: false,
  replaceLocked: false,
})

async function heldList(read: Read, declaring: boolean): Promise<AssetsHeldList> {
  const items: Extract<AssetsHeldList, { kind: 'held' }>['items'][number][] = []
  let after: string | null = null
  do {
    const page = heldResultSchema.parse(
      await read('held', { declaring, after, limit: MAX_ASSET_PAGE }),
    )
    if (page.kind !== 'held') return page
    items.push(...page.items)
    after = page.next
  } while (after !== null)
  return { kind: 'held', items }
}

async function tellHeld(held: HeldPort, read: Read): Promise<'synced' | 'missed'> {
  const every = await heldList(read, false).catch(() => undefined)
  if (every?.kind !== 'held') return missed(held, 'unread')
  const holdings = every.items.map(
    ({ category, name, assetRef, version, enabled }): HeldHolding => ({
      category,
      name,
      item: heldItemOf(assetRef, version, enabled),
    }),
  )
  try {
    held.sync(holdings)
    return 'synced'
  } catch {
    return missed(held, 'failed')
  }
}

/** One read and one sync at a time, in the order asked: a later sync never carries an older reading. */
function heldSyncOf(held: HeldPort | undefined, read: Read): HeldSync {
  let last: Promise<unknown> = Promise.resolve()
  return () => {
    const next = last.then(() => (held === undefined ? 'synced' : tellHeld(held, read)))
    last = next
    return next
  }
}

async function commitMutation(
  options: Store,
  command: Mutation,
  same: SameOperation,
  syncHeld: HeldSync,
): Promise<AssetsMutationResult> {
  try {
    const result = await options.storage.commit({
      identity: identity(options.domain, command.operationId),
      combinationVersion: options.combinationVersion,
      manifestDigest: options.manifestDigest,
      commands: [
        {
          participant: PARTICIPANT,
          facts: { kind: 'mutate', binding: json({ domain: options.domain, command }) },
        },
      ],
    })
    const mapped = receiptResult(result, options.domain, command.operationId, same)
    if (mapped.kind === 'committed' && mapped.changed) {
      await syncHeld()
      signal(options, freshDomainRevision(result, options.domain, command.operationId))
    }
    return mapped.kind === 'not_found'
      ? { kind: 'unknown', operationId: command.operationId }
      : mapped
  } catch {
    return { kind: 'unknown', operationId: command.operationId }
  }
}

/** A recall that finds a commit whose reply was lost is where its change is first known: it syncs. */
async function recallOperation(
  options: Store,
  operationId: string,
  syncHeld: HeldSync,
  same?: SameOperation,
) {
  try {
    const recalled = receiptResult(
      await options.storage.query(identity(options.domain, operationId)),
      options.domain,
      operationId,
      same,
    )
    if (recalled.kind === 'committed' && recalled.changed) await syncHeld()
    return recalled
  } catch {
    return { kind: 'unknown' as const, operationId }
  }
}

async function checkedPublication(
  options: AssetsLocalOptions,
  input: AssetsPublish,
): Promise<AssetsCheckResult> {
  const command = await publishCommand(options, input)
  if (command.kind === 'rejected') return command
  const { assetRef, pinned } = input
  return {
    kind: 'checked',
    references: await referencesOf(options.categories, { assetRef, pinned }),
  }
}

async function installRelease(
  options: AssetsLocalOptions,
  syncHeld: HeldSync,
  input: unknown,
): Promise<AssetsReleaseInstallResult> {
  const shape = releaseShape(input)
  if ('kind' in shape && shape.kind === 'rejected') return shape
  const command = await releaseCommand(
    options,
    (shape as { operationId: string }).operationId,
    (shape as { items: readonly unknown[] }).items,
  )
  if (command.kind === 'rejected') return command
  try {
    const result = await options.storage.commit({
      identity: identity(options.domain, command.operationId),
      combinationVersion: options.combinationVersion,
      manifestDigest: options.manifestDigest,
      commands: [
        {
          participant: PARTICIPANT,
          facts: {
            kind: 'mutate',
            binding: json({ domain: options.domain, command }),
          },
        },
      ],
    })
    const mapped = installReceiptResult(
      result,
      options.domain,
      command.operationId,
      sameCommand(command),
    )
    if (mapped.kind === 'committed' && mapped.changed) {
      await syncHeld()
      signal(options, freshDomainRevision(result, options.domain, command.operationId))
    }
    return mapped
  } catch {
    return { kind: 'unknown', operationId: command.operationId }
  }
}

export function createAssetsLocal(input: AssetsLocalOptions): AssetsLocal {
  const options = { ...input, domain: domainSchema.parse(input.domain) }
  if (options.domain.scope.kind !== 'tenant')
    throw new TypeError('Assets-local requires a tenant domain')
  SettingsIdSchema.parse(options.combinationVersion)
  z.string()
    .regex(/^[a-f0-9]{64}$/)
    .parse(options.manifestDigest)
  const active = new Set<Promise<unknown>>()
  let closed: Promise<void> | undefined
  function run<T>(task: () => Promise<T>): Promise<T | Failure> {
    if (closed) return Promise.resolve(fail('closing'))
    const promise = Promise.resolve()
      .then(task)
      .catch(() => fail('unavailable'))
    active.add(promise)
    void promise.then(() => active.delete(promise))
    return promise
  }
  const read = storageRead(options)
  const syncHeld = heldSyncOf(options.held, read)
  const commit = (command: Mutation, same: SameOperation = sameCommand(command)) =>
    commitMutation(options, command, same, syncHeld)
  async function change(value: unknown): Promise<AssetsMutationResult> {
    if (!withinBudget(value)) return fail('limit_exceeded')
    const parsed = mutationSchema.safeParse(value)
    return parsed.success ? commit(parsed.data) : fail('invalid_input')
  }
  function lookup<T>(kind: ReadKind, schema: z.ZodType, result: z.ZodType<T>) {
    return (input: unknown) =>
      run(async () => {
        const parsed = schema.safeParse(input)
        return parsed.success ? result.parse(await read(kind, parsed.data)) : fail('invalid_input')
      })
  }
  const local: Omit<AssetsLocal, 'packages' | 'uploads'> = {
    readAsset: input =>
      run(async () => {
        const parsed = assetLookupSchema.safeParse(input)
        if (!parsed.success) return fail('invalid_input')
        const result = assetResultSchema.parse(await read('asset', parsed.data))
        if (
          result.kind === 'asset' &&
          (result.asset.assetRef !== parsed.data.assetRef ||
            !equal(result.asset.domain, options.domain))
        )
          return fail('unavailable')
        return result
      }),
    publish: input =>
      run(async () => {
        const command = await publishCommand(options, input)
        return command.kind === 'rejected' ? command : commit(command)
      }),
    publishAndHold: input =>
      run(async () => {
        const { holding, ...published } = input
        const command = await publishCommand(options, published, holding)
        return command.kind === 'rejected' ? command : commit(command, samePublication(command))
      }),
    installReleaseAssets: input => run(() => installRelease(options, syncHeld, input)),
    checkPublication: input => run(() => checkedPublication(options, input)),
    hold: input =>
      run(async () => {
        if (!withinBudget(input)) return fail('limit_exceeded')
        const parsed = holdSchema.safeParse(input)
        return parsed.success ? change({ kind: 'hold', ...parsed.data }) : fail('invalid_input')
      }),
    changeHolding: input =>
      run(async () => {
        if (!withinBudget(input)) return fail('limit_exceeded')
        const parsed = changeHoldingSchema.safeParse(input)
        return parsed.success
          ? change({ kind: 'changeHolding', ...parsed.data })
          : fail('invalid_input')
      }),
    readHolding: lookup('holding', holdingLookupSchema, holdingResultSchema),
    readVersion: lookup('version', versionLookupSchema, versionResultSchema),
    readHeldCapability: input =>
      run(async () => {
        const parsed = heldCapabilityLookupSchema.safeParse({
          category: input.capability.category,
          name: input.capability.name,
        })
        return parsed.success
          ? holdingResultSchema.parse(await read('heldCapability', parsed.data))
          : fail('invalid_input')
      }),
    listHeld: lookup('list', listLookupSchema, listResultSchema),
    heldDeclaring: () => run(() => heldList(read, true)),
    listVersions: lookup('versions', versionsLookupSchema, versionsResultSchema),
    readSummary: lookup('summary', versionLookupSchema, summaryResultSchema),
    domainRevision: () => run(async () => domainResultSchema.parse(await read('domain', null))),
    getOperation: operationId =>
      run(async () => {
        if (!SettingsIdSchema.safeParse(operationId).success) return fail('invalid_input')
        return recallOperation(options, operationId, syncHeld)
      }),
    readOperation: operationId =>
      run(async () => {
        if (!SettingsIdSchema.safeParse(operationId).success) return fail('invalid_input')
        let command: Mutation | undefined
        const result = await recallOperation(options, operationId, syncHeld, recorded => {
          command = recorded
          return true
        })
        if (result.kind !== 'committed' && (result.kind !== 'rejected' || command === undefined))
          return result
        return command === undefined
          ? { kind: 'unknown' as const, operationId }
          : { kind: 'recorded' as const, command, result }
      }),
    recallPublication: operationId =>
      run(async () => {
        if (!SettingsIdSchema.safeParse(operationId).success) return fail('invalid_input')
        try {
          const queried = await options.storage.query(identity(options.domain, operationId))
          const recalled = publicationRecall(queried, options.domain, operationId)
          if (recalled.kind === 'published' && recalled.changed) await syncHeld()
          return recalled
        } catch {
          return { kind: 'unknown' as const, operationId }
        }
      }),
    recallChange: ({ operationId, holdingRef, change }) =>
      run(async () => {
        if (!SettingsIdSchema.safeParse(operationId).success) return fail('invalid_input')
        return recallOperation(
          options,
          operationId,
          syncHeld,
          recorded =>
            recorded.kind === 'changeHolding' &&
            recorded.holdingRef === holdingRef &&
            equal(recorded.change, change),
        )
      }),
    syncHeld,
    close() {
      return (closed ??= Promise.allSettled(active).then(() => undefined))
    },
  }
  const packages = packagesOf(options, options.domain.scope.tenant, packageRecordsOf(local))
  return { ...local, packages, uploads: uploadsOf(options) }
}

function packagesOf(options: AssetsLocalOptions, holdingScope: string, records: PackageRecords) {
  return createPublishedPackages({
    root: options.packageRoot,
    stagingArea: options.stagingArea,
    holdingScope,
    categories: options.categories,
    afterStep: options.afterPackageStep,
    packageDurability: options.packageDurability,
    records,
  })
}

function uploadsOf(options: AssetsLocalOptions) {
  return createLocalUploads({
    root: options.uploads === undefined ? undefined : options.packageRoot,
    categories: options.categories,
    policy: options.uploads ?? { idleMs: 0, maxOpen: 0, partBytes: 0 },
    files: options.packageDurability,
    clock: options.clock,
  })
}

function packageRecordsOf(local: Omit<AssetsLocal, 'packages' | 'uploads'>): PackageRecords {
  return {
    publishAndHold: local.publishAndHold,
    async readAssetRevision(assetRef) {
      const result = await local.readAsset({ assetRef })
      if (result.kind === 'rejected') return { failure: result.reason }
      return { ok: result.kind === 'asset' ? result.asset.revision : 0 }
    },
    async readVersionRecord(assetRef, version) {
      const asset = await local.readAsset({ assetRef })
      if (asset.kind === 'rejected') return { failure: asset.reason }
      if (asset.kind === 'absent') return { ok: undefined }
      const result = await local.readVersion({ assetRef, version })
      if (result.kind === 'rejected') return { failure: result.reason }
      if (result.kind === 'absent') return { ok: undefined }
      const { category, name, body } = result.version
      return { ok: { category, name, body } }
    },
  }
}

import type { z } from 'zod'
import type {
  CapabilityId,
  CategoryContracts,
  HeldPort,
  PinnedBody,
  Publisher,
} from '@omne-harness/assets'
import type { LocalPackages, PackageStep } from './packages.ts'
import type { PublicationRecall } from './results.ts'
import type { LocalUploads, UploadPolicy } from './uploads.ts'
import type { DomainRef, DurableFiles, SqlStorage } from '@omne-harness/sql-contract'
import type {
  assetLookupSchema,
  assetResultSchema,
  changeHoldingSchema,
  committedSchema,
  domainResultSchema,
  failureSchema,
  heldResultSchema,
  holdSchema,
  holdingResultSchema,
  publishMetadataSchema,
  publishedHoldingSchema,
  summaryResultSchema,
  versionResultSchema,
  holdingLookupSchema,
  listLookupSchema,
  listResultSchema,
  versionLookupSchema,
  versionsLookupSchema,
  versionsResultSchema,
} from './schema.ts'
import type { Mutation } from './schema.ts'
export type AssetsLocalOptions = Readonly<{
  storage: SqlStorage
  domain: DomainRef
  combinationVersion: string
  manifestDigest: string
  categories: CategoryContracts
  packageRoot?: string
  stagingArea?: string | undefined
  afterPackageStep?: (step: PackageStep) => void | Promise<void>
  packageDurability: DurableFiles
  /** Without a policy, or without a package root, uploads answer unavailable. */
  uploads?: UploadPolicy
  clock?: () => number
  /** Called once after each new commit that changed something, before its result is answered. */
  onCommitted?: (signal: AssetsCommitted) => void
  held?: HeldPort
}>
export type AssetsCommitted = Readonly<{ domain: DomainRef; revision: number }>
export type AssetsPublish = Readonly<
  z.infer<typeof publishMetadataSchema> & { pinned: PinnedBody; publisher?: Publisher }
>
export type AssetsPublishAndHold = Readonly<
  AssetsPublish & { holding: z.infer<typeof publishedHoldingSchema> }
>
export type AssetsCheckResult =
  | Readonly<{ kind: 'checked'; references: readonly CapabilityId[] }>
  | z.infer<typeof failureSchema>
export type AssetsReleaseItem = Omit<AssetsPublishAndHold, 'operationId' | 'expectedRevision'>
export type AssetsReleaseItemOutcome = Readonly<{
  assetRef: string
  holdingRef: string
  status: 'ready' | 'inactive'
}>
export type AssetsReleaseInstallResult =
  | Readonly<{
      kind: 'committed'
      operationId: string
      changed: boolean
      items: readonly AssetsReleaseItemOutcome[]
    }>
  | z.infer<typeof failureSchema>
  | Readonly<{ kind: 'unknown'; operationId: string }>
export type AssetsHold = z.infer<typeof holdSchema>
export type AssetsHoldingChange = z.infer<typeof changeHoldingSchema>
export type AssetsMutationResult =
  | z.infer<typeof committedSchema>
  | z.infer<typeof failureSchema>
  | Readonly<{ kind: 'unknown'; operationId: string }>
export type AssetsOperationResult = AssetsMutationResult | Readonly<{ kind: 'not_found' }>
export type AssetsOperationRecord =
  | Readonly<{
      kind: 'recorded'
      command: Mutation
      result: z.infer<typeof committedSchema> | z.infer<typeof failureSchema>
    }>
  | Exclude<AssetsOperationResult, Readonly<{ kind: 'committed' }>>
export type AssetsReadResult = z.infer<typeof assetResultSchema>
export type AssetsHoldingResult = z.infer<typeof holdingResultSchema>
export type AssetsVersionResult = z.infer<typeof versionResultSchema>
export type AssetsSummaryResult = z.infer<typeof summaryResultSchema>
export type AssetsListRequest = z.input<typeof listLookupSchema>
export type AssetsListResult = z.infer<typeof listResultSchema>
export type AssetsEveryHeld =
  | Readonly<{
      kind: 'held'
      items: readonly Extract<z.infer<typeof heldResultSchema>, { kind: 'held' }>['items'][number][]
    }>
  | z.infer<typeof failureSchema>
export type AssetsVersionsRequest = z.input<typeof versionsLookupSchema>
export type AssetsVersionsResult = z.infer<typeof versionsResultSchema>
export interface AssetsLocal {
  readAsset(input: z.infer<typeof assetLookupSchema>): Promise<AssetsReadResult>
  publish(input: AssetsPublish): Promise<AssetsMutationResult>
  publishAndHold(input: AssetsPublishAndHold): Promise<AssetsMutationResult>
  installReleaseAssets(
    input: Readonly<{ operationId: string; items: readonly AssetsReleaseItem[] }>,
  ): Promise<AssetsReleaseInstallResult>
  checkPublication(input: AssetsPublish): Promise<AssetsCheckResult>
  hold(input: AssetsHold): Promise<AssetsMutationResult>
  changeHolding(input: AssetsHoldingChange): Promise<AssetsMutationResult>
  readHolding(input: z.infer<typeof holdingLookupSchema>): Promise<AssetsHoldingResult>
  readVersion(input: z.infer<typeof versionLookupSchema>): Promise<AssetsVersionResult>
  readHeldCapability(input: { capability: CapabilityId }): Promise<AssetsHoldingResult>
  listHeld(input: AssetsListRequest): Promise<AssetsListResult>
  /** Every held holding of every category, as many pages as it takes. */
  everyHeld(): Promise<AssetsEveryHeld>
  listVersions(input: AssetsVersionsRequest): Promise<AssetsVersionsResult>
  /** The asset summary stored with one version; a version is never rewritten, so neither is it. */
  readSummary(input: z.infer<typeof versionLookupSchema>): Promise<AssetsSummaryResult>
  readonly packages: LocalPackages
  readonly uploads: LocalUploads
  domainRevision(): Promise<z.infer<typeof domainResultSchema>>
  getOperation(operationId: string): Promise<AssetsOperationResult>
  /** The command recorded under this operation, with its receipt; it reads and writes nothing else. */
  readOperation(operationId: string): Promise<AssetsOperationRecord>
  /** The outcome of the publication made under this operation, as the publisher answered it. */
  recallPublication(operationId: string): Promise<PublicationRecall>
  /** The receipt of an earlier change of this holding; a receipt for another change is a conflict. */
  recallChange(
    input: Readonly<{
      operationId: string
      holdingRef: string
      change: AssetsHoldingChange['change']
    }>,
  ): Promise<AssetsOperationResult>
  syncHeld(): Promise<'synced' | 'missed'>
  close(): Promise<void>
}

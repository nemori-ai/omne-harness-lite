import { z } from 'zod'
import { MAX_ASSET_PAGE, SUMMARY_LIMITS } from '@omne-harness/assets'
import { bodySchema } from './body.ts'
import {
  SettingDefinitionsSchema,
  SettingsDefinitionRefSchema,
  SettingsIdSchema,
  SettingsReferenceSchema,
  SettingsSourceIdentitiesSchema,
} from '@omne-harness/settings'
import {
  SettingsProjectionBindingSchema,
  SettingsTargetProjectionSchema,
} from '@omne-harness/settings-local'

export const PARTICIPANT = 'assets.settings'
export const PROTOCOL = 'assets-local/1'
export const HANDLER = 'assets.read'
export const LIST_HANDLER = 'assets.list'
export const MIGRATION = { owner: PARTICIPANT, id: 'assets-local-1' }
export const TABLES = ['al_domain', 'al_assets', 'al_versions', 'al_summaries', 'al_holdings']
export const domainSchema = SettingsProjectionBindingSchema.shape.domain
export const revisionSchema = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER - 1)
export const selectionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('follow') }),
  z.strictObject({ kind: z.literal('pinned'), version: SettingsIdSchema }),
])
export const grantsSchema = SettingsTargetProjectionSchema.shape.grants.refine(
  grants =>
    new Set(grants.map(grant => grant.sourceId)).size === grants.length &&
    grants.every(grant => new Set(grant.actions).size === grant.actions.length),
)
export const declarationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('none') }),
  z.strictObject({
    kind: z.literal('declared'),
    definition: SettingDefinitionsSchema,
    definitionRef: SettingsDefinitionRefSchema,
  }),
])
export const summarySchema = z.strictObject({
  title: z.string(),
  description: z.string(),
  facts: z.array(z.strictObject({ name: z.string(), text: z.string() })).max(SUMMARY_LIMITS.facts),
})
export const publisherSchema = z.union([
  z.strictObject({
    kind: z.literal('person'),
    principal: z.string().min(1),
    through: z.string().min(1).optional(),
    takenFrom: z.string().min(1).optional(),
  }),
  z.strictObject({
    kind: z.literal('agent'),
    principal: z.string().min(1),
    session: z.string().min(1),
  }),
  z.strictObject({ kind: z.literal('unknown') }),
])
export const versionSchema = z.strictObject({
  domain: domainSchema,
  assetRef: SettingsReferenceSchema,
  category: SettingsIdSchema,
  name: SettingsIdSchema,
  version: SettingsIdSchema,
  source: SettingsReferenceSchema,
  body: bodySchema,
  declaration: declarationSchema,
  ownerRevision: revisionSchema,
  publisher: publisherSchema.optional(),
})
export const assetSchema = z.strictObject({
  domain: domainSchema,
  assetRef: SettingsReferenceSchema,
  category: SettingsIdSchema,
  name: SettingsIdSchema,
  latestVersion: SettingsIdSchema,
  revision: revisionSchema,
  ownerRevision: revisionSchema,
})
export const holdingSchema = z
  .strictObject({
    domain: domainSchema,
    holdingRef: SettingsReferenceSchema,
    scopeRef: SettingsReferenceSchema,
    assetRef: SettingsReferenceSchema,
    category: SettingsIdSchema,
    name: SettingsIdSchema,
    revision: revisionSchema,
    ownerRevision: revisionSchema,
    state: z.enum(['held', 'removed', 'withdrawn']),
    enabled: z.boolean(),
    selection: selectionSchema,
    sourceLayout: SettingsSourceIdentitiesSchema,
    grants: grantsSchema,
  })
  .refine(holding =>
    holding.grants.every(grant =>
      holding.sourceLayout.some(source => source.sourceId === grant.sourceId),
    ),
  )
export const publishMetadataSchema = z.strictObject({
  operationId: SettingsIdSchema,
  assetRef: SettingsReferenceSchema,
  expectedRevision: revisionSchema,
})
const publishedFields = {
  category: SettingsIdSchema,
  name: SettingsIdSchema,
  version: SettingsIdSchema,
  source: SettingsReferenceSchema,
  body: bodySchema,
  declaration: declarationSchema,
  summary: summarySchema.nullable(),
  publisher: publisherSchema.optional(),
}
export const publishSchema = publishMetadataSchema.extend({
  kind: z.literal('publish'),
  ...publishedFields,
})
export const publishedHoldingSchema = z
  .strictObject({
    holdingRef: SettingsReferenceSchema,
    scopeRef: SettingsReferenceSchema,
    sources: SettingsSourceIdentitiesSchema,
    grants: grantsSchema,
  })
  .refine(holding =>
    holding.grants.every(grant =>
      holding.sources.some(source => source.sourceId === grant.sourceId),
    ),
  )
export const publishAndHoldSchema = publishMetadataSchema.extend({
  kind: z.literal('publishAndHold'),
  ...publishedFields,
  holding: publishedHoldingSchema,
})
export const holdSchema = z
  .strictObject({
    operationId: SettingsIdSchema,
    holdingRef: SettingsReferenceSchema,
    scopeRef: SettingsReferenceSchema,
    assetRef: SettingsReferenceSchema,
    selection: selectionSchema,
    sources: SettingsSourceIdentitiesSchema,
    grants: grantsSchema,
  })
  .refine(holding =>
    holding.grants.every(grant =>
      holding.sources.some(source => source.sourceId === grant.sourceId),
    ),
  )
export const changeHoldingSchema = z.strictObject({
  operationId: SettingsIdSchema,
  holdingRef: SettingsReferenceSchema,
  scopeRef: SettingsReferenceSchema,
  expectedRevision: revisionSchema,
  change: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('remove') }),
    z.strictObject({ kind: z.literal('withdraw') }),
    z.strictObject({ kind: z.literal('restore') }),
    z.strictObject({ kind: z.literal('setEnabled'), enabled: z.boolean() }),
    z.strictObject({ kind: z.literal('selectVersion'), selection: selectionSchema }),
    z.strictObject({
      kind: z.literal('updateSources'),
      sources: SettingsSourceIdentitiesSchema,
      grants: grantsSchema,
    }),
    z.strictObject({ kind: z.literal('updateGrants'), grants: grantsSchema }),
  ]),
})
export const installReleaseItemSchema = z.strictObject({
  assetRef: SettingsReferenceSchema,
  category: SettingsIdSchema,
  name: SettingsIdSchema,
  version: SettingsIdSchema,
  source: SettingsReferenceSchema,
  body: bodySchema,
  declaration: declarationSchema,
  summary: summarySchema.nullable(),
  publisher: publisherSchema.optional(),
  holding: publishedHoldingSchema,
})
export const installReleaseSchema = z.strictObject({
  kind: z.literal('installRelease'),
  operationId: SettingsIdSchema,
  items: z.array(installReleaseItemSchema).min(1).max(128),
})
export const mutationSchema = z.discriminatedUnion('kind', [
  publishSchema,
  publishAndHoldSchema,
  holdSchema.safeExtend({ kind: z.literal('hold') }),
  changeHoldingSchema.extend({ kind: z.literal('changeHolding') }),
  installReleaseSchema,
])
export const mutationBindingSchema = z.strictObject({
  domain: domainSchema,
  command: mutationSchema,
})
export const captureExcludedSchema = z.array(z.string().min(1).max(64)).max(16)
/** What one view can name. */
export const captureWithinSchema = z.array(SettingsReferenceSchema).max(128)
export const workerCommandSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('mutate'), binding: mutationBindingSchema }),
  z.strictObject({
    kind: z.literal('capture'),
    binding: SettingsProjectionBindingSchema,
    excluded: captureExcludedSchema,
    within: captureWithinSchema.exactOptional(),
  }),
  z.strictObject({
    kind: z.literal('capturePublication'),
    binding: SettingsProjectionBindingSchema,
    excluded: captureExcludedSchema,
    within: captureWithinSchema.exactOptional(),
  }),
])
export const failureSchema = z.strictObject({
  kind: z.literal('rejected'),
  reason: z.enum([
    'invalid_input',
    'limit_exceeded',
    'forbidden',
    'unavailable',
    'revision_conflict',
    'version_conflict',
    'identity_conflict',
    'holding_exists',
    'holding_removed',
    'holding_withdrawn',
    'missing_definition',
    'invalid_selection',
    'operation_conflict',
    'closing',
    'unsupported',
    'unknown_category',
  ]),
  diagnostic: z.string().optional(),
})
export const committedSchema = z.strictObject({
  kind: z.literal('committed'),
  operationId: SettingsIdSchema,
  revision: revisionSchema,
  changed: z.boolean(),
})
export const releaseItemOutcomeSchema = z.strictObject({
  assetRef: SettingsReferenceSchema,
  holdingRef: SettingsReferenceSchema,
  status: z.enum(['ready', 'inactive']),
})
export const installReleaseCommittedSchema = committedSchema.extend({
  items: z.array(releaseItemOutcomeSchema),
})
export const receiptSchema = z.strictObject({
  binding: mutationBindingSchema,
  result: z.union([committedSchema, installReleaseCommittedSchema, failureSchema]),
  domainRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
})
export const holdingLookupSchema = z.strictObject({
  holdingRef: SettingsReferenceSchema,
  scopeRef: SettingsReferenceSchema,
})
export const assetLookupSchema = z.strictObject({ assetRef: SettingsReferenceSchema })
export const assetResultSchema = z.union([
  z.strictObject({ kind: z.literal('asset'), asset: assetSchema }),
  z.strictObject({ kind: z.literal('absent') }),
  failureSchema,
])
export const versionLookupSchema = z.strictObject({
  assetRef: SettingsReferenceSchema,
  version: SettingsIdSchema,
})
export const selectedSchema = z.strictObject({
  version: SettingsIdSchema,
  definitionRef: SettingsDefinitionRefSchema.nullable(),
  definition: SettingDefinitionsSchema.nullable(),
  body: bodySchema,
  source: SettingsReferenceSchema,
  ownerRevision: revisionSchema,
})
export const holdingResultSchema = z.union([
  z.strictObject({
    kind: z.literal('holding'),
    holding: holdingSchema,
    selected: selectedSchema.nullable(),
  }),
  z.strictObject({ kind: z.literal('absent') }),
  failureSchema,
])
export const versionResultSchema = z.union([
  z.strictObject({ kind: z.literal('version'), version: versionSchema }),
  z.strictObject({ kind: z.literal('absent') }),
  failureSchema,
])
export const heldCapabilityLookupSchema = z.strictObject({
  category: SettingsIdSchema,
  name: SettingsIdSchema,
})
export const listLookupSchema = z.strictObject({
  category: SettingsIdSchema,
  after: SettingsIdSchema.nullable(),
  limit: z.number().int().min(1).max(MAX_ASSET_PAGE),
})
export const listRequestSchema = z.strictObject({
  kind: z.literal('list'),
  domain: domainSchema,
  lookup: listLookupSchema,
})
export const listedSchema = z.strictObject({
  category: SettingsIdSchema,
  name: SettingsIdSchema,
  assetRef: SettingsReferenceSchema,
  version: SettingsIdSchema,
  holdingRef: SettingsReferenceSchema,
  selection: z.enum(['follow', 'pinned']),
  enabled: z.boolean(),
  origin: z.enum(['customized', 'official']),
  summary: summarySchema.nullable(),
})
export const listResultSchema = z.union([
  z.strictObject({
    kind: z.literal('page'),
    items: z.array(listedSchema),
    next: SettingsIdSchema.nullable(),
  }),
  failureSchema,
])
export const versionsLookupSchema = z.strictObject({
  assetRef: SettingsReferenceSchema,
  after: SettingsIdSchema.nullable(),
  limit: z.number().int().min(1).max(MAX_ASSET_PAGE),
})
export const heldLookupSchema = z.strictObject({
  declaring: z.boolean(),
  after: z.string().min(1).max(1024).nullable(),
  limit: z.number().int().min(1).max(MAX_ASSET_PAGE),
})
export const heldRequestSchema = z.strictObject({
  kind: z.literal('held'),
  domain: domainSchema,
  lookup: heldLookupSchema,
})
export const heldResultSchema = z.union([
  z.strictObject({
    kind: z.literal('held'),
    items: z.array(
      z.strictObject({
        category: SettingsIdSchema,
        name: SettingsIdSchema,
        holdingRef: SettingsReferenceSchema,
        assetRef: SettingsReferenceSchema,
        version: SettingsIdSchema,
        enabled: z.boolean(),
      }),
    ),
    next: z.string().nullable(),
  }),
  failureSchema,
])
export const versionsRequestSchema = z.strictObject({
  kind: z.literal('versions'),
  domain: domainSchema,
  lookup: versionsLookupSchema,
})
export const versionsResultSchema = z.union([
  z.strictObject({
    kind: z.literal('page'),
    versions: z.array(SettingsIdSchema),
    next: SettingsIdSchema.nullable(),
  }),
  failureSchema,
])
export const readRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('asset'), domain: domainSchema, lookup: assetLookupSchema }),
  z.strictObject({ kind: z.literal('holding'), domain: domainSchema, lookup: holdingLookupSchema }),
  z.strictObject({ kind: z.literal('version'), domain: domainSchema, lookup: versionLookupSchema }),
  z.strictObject({
    kind: z.literal('heldCapability'),
    domain: domainSchema,
    lookup: heldCapabilityLookupSchema,
  }),
  z.strictObject({ kind: z.literal('summary'), domain: domainSchema, lookup: versionLookupSchema }),
  z.strictObject({ kind: z.literal('domain'), domain: domainSchema, lookup: z.null() }),
])
export const domainResultSchema = z.union([
  z.strictObject({
    kind: z.literal('domain'),
    revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  }),
  failureSchema,
])
export const summaryResultSchema = z.union([
  z.strictObject({ kind: z.literal('summary'), summary: summarySchema.nullable() }),
  failureSchema,
])
export type Mutation = z.infer<typeof mutationSchema>
export type InstallReleaseCommand = z.infer<typeof installReleaseSchema>
export type ReleaseItemOutcome = z.infer<typeof releaseItemOutcomeSchema>
export type MutationBinding = z.infer<typeof mutationBindingSchema>
export type Holding = z.infer<typeof holdingSchema>
export type Version = z.infer<typeof versionSchema>
export type Summary = z.infer<typeof summarySchema>
export type Asset = z.infer<typeof assetSchema>
export type Failure = z.infer<typeof failureSchema>

import type {
  AccessContribution,
  AnswerOf,
  BodyOf,
  LoginIdentity,
  Principal,
} from '@omne-harness/access-cordis-contract'
import {
  capabilityId,
  type AssetRow,
  type Publisher,
  type BodyContract,
  type CapabilityId,
  type CreationMode,
  type HoldingOutcome,
  type ManagedAsset,
  type ManagedCheck,
  type ManagedList,
  type ManagedRequest,
  type RecallOutcome,
  type TenantPublishOutcome,
  type UploadAppend,
  type UploadBegin,
  type UploadCommit,
  type VersionRead,
  type CategoryEffect,
  readPortrait,
  type AssetPortrait,
} from '@omne-harness/assets'
import type { AssetsProtocol, CreationDetail } from '@omne-harness/assets-protocol'
import { authorOperations } from './author-operations.ts'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  categoryAsker,
  type AuthorQuestions,
  type CategoriesPort,
  type ManagementPort,
  type TargetTenantPrincipals,
} from './ports.ts'

type Operations = AssetsProtocol['operations']
type Handlers = AccessContribution<AssetsProtocol>['operations']
type Answer<K extends keyof Operations> = AnswerOf<Operations[K]>
type AssetHandlers = Pick<
  Handlers,
  | 'describe-category'
  | 'list-assets'
  | 'describe-asset'
  | 'describe-asset-portrait'
  | 'create-asset'
  | 'begin-asset-upload'
  | 'append-asset-upload'
  | 'commit-asset-upload'
  | 'discard-asset-upload'
  | 'check-asset'
  | 'read-asset-version'
  | 'set-asset-enabled'
  | 'remove-asset'
  | 'query-asset-operation'
  | 'ask-extensions'
  | 'read-package'
>

export type AssetOperationsInput = Readonly<{
  management: () => ManagementPort | undefined
  categories: () => CategoriesPort | undefined
  principals: TargetTenantPrincipals
  questions?: AuthorQuestions | undefined
  settingsHolding?:
    | ((
        tenant: string,
        row: AssetRow,
      ) => Promise<Readonly<{ providerId: string; definitionId: string }> | undefined>)
    | undefined
  /** What keeps a holding that was just published from being used now, in words for a person; undefined when nothing does. */
  hindrance?:
    | ((tenant: TenantId, holding: string, category?: string) => Promise<string | undefined>)
    | undefined
}>

const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const DENIED = Object.freeze({ outcome: 'denied' as const })
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })
const NOT_FOUND = Object.freeze({ outcome: 'not-found' as const, body: {} })
const CONFLICT = Object.freeze({ outcome: 'conflict' as const, body: {} })
const NAME_REFUSED = Object.freeze({
  outcome: 'invalid' as const,
  body: { reason: 'capability-name' },
})

type Acting = Readonly<{ tenant: string; principal: Principal; face: ManagementPort }>

const publisherView = (publisher: Publisher) => {
  if (publisher.kind === 'agent') return { kind: 'agent', session: publisher.session } as const
  if (publisher.kind === 'unknown') return { kind: 'unknown' } as const
  const { through, takenFrom } = publisher
  return {
    kind: 'person',
    ...(through !== undefined && { through }),
    ...(takenFrom !== undefined && { takenFrom }),
  } as const
}

function rowView(
  row: AssetRow & { settingsHolding?: Readonly<{ providerId: string; definitionId: string }> },
) {
  const { summary } = row
  return {
    category: row.capability.category,
    name: row.capability.name,
    version: row.version,
    selection: row.selection,
    enabled: row.enabled,
    holding: row.holding,
    origin: row.origin,
    ...(row.settingsHolding === undefined ? {} : { settingsHolding: row.settingsHolding }),
    ...(row.from === undefined ? {} : { from: row.from }),
    ...(row.publisher === undefined ? {} : { publisher: publisherView(row.publisher) }),
    summary:
      summary === null
        ? null
        : {
            title: summary.title,
            description: summary.description,
            facts: summary.facts.map(({ name, text }) => ({ name, text })),
          },
  }
}

function listed(page: ManagedList): Answer<'list-assets'> {
  switch (page.kind) {
    case 'page':
      return {
        outcome: 'succeeded',
        body: { items: page.items.map(rowView), next: page.next, completeness: page.completeness },
      }
    case 'denied':
      return DENIED
    case 'unavailable':
      return UNAVAILABLE
    case 'invalid':
      return { outcome: 'invalid', body: {} }
    case 'unknown-category':
      return NOT_FOUND
  }
}

function described(asset: ManagedAsset): Answer<'describe-asset'> {
  switch (asset.kind) {
    case 'asset': {
      const { standing, content } = asset
      return {
        outcome: 'succeeded',
        body: {
          item: rowView(asset.row),
          revision: asset.revision,
          content:
            content.kind === 'data'
              ? { kind: 'data', body: content.body }
              : {
                  kind: 'directory',
                  entries: content.entries.map(({ path, bytes }) => ({ path, bytes })),
                },
          standing:
            standing.kind === 'filtered'
              ? { kind: 'filtered', reason: standing.reason, by: standing.by ?? null }
              : standing,
          settings: asset.settings,
        },
      }
    }
    case 'absent':
      return NOT_FOUND
    case 'denied':
      return DENIED
    case 'unavailable':
      return UNAVAILABLE
  }
}

function publishedBody(outcome: Extract<TenantPublishOutcome, Readonly<{ kind: 'published' }>>) {
  return { version: outcome.version, holding: outcome.holdingRef, changed: outcome.changed }
}

function uploadBody(outcome: Extract<UploadBegin, Readonly<{ kind: 'accepted' }>>) {
  return {
    partBytes: outcome.partBytes,
    received: outcome.received.map(({ path, bytes }) => ({ path, bytes })),
  }
}

function published(outcome: TenantPublishOutcome): Answer<'create-asset'> {
  switch (outcome.kind) {
    case 'published':
      return { outcome: 'succeeded', body: publishedBody(outcome) }
    case 'denied':
      return DENIED
    case 'unavailable':
      return UNAVAILABLE
    case 'unknown-category':
      return NOT_FOUND
    case 'conflict':
    case 'operation-conflict':
      return CONFLICT
    case 'invalid':
      return { outcome: 'invalid', body: { reason: outcome.reason } }
    case 'unknown':
      return UNKNOWN
  }
}

function committed(outcome: UploadCommit): Answer<'commit-asset-upload'> {
  if (outcome.kind === 'absent') return NOT_FOUND
  if (outcome.kind === 'incomplete')
    return { outcome: 'invalid', body: { reason: 'incomplete', missing: [...outcome.missing] } }
  return published(outcome)
}

function checked(outcome: ManagedCheck): Answer<'check-asset'> {
  switch (outcome.kind) {
    case 'checked': {
      const references = outcome.references.map(({ category, name }) => ({ category, name }))
      return { outcome: 'succeeded', body: { version: outcome.version, references } }
    }
    case 'absent':
    case 'unknown-category':
      return NOT_FOUND
    case 'incomplete':
      return { outcome: 'invalid', body: { reason: 'incomplete', missing: [...outcome.missing] } }
    case 'denied':
      return DENIED
    case 'unavailable':
      return UNAVAILABLE
    case 'conflict':
    case 'operation-conflict':
      return CONFLICT
    case 'invalid':
      return { outcome: 'invalid', body: { reason: outcome.reason } }
  }
}

function versionRead(read: VersionRead): Answer<'read-asset-version'> {
  switch (read.kind) {
    case 'body':
      return { outcome: 'succeeded', body: { kind: 'data', body: read.body } }
    case 'manifest': {
      const entries = read.entries.map(({ path, bytes, digest }) => ({ path, bytes, digest }))
      return { outcome: 'succeeded', body: { kind: 'directory', entries } }
    }
    case 'part': {
      const { part, next, bytes } = read
      return { outcome: 'succeeded', body: { kind: 'part', part, next, bytes } }
    }
    case 'absent':
      return NOT_FOUND
    case 'denied':
      return DENIED
    case 'unavailable':
      return UNAVAILABLE
  }
}

function begun(outcome: UploadBegin): Answer<'begin-asset-upload'> {
  switch (outcome.kind) {
    case 'accepted':
      return { outcome: 'succeeded', body: uploadBody(outcome) }
    case 'denied':
      return DENIED
    case 'unavailable':
      return UNAVAILABLE
    case 'unknown-category':
      return NOT_FOUND
    case 'operation-conflict':
      return CONFLICT
    case 'busy':
      return { outcome: 'limited', body: {} }
    case 'invalid':
      return { outcome: 'invalid', body: { reason: outcome.reason } }
  }
}

function appended(outcome: UploadAppend): Answer<'append-asset-upload'> {
  switch (outcome.kind) {
    case 'received':
      return { outcome: 'succeeded', body: { received: outcome.bytes } }
    case 'absent':
      return NOT_FOUND
    case 'denied':
      return DENIED
    case 'unavailable':
      return UNAVAILABLE
    case 'invalid':
      return { outcome: 'invalid', body: { reason: outcome.reason } }
  }
}

function changed(outcome: HoldingOutcome): Answer<'set-asset-enabled'> {
  switch (outcome.kind) {
    case 'changed':
      return { outcome: 'succeeded', body: {} }
    case 'no-change':
      return { outcome: 'no-change', body: {} }
    case 'absent':
      return outcome.broughtBy === undefined
        ? NOT_FOUND
        : { outcome: 'not-found', body: { broughtBy: outcome.broughtBy } }
    case 'denied':
      return DENIED
    case 'unavailable':
      return UNAVAILABLE
    case 'conflict':
    case 'operation-conflict':
      return CONFLICT
    case 'not-writable':
      return { outcome: 'not-writable', body: { reason: outcome.reason } }
    case 'unknown':
      return UNKNOWN
  }
}

/** A recall is a read: what it cannot know now is unavailable, never unknown. */
function recalled(outcome: RecallOutcome): Answer<'query-asset-operation'> {
  switch (outcome.kind) {
    case 'not-committed':
      return { outcome: 'not-committed', body: {} }
    case 'accepted':
      return { outcome: 'succeeded', body: uploadBody(outcome) }
    case 'published':
      return { outcome: 'succeeded', body: publishedBody(outcome) }
    case 'changed':
      return { outcome: 'succeeded', body: {} }
    case 'no-change':
      return { outcome: 'no-change', body: {} }
    case 'absent':
    case 'unknown-category':
      return NOT_FOUND
    case 'incomplete':
      return { outcome: 'invalid', body: { reason: 'incomplete', missing: [...outcome.missing] } }
    case 'invalid':
      return { outcome: 'invalid', body: { reason: outcome.reason } }
    case 'not-writable':
      return { outcome: 'not-writable', body: { reason: outcome.reason } }
    case 'conflict':
    case 'operation-conflict':
      return CONFLICT
    case 'busy':
      return { outcome: 'limited', body: {} }
    case 'denied':
      return DENIED
    case 'unavailable':
    case 'unknown':
      return UNAVAILABLE
  }
}

function detailOf(mode: CreationMode, contract: BodyContract): CreationDetail {
  if (mode === 'data') return { kind: 'data', schema: contract.schema }
  if (mode === 'directory' && contract.layout !== undefined) {
    const { limits, nameAt } = contract.layout
    const { files, fileBytes, totalBytes } = limits
    return {
      kind: 'directory',
      limits: { files, fileBytes, totalBytes },
      ...(nameAt === undefined ? {} : { nameAt }),
    }
  }
  return { kind: 'none' }
}

function requestOf(
  request: BodyOf<Operations['query-asset-operation']>['request'],
): ManagedRequest | undefined {
  switch (request.kind) {
    case 'create-asset':
    case 'begin-asset-upload': {
      const made = capabilityId(request.category, request.name)
      if (!made.ok) return undefined
      return request.kind === 'create-asset'
        ? { kind: 'create', capability: made.id, expect: request.expect }
        : {
            kind: 'begin',
            capability: made.id,
            entries: request.manifest,
            expect: request.expect,
          }
    }
    case 'commit-asset-upload':
      return { kind: 'commit' }
    case 'set-asset-enabled':
      return { kind: 'setEnabled', holding: request.holding, enabled: request.enabled }
    case 'remove-asset':
      return { kind: 'remove', holding: request.holding }
  }
}

async function read<T>(call: () => Promise<T>): Promise<T | typeof UNAVAILABLE> {
  try {
    return await call()
  } catch {
    return UNAVAILABLE
  }
}

async function write<T>(call: () => Promise<T>): Promise<T | typeof UNKNOWN> {
  try {
    return await call()
  } catch {
    return UNKNOWN
  }
}

const titlesOf = (title: string | undefined, pointTitle: string | undefined) => ({
  ...(title !== undefined && { title }),
  ...(pointTitle !== undefined && { pointTitle }),
})

const linesOf = (read: Awaited<ReturnType<CategoryEffect['impact']['of']>>) =>
  read.kind === 'changes'
    ? read.lines.map(({ mark, of, point, key, id, says, title, pointTitle }) => ({
        mark,
        of,
        point,
        key,
        id: id ?? null,
        says,
        ...titlesOf(title, pointTitle),
      }))
    : null

type Gives = readonly Readonly<{
  point: string
  key: string
  category: string
  categoryTitle: string
  name: string
  says: string
}>[]
type Given = Readonly<{ gives: Gives; completeness: 'complete' | 'partial' }>
const UNREAD = { entries: [], completeness: 'partial' } as const

const givenOf = ({ category, categoryTitle, name, says }: Gives[number]) => ({
  category,
  categoryTitle,
  name,
  says,
})

/** What the held asset gives in other categories, from where those categories keep what no holding does. */
async function givenBy(categories: CategoriesPort, tenant: string, from: string): Promise<Given> {
  const listed = await Promise.all(
    categories.list(tenant).map(async ({ category, display }) => {
      const elsewhere = categories.elsewhereOf(category, tenant)
      const read = await elsewhere?.list(tenant).catch(() => UNREAD)
      const gives = (read?.entries ?? []).flatMap(({ name, from: by, via, summary }) =>
        by !== from || via === undefined
          ? []
          : [
              {
                ...via,
                category,
                categoryTitle: display.title,
                name,
                says: summary?.description ?? '',
              },
            ],
      )
      return { gives, completeness: read?.completeness ?? 'complete' }
    }),
  )
  return {
    gives: listed.flatMap(({ gives }) => gives),
    completeness: listed.some(each => each.completeness === 'partial') ? 'partial' : 'complete',
  }
}

/** What a category that answers its effect tells of one held asset; nothing when it answers none. */
async function effectOf(
  categories: CategoriesPort | undefined,
  tenant: string,
  capability: CapabilityId,
) {
  const effect = categories?.effectOf(capability.category, tenant)
  if (categories === undefined || effect === undefined) return undefined
  try {
    const placed = await effect.placement.of({ tenant, capability })
    if (placed.kind !== 'placed') return undefined
    const given = await givenBy(categories, tenant, `${capability.category}:${capability.name}`)
    const [disable, remove] = await Promise.all(
      (['disable', 'remove'] as const).map(change =>
        effect.impact.of({ tenant, capability, change }),
      ),
    )
    const listingAt = (point: string) => {
      const listing = categories.atPoint(point, tenant)
      return listing === undefined || 'unusable' in listing ? undefined : listing
    }
    const unplaced = given.gives.filter(
      each => !placed.places.some(({ point, key }) => each.point === point && each.key === key),
    )
    return {
      places: placed.places.map(
        ({ point, key, id, side, code, standing, says, title, pointTitle }) => {
          const listing = side === 'server' ? listingAt(point) : undefined
          const gives = given.gives
            .filter(each => each.point === point && each.key === key)
            .map(givenOf)
          return {
            point,
            key,
            id: id ?? null,
            side: side ?? null,
            category: listing?.category ?? null,
            categoryTitle: listing?.display.title ?? null,
            standing,
            says,
            ...titlesOf(title, pointTitle),
            ...(code === undefined ? {} : { code }),
            ...(gives.length === 0 ? {} : { gives }),
          }
        },
      ),
      clients:
        placed.clients === null ? null : placed.clients.map(({ label, says }) => ({ label, says })),
      advice: placed.advice,
      disable: disable === undefined ? null : linesOf(disable),
      remove: remove === undefined ? null : linesOf(remove),
      ...(placed.reaches === undefined ? {} : { reaches: placed.reaches }),
      ...(unplaced.length === 0 ? {} : { gives: unplaced.map(givenOf) }),
      ...(given.completeness === 'partial' ? { givesCompleteness: 'partial' as const } : {}),
    }
  } catch {
    return undefined
  }
}

/** What the category of a held asset draws of it: null when a usable category draws none; undefined when it cannot be told now. */
async function portraitOf(
  categories: CategoriesPort | undefined,
  tenant: string,
  capability: CapabilityId,
): Promise<AssetPortrait | null | undefined> {
  const listing = categories?.describe(capability.category, tenant)
  if (categories === undefined || listing === undefined || 'unusable' in listing) return undefined
  const portrait = categories.portraitOf(capability.category, tenant)
  if (portrait === undefined) return null
  try {
    const answer = await portrait.of({ tenant, capability })
    return answer.kind === 'drawn' ? readPortrait(answer.portrait) : undefined
  } catch {
    return undefined
  }
}

function withSettingsHolding(
  input: AssetOperationsInput,
  tenant: string,
  value: ManagedList,
): Promise<ManagedList>
function withSettingsHolding(
  input: AssetOperationsInput,
  tenant: string,
  value: ManagedAsset,
): Promise<ManagedAsset>
async function withSettingsHolding(
  input: AssetOperationsInput,
  tenant: string,
  value: ManagedList | ManagedAsset,
): Promise<ManagedList | ManagedAsset> {
  const project = async (row: AssetRow): Promise<AssetRow> => {
    const settingsHolding = await input.settingsHolding?.(tenant, row)
    return settingsHolding === undefined ? row : { ...row, settingsHolding }
  }
  if (value.kind === 'page') return { ...value, items: await Promise.all(value.items.map(project)) }
  if (value.kind === 'asset') return { ...value, row: await project(value.row) }
  return value
}

const notedBy =
  ({ hindrance }: AssetOperationsInput) =>
  async <T extends Answer<'commit-asset-upload'>>(
    tenant: TenantId,
    answer: T,
    category?: string,
  ): Promise<T> => {
    if (answer.outcome !== 'succeeded' || hindrance === undefined) return answer
    const note = await hindrance(tenant, answer.body.holding, category).catch(() => undefined)
    return note === undefined ? answer : { ...answer, body: { ...answer.body, note } }
  }

type Seat = Readonly<{
  acting(
    login: LoginIdentity,
    tenant: TenantId,
  ): Promise<Acting | typeof DENIED | typeof UNAVAILABLE>
  withCapability<T>(
    category: string,
    name: string,
    refused: T,
    use: (capability: CapabilityId) => Promise<T>,
  ): Promise<T>
}>

function seatOf(input: AssetOperationsInput): Seat {
  async function acting(
    login: LoginIdentity,
    tenant: TenantId,
  ): Promise<Acting | typeof DENIED | typeof UNAVAILABLE> {
    const text = tenantCodec.encode(tenant)
    if (!text.ok) throw new TypeError('assets-access: tenant is not a minted TenantId')
    let issued: Awaited<ReturnType<TargetTenantPrincipals['actingFor']>>
    try {
      issued = await input.principals.actingFor(login, text.value)
    } catch {
      return UNAVAILABLE
    }
    if ('refused' in issued) return issued.refused === 'denied' ? DENIED : UNAVAILABLE
    const face = input.management()
    return face === undefined ? UNAVAILABLE : { tenant: text.value, principal: issued.ok, face }
  }
  const withCapability = <T>(
    category: string,
    name: string,
    refused: T,
    use: (capability: CapabilityId) => Promise<T>,
  ): Promise<T> => {
    const made = capabilityId(category, name)
    return made.ok ? use(made.id) : Promise.resolve(refused)
  }
  return { acting, withCapability }
}

type ReadName =
  | 'describe-category'
  | 'list-assets'
  | 'describe-asset'
  | 'describe-asset-portrait'
  | 'check-asset'
  | 'read-asset-version'
  | 'query-asset-operation'

function readOperations(
  input: AssetOperationsInput,
  { acting, withCapability }: Seat,
): Pick<AssetHandlers, ReadName> {
  return {
    async 'describe-category'(call, body) {
      const asker = await categoryAsker(input.principals, call.principal, body.tenant)
      if (asker === 'denied') return DENIED
      const categories = input.categories()
      if (categories === undefined || asker === 'basis-unavailable') return UNAVAILABLE
      const listing = categories.describe(body.category, asker)
      const contract = categories.lookup(body.category, asker)
      if (listing !== undefined && 'unusable' in listing) return UNAVAILABLE
      if (listing === undefined || contract === undefined) return NOT_FOUND
      return {
        outcome: 'succeeded',
        body: {
          category: listing.category,
          title: listing.display.title,
          summary: listing.display.summary,
          hint: listing.display.creation ?? null,
          creation: detailOf(listing.creation, contract),
        },
      }
    },
    async 'list-assets'(call, body) {
      const a = await acting(call.principal, body.tenant)
      if ('outcome' in a) return a
      const { category, after, limit } = body
      const page = await read(() => a.face.list({ ...a, category, after, limit }))
      if ('outcome' in page) return page
      return listed(await withSettingsHolding(input, a.tenant, page))
    },
    async 'describe-asset'(call, body) {
      const a = await acting(call.principal, body.tenant)
      if ('outcome' in a) return a
      return withCapability(body.category, body.name, NOT_FOUND, async capability => {
        const asset = await read(() => a.face.describe({ ...a, capability }))
        if ('outcome' in asset) return asset
        const answer = described(await withSettingsHolding(input, a.tenant, asset))
        if (answer.outcome !== 'succeeded') return answer
        const effect = await effectOf(input.categories(), a.tenant, capability)
        return effect === undefined ? answer : { ...answer, body: { ...answer.body, effect } }
      })
    },
    async 'describe-asset-portrait'(call, body) {
      const a = await acting(call.principal, body.tenant)
      if ('outcome' in a) return a
      return withCapability(body.category, body.name, NOT_FOUND, async capability => {
        const asset = await read(() => a.face.describe({ ...a, capability }))
        if ('outcome' in asset) return asset
        const held = described(asset)
        if (held.outcome !== 'succeeded') return held
        const portrait = await portraitOf(input.categories(), a.tenant, capability)
        return portrait === undefined ? UNAVAILABLE : { outcome: 'succeeded', body: { portrait } }
      })
    },
    async 'check-asset'(call, body) {
      const a = await acting(call.principal, body.tenant)
      if ('outcome' in a) return a
      return withCapability(body.category, body.name, NAME_REFUSED, async capability => {
        const outcome = await read(() =>
          a.face.check({ ...a, capability, content: body.content, expect: body.expect }),
        )
        return 'outcome' in outcome ? outcome : checked(outcome)
      })
    },
    async 'read-asset-version'(call, { tenant, category, name, ...asked }) {
      const a = await acting(call.principal, tenant)
      if ('outcome' in a) return a
      return withCapability(category, name, NOT_FOUND, async capability => {
        const outcome = await read(() => a.face.readVersion({ ...a, capability, ...asked }))
        return 'outcome' in outcome ? outcome : versionRead(outcome)
      })
    },
    async 'query-asset-operation'(call, body) {
      const a = await acting(call.principal, body.tenant)
      if ('outcome' in a) return a
      const request = requestOf(body.request)
      if (request === undefined) return NAME_REFUSED
      const outcome = await read(() =>
        a.face.recall({ ...a, operationId: body.operation, request }),
      )
      return 'outcome' in outcome ? outcome : recalled(outcome)
    },
  }
}

function writeOperations(
  { acting, withCapability }: Seat,
  noted: ReturnType<typeof notedBy>,
): Omit<AssetHandlers, ReadName | 'ask-extensions' | 'read-package'> {
  return {
    async 'create-asset'(call, body) {
      const a = await acting(call.principal, body.tenant)
      if ('outcome' in a) return a
      return withCapability(body.category, body.name, NAME_REFUSED, async capability => {
        const outcome = await write(() =>
          a.face.createFromData({
            ...a,
            operationId: body.operation,
            capability,
            body: body.body,
            expect: body.expect,
          }),
        )
        return 'outcome' in outcome
          ? outcome
          : noted(body.tenant, published(outcome), body.category)
      })
    },
    async 'begin-asset-upload'(call, body) {
      const a = await acting(call.principal, body.tenant)
      if ('outcome' in a) return a
      return withCapability(body.category, body.name, NAME_REFUSED, async capability => {
        const outcome = await write(() =>
          a.face.beginUpload({
            ...a,
            operationId: body.operation,
            capability,
            entries: body.manifest,
            expect: body.expect,
          }),
        )
        return 'outcome' in outcome ? outcome : begun(outcome)
      })
    },
    async 'append-asset-upload'(call, body) {
      const a = await acting(call.principal, body.tenant)
      if ('outcome' in a) return a
      const { upload, path, offset, bytes } = body
      const outcome = await write(() =>
        a.face.appendUpload({ ...a, operationId: upload, path, offset, bytes }),
      )
      return 'outcome' in outcome ? outcome : appended(outcome)
    },
    async 'commit-asset-upload'(call, body) {
      const a = await acting(call.principal, body.tenant)
      if ('outcome' in a) return a
      const { upload, takenFrom } = body
      const outcome = await write(() =>
        a.face.createFromUpload({ ...a, operationId: upload, takenFrom }),
      )
      return 'outcome' in outcome ? outcome : noted(body.tenant, committed(outcome))
    },
    async 'discard-asset-upload'(call, body) {
      const a = await acting(call.principal, body.tenant)
      if ('outcome' in a) return a
      const outcome = await write(() => a.face.discardUpload({ ...a, operationId: body.upload }))
      if ('outcome' in outcome) return outcome
      if (outcome.kind === 'denied') return DENIED
      return outcome.kind === 'unavailable' ? UNAVAILABLE : { outcome: 'succeeded', body: {} }
    },
    async 'set-asset-enabled'(call, body) {
      const a = await acting(call.principal, body.tenant)
      if ('outcome' in a) return a
      const { operation, holding, enabled } = body
      const outcome = await write(() =>
        a.face.setEnabled({ ...a, operationId: operation, holding, enabled }),
      )
      return 'outcome' in outcome ? outcome : changed(outcome)
    },
    async 'remove-asset'(call, body) {
      const a = await acting(call.principal, body.tenant)
      if ('outcome' in a) return a
      const { operation, holding } = body
      const outcome = await write(() => a.face.remove({ ...a, operationId: operation, holding }))
      return 'outcome' in outcome ? outcome : changed(outcome)
    },
  }
}

export function createAssetOperations(input: AssetOperationsInput): AssetHandlers {
  const seat = seatOf(input)
  return {
    ...readOperations(input, seat),
    ...writeOperations(seat, notedBy(input)),
    ...authorOperations(input.principals, input.questions),
  }
}

import type { Context } from '@deepseek-ai/cordis'
import { heldPoint, type BodyContract } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import type { JsonValue } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import { SettingDefinitionsSchema, type SettingItem } from '@omne-harness/settings'
import { defineRow } from '../../../src/row.ts'
import type { busyStorage } from '../../support/busy-storage.ts'
import { pollUntil } from '../../support/poll.ts'
import type { ProtocolClients } from '../../support/protocol-clients.ts'
import type { AddedRow, ReleaseTree } from '../../support/release-tree.ts'

type BusyStorage = ReturnType<typeof busyStorage>
type Assets = ProtocolClients['assets']
type Answer = Awaited<ReturnType<Assets['list-settings']>>
type Listed = Extract<Answer, { outcome: 'succeeded' }>['body']

const PAGED = 'paged'
const text = (value: string): JsonValue => ({ kind: 'string', value })
const object = (fields: Readonly<Record<string, JsonValue>>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(fields).map(([key, value]) => ({ key, value })),
})

const item = (
  id: string,
  more: Partial<SettingItem> & Readonly<{ retired?: SettingItem['presentation']['retired'] }> = {},
): SettingItem => {
  const { retired, ...rest } = more
  return {
    id,
    groupId: 'general',
    category: 'preference',
    presentation: {
      title: id,
      description: id,
      impact: id,
      clear: id,
      adoption: 'next-read',
      ...(retired === undefined ? {} : { retired }),
    },
    valueSchema: { type: 'string' },
    default: { kind: 'absent' },
    merge: 'override',
    sensitivity: 'ordinary',
    ...rest,
  }
}

/** An ordinary item, a secret one, and one that was given up: nobody set it, so nobody is told of it. */
const contract: BodyContract = {
  category: PAGED,
  schema: object({ type: text('object') }),
  judge: () => ({ ok: true }),
  deriveDeclarations: () => ({ entries: [] }),
  references: () => [],
  settings: (_body, context) =>
    SettingDefinitionsSchema.parse({
      providerId: `${PAGED}.${context?.capabilityName ?? ''}`,
      definitionId: PAGED,
      version: context?.definition ?? '1',
      groups: [{ id: 'general', parentId: null, title: PAGED, description: PAGED, order: 0 }],
      items: [
        item('region', { default: { kind: 'value', value: 'east' } }),
        item('token', { sensitivity: 'secret', category: 'binding' }),
        item('former', {
          default: { kind: 'value', value: 'off' },
          retired: { reason: 'gone', now: 'nothing' },
        }),
      ],
    }),
  summarize: () => ({ title: PAGED, description: PAGED, facts: [] }),
}

export const PAGED_ROW: AddedRow = {
  id: 'paged-category',
  plugin: 'pagedCategoryRow',
  config: {},
  definition: defineRow({
    row: 'paged-category',
    implementation: 'real',
    manifest: { provides: [], injects: [assetCategoriesKey], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin: {
      name: 'paged-category',
      inject: [assetCategoriesKey],
      apply(ctx: Context) {
        ctx.assetCategories.contribute(
          { contract, display: { title: PAGED, summary: PAGED, creation: PAGED } },
          heldPoint({ name: 'test.paged', key: 'the item name', summary: 'Held items.' }),
        )
      },
    },
  }),
}

const searchBody = (target: string): JsonValue =>
  object({
    engine: text('jina'),
    protocolVersion: { kind: 'number', lexeme: '1' },
    target: text(target),
    options: object({}),
    credentials: {
      kind: 'array',
      items: [
        object({ item: text('apiKey'), header: text('authorization'), scheme: text('bearer') }),
      ],
    },
  })

function done<T extends Readonly<{ outcome: string }>>(what: string, answer: T) {
  if (answer.outcome !== 'succeeded') throw new Error(`${what}: ${JSON.stringify(answer)}`)
  return answer as Extract<T, { outcome: 'succeeded' }>
}

const named = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, at) => `${prefix}-${String(at).padStart(2, '0')}`)

/** 40 holdings of the tenant's own: ordinary, secret and given-up items, endpoints with a gate, two search configurations. */
export async function holdForty(assets: Assets, tenant: TenantId): Promise<void> {
  const create = async (category: string, name: string, body: JsonValue) =>
    done(
      `create ${name}`,
      await assets['create-asset']({ tenant, operation: name, category, name, body }),
    )
  const set = async (category: string, name: string, item: string, value: object) => {
    const owner = { kind: 'asset', category, name } as const
    const described = done(
      `describe ${name} ${item}`,
      await assets['describe-setting']({ tenant, owner, item }),
    )
    return done(
      `set ${name} ${item}`,
      await assets['set-setting']({
        tenant,
        owner,
        item,
        operation: `set-${name}-${item}`,
        expectedRevision: described.body.item.revision,
        value: value as never,
      }),
    )
  }
  for (const name of named('paged', 26)) await create(PAGED, name, object({ name: text(name) }))
  await set(PAGED, 'paged-03', 'region', { kind: 'ordinary', value: text('west') })
  await set(PAGED, 'paged-05', 'token', { kind: 'secret', secret: 'not-a-real-secret' })
  const endpoints = named('endpoint', 12)
  for (const name of endpoints)
    await create(
      'mcp',
      name,
      object({ name: text(name), transport: text('streamable-http'), auth: text('none') }),
    )
  await create('web-search', 'mine-a', searchBody('https://a.example/'))
  await create('web-search', 'mine-b', searchBody('https://b.example/'))
  await set('web-search', 'mine-b', 'apiKey', { kind: 'secret', secret: 'not-a-real-secret' })
  // The gate of an endpoint is declared a moment after the endpoint is held: until then its row says otherwise.
  for (const name of endpoints)
    await pollUntil(
      `the gate of ${name}`,
      () =>
        assets['describe-setting']({
          tenant,
          owner: { kind: 'asset', category: 'mcp', name },
          item: 'invoke',
        }),
      answer =>
        answer.outcome === 'succeeded' &&
        answer.body.item.kind === 'permission' &&
        answer.body.item.undeclared === undefined,
    )
}

type Counted = Readonly<{
  /** Captures of the whole settings catalog. */
  captures: number
  /** Reads of one holding by its reference. */
  holdings: number
}>

/** Counts what the storage is asked while `work` runs. The endpoints read on their own after one changed, each by its
 * name: those reads name what they want, so they are not among the ones counted here. */
async function counting<T>(
  storage: BusyStorage,
  work: () => Promise<T>,
): Promise<Readonly<{ value: T; counted: Counted }>> {
  const counted = { captures: 0, holdings: 0 }
  storage.starts({
    commit(request, next) {
      if (
        request.identity.operation === 'settings.capture' &&
        JSON.stringify(request.commands).includes('"targets":[]')
      )
        counted.captures += 1
      return next()
    },
    read(request, next) {
      const { kind } = (request.input ?? {}) as Readonly<{ kind?: string }>
      if (kind === 'holding') counted.holdings += 1
      return next()
    },
  })
  try {
    return { value: await work(), counted }
  } finally {
    storage.ends()
  }
}

export type Page = Readonly<{ body: Listed; counted: Counted }>

/** Every page of the asset settings at this size, with what each cost. */
export async function pagesOf(
  { clients, storage }: Pick<ReleaseTree, 'clients'> & Readonly<{ storage: BusyStorage }>,
  tenant: TenantId,
  limit: number,
  scope: Parameters<Assets['list-settings']>[0]['scope'] = { kind: 'asset' },
): Promise<readonly Page[]> {
  const pages: Page[] = []
  let after: string | null = null
  do {
    const at: string | null = after
    const { value, counted }: Awaited<ReturnType<typeof counting<Answer>>> = await counting(
      storage,
      () => clients.assets['list-settings']({ tenant, scope, after: at, limit }),
    )
    const { body }: Readonly<{ body: Listed }> = done(`list at ${String(at)}`, value)
    pages.push({ body, counted })
    after = body.next
  } while (after !== null)
  return pages
}

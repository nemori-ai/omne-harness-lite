import {
  digestBytes,
  isReadBody,
  readBodyText,
  readSnapshot,
  refusal,
  type SyncBodyContract,
  type CategoryDisplay,
  type JsonValue,
  type Judgment,
} from '@omne-harness/assets'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { decodeProviderName } from './provider-name.ts'
import { MODALITIES, type Modality } from '@omne-harness/modality'
import { REASONING_EFFORTS, type ProviderName, type ReasoningEffort } from './root.ts'

export const MODEL_PROVIDER_CATEGORY = 'model-provider'

export const modelProviderCategoryDisplay: CategoryDisplay = Object.freeze({
  title: '模型供应商',
  summary: '一个模型服务的接入方式与它要的凭据。',
  creation:
    '模型供应商随发行装配定义，不经通用入口由租户新建；租户只在设置页为已登记的供应商填写凭据。',
  when: '你要接一个发行里还没有的模型服务时，做这一类。',
  trial: '发布并配上凭据之后，用它的型号起一轮：请求记录里写着发给了谁。',
})

export type CredentialItemDeclaration = Readonly<{
  item: string
  title: string
  description: string
  impact: string
  clear: string
}>

/** One entry of the gateway: its interface, its address, and the request compression it takes. */
export type ModelProviderEndpoint = Readonly<{
  protocol: string
  url: string
  endMarker?: string
  requestEncoding?: 'gzip'
}>

/** One model of the provider model catalog: what the provider adapts, and whether the release enables it. */
type CatalogCommon = Readonly<{
  model: string
  title: string
  input: readonly Modality[]
  /** Empty where a model gives no content: vectors, or an order. */
  output: readonly Modality[]
  enabled: boolean
}>
export type LlmCatalog = Readonly<{
  kind: 'llm'
  window: string
  efforts: readonly ReasoningEffort[]
}>
export type DecisionsCatalog = Readonly<{ kind: 'decisions'; maxQuestions?: string }>
export type LiveCatalog = Readonly<{ kind: 'live'; maxSessionSeconds?: string }>
export type GenerationCatalog = Readonly<{ kind: 'generation'; maxProducts?: string }>
export type EmbeddingCatalog = Readonly<{
  kind: 'embedding'
  dimensions: readonly string[]
  maxItems: string
}>
export type RerankCatalog = Readonly<{ kind: 'rerank'; maxDocuments: string }>
type OwnCatalog =
  | LlmCatalog
  | DecisionsCatalog
  | LiveCatalog
  | GenerationCatalog
  | EmbeddingCatalog
  | RerankCatalog
export type CatalogModel = CatalogCommon & OwnCatalog
export type CatalogKind = CatalogModel['kind']

export const CATALOG_KINDS = [
  'llm',
  'decisions',
  'live',
  'generation',
  'embedding',
  'rerank',
] as const satisfies readonly CatalogKind[]

export type ProviderAccounting = Readonly<{
  place: string
  costUnit: string
  generation?: Readonly<{ requestHeader: string; path: string }>
  prices?: Readonly<{ url: string; query: string }>
}>

export type ProviderAuth = 'bearer' | 'key'

export type ProviderUploads = Readonly<{
  url: string
  hosts: readonly string[]
  lifetime: Readonly<{ header: string; field: string }>
}>

export type ProviderBatches = Readonly<{
  url: string
  paths: readonly Readonly<{ protocol: string; path: string }>[]
  cancels: boolean
  files?: string
  priceRatio?: string
}>

export type ModelProviderBody = Readonly<{
  name: ProviderName
  endpoints: readonly ModelProviderEndpoint[]
  accounting: ProviderAccounting
  credentials: readonly CredentialItemDeclaration[]
  models: readonly CatalogModel[]
  auth?: ProviderAuth
  productHosts?: readonly string[]
  uploads?: ProviderUploads
  batches?: ProviderBatches
}>

/** What a tenant chose over a catalog: the models of each kind that are on, and the default effort of some chat models. */
export type ProviderPreferences = Readonly<{
  enabled: Readonly<Record<CatalogKind, ReadonlySet<string>>>
  efforts: ReadonlyMap<string, ReasoningEffort>
}>

/** The two settings of a tenant: on or off, and the default reasoning effort, per catalog model. */
export const MODEL_SWITCHES = 'model-switches'
export const MODEL_REASONING_EFFORTS = 'model-reasoning-efforts'

export type ModelProviderBodyRejection =
  | 'not-an-object'
  | 'invalid-name'
  | 'name-mismatch'
  | 'invalid-endpoints'
  | 'invalid-protocol'
  | 'duplicate-protocol'
  | 'invalid-endpoint'
  | 'invalid-accounting'
  | 'invalid-credentials'
  | 'duplicate-credential'
  | 'invalid-models'
  | 'invalid-auth'
  | 'invalid-product-hosts'
  | 'invalid-uploads'
  | 'invalid-batches'

const CREDENTIAL_ITEM = /^[a-zA-Z][a-zA-Z0-9]{0,63}$/u
const HEADER_NAME = /^[a-z][a-z0-9-]{0,63}$/u
const PRODUCT_HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?([.][a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/u
const CREDENTIALS_GROUP = 'credentials'
const SETTINGS_PROVIDER_ID = MODEL_PROVIDER_CATEGORY

const schemaRead = readBodyText(
  '{"kind":"model-provider-body","properties":{"name":"string","auth":"string","productHosts":["string"],"uploads":{"url":"string","hosts":["string"],"lifetime":{"header":"string","field":"string"}},"batches":{"url":"string","paths":[{"protocol":"string","path":"string"}],"cancels":"boolean","files":"string","priceRatio":"string"},"endpoints":[{"protocol":"string","url":"string","endMarker":"string","requestEncoding":"string"}],"accounting":{"place":"string","costUnit":"string","generation":{"requestHeader":"string","path":"string"},"prices":{"url":"string","query":"string"}},"credentials":[{"item":"string","title":"string","description":"string","impact":"string","clear":"string"}],"models":[{"kind":"string","model":"string","title":"string","input":["string"],"output":["string"],"window":"string","efforts":["string"],"maxQuestions":"string","dimensions":["string"],"maxItems":"string","maxDocuments":"string","enabled":"boolean"}]}}',
  {
    maxBytes: 2200,
    maxDepth: 8,
    maxItems: 64,
    maxMembers: 16,
    maxStringLength: 200,
    maxNumberLength: 20,
  },
)
if (schemaRead.kind !== 'ok') throw new TypeError('model provider schema text is not a document')
const schema: JsonValue = schemaRead.value

export function parseModelProviderBody(
  body: unknown,
  capabilityName?: string,
): Outcome<ModelProviderBody, ModelProviderBodyRejection> {
  if (!isObject(body)) return fail('not-an-object')
  const decoded = decodeProviderName(stringField(body, 'name'))
  if (!('ok' in decoded)) return fail('invalid-name')
  const name = decoded.ok
  if (capabilityName !== undefined && name !== capabilityName) return fail('name-mismatch')
  const endpoints = endpointsOf(field(body, 'endpoints'))
  if (typeof endpoints === 'string') return fail(endpoints)
  const accounting = accountingOf(field(body, 'accounting'))
  if (accounting === undefined) return fail('invalid-accounting')
  const credentials = credentialsOf(field(body, 'credentials'))
  if (credentials === 'invalid') return fail('invalid-credentials')
  if (new Set(credentials.map(entry => entry.item)).size !== credentials.length)
    return fail('duplicate-credential')
  const models = modelsOf(field(body, 'models'))
  if (models === undefined) return fail('invalid-models')
  const auth = authOf(field(body, 'auth'))
  if (auth === 'invalid') return fail('invalid-auth')
  const productHosts = productHostsOf(field(body, 'productHosts'))
  if (productHosts === 'invalid') return fail('invalid-product-hosts')
  const uploads = uploadsOf(field(body, 'uploads'))
  if (uploads === 'invalid') return fail('invalid-uploads')
  const batches = batchesOf(field(body, 'batches'))
  if (batches === 'invalid') return fail('invalid-batches')
  return succeed({
    name,
    endpoints,
    accounting,
    credentials,
    models,
    ...(auth === undefined ? {} : { auth }),
    ...(productHosts === undefined ? {} : { productHosts }),
    ...(uploads === undefined ? {} : { uploads }),
    ...(batches === undefined ? {} : { batches }),
  })
}

export function readModelProviderBody(body: unknown): ModelProviderBody | undefined {
  const parsed = parseModelProviderBody(body)
  return 'ok' in parsed ? parsed.ok : undefined
}

export function modelProviderBodyContract(): SyncBodyContract {
  return {
    category: MODEL_PROVIDER_CATEGORY,
    schema,
    judge,
    deriveDeclarations(body, context) {
      typed(body, context?.capabilityName)
      return { entries: [] }
    },
    settings(body, context) {
      return preferencesAndCredentials(typed(body, context?.capabilityName))
    },
    references(body, context) {
      typed(body, context?.capabilityName)
      return []
    },
  }
}

function judge(body: unknown, context?: { capabilityName?: string }): Judgment {
  const parsed = parseModelProviderBody(body, context?.capabilityName)
  return 'ok' in parsed ? { ok: true } : refusal(parsed.failure)
}

function typed(body: unknown, capabilityName: string | undefined): ModelProviderBody {
  const parsed = parseModelProviderBody(body, capabilityName)
  if (!('ok' in parsed))
    throw new TypeError(`model provider body failed judgment: ${parsed.failure}`)
  return parsed.ok
}

function endpointsOf(
  value: JsonValue | undefined,
):
  | readonly ModelProviderEndpoint[]
  | 'invalid-endpoints'
  | 'invalid-protocol'
  | 'duplicate-protocol'
  | 'invalid-endpoint' {
  const tree = readSnapshot(value)
  if (tree === undefined || tree.kind !== 'array' || tree.items.length === 0)
    return 'invalid-endpoints'
  const out: ModelProviderEndpoint[] = []
  for (const entry of tree.items) {
    if (!isObject(entry)) return 'invalid-endpoint'
    const protocol = stringField(entry, 'protocol')
    if (protocol === undefined || protocol === '') return 'invalid-protocol'
    if (out.some(item => item.protocol === protocol)) return 'duplicate-protocol'
    const url = stringField(entry, 'url')
    if (url === undefined || !isEndpointUrl(url)) return 'invalid-endpoint'
    let endMarker: string | undefined
    if (field(entry, 'endMarker') !== undefined) {
      endMarker = stringField(entry, 'endMarker')
      if (endMarker === undefined || endMarker === '') return 'invalid-endpoint'
    }
    const encoded = field(entry, 'requestEncoding') !== undefined
    if (encoded && stringField(entry, 'requestEncoding') !== 'gzip') return 'invalid-endpoint'
    out.push({
      protocol,
      url,
      ...(endMarker === undefined ? {} : { endMarker }),
      ...(encoded ? { requestEncoding: 'gzip' as const } : {}),
    })
  }
  return out
}

function authOf(value: JsonValue | undefined): ProviderAuth | undefined | 'invalid' {
  if (value === undefined) return undefined
  return value.kind === 'string' && (value.value === 'bearer' || value.value === 'key')
    ? value.value
    : 'invalid'
}

function productHostsOf(value: JsonValue | undefined): readonly string[] | undefined | 'invalid' {
  if (value === undefined) return undefined
  const hosts = textsOf(value)
  return hosts !== undefined && hosts.every(host => PRODUCT_HOST.test(host)) ? hosts : 'invalid'
}

function uploadsOf(value: JsonValue | undefined): ProviderUploads | undefined | 'invalid' {
  if (value === undefined) return undefined
  if (!isObject(value)) return 'invalid'
  const url = stringField(value, 'url')
  const address = url !== undefined && URL.canParse(url) ? new URL(url) : null
  const hosts = productHostsOf(field(value, 'hosts'))
  const lifetime = field(value, 'lifetime')
  const header = isObject(lifetime) ? stringField(lifetime, 'header') : undefined
  const name = isObject(lifetime) ? stringField(lifetime, 'field') : undefined
  if (
    address?.protocol !== 'https:' ||
    address.username !== '' ||
    address.password !== '' ||
    address.hash !== '' ||
    hosts === undefined ||
    hosts === 'invalid' ||
    header === undefined ||
    !HEADER_NAME.test(header) ||
    name === undefined ||
    name === ''
  )
    return 'invalid'
  return { url: address.href, hosts, lifetime: { header, field: name } }
}

const PRICE_RATIO = /^(?:0(?:\.[0-9]+)?|1)$/u

function batchesOf(value: JsonValue | undefined): ProviderBatches | undefined | 'invalid' {
  if (value === undefined) return undefined
  if (!isObject(value)) return 'invalid'
  const url = stringField(value, 'url')
  const cancels = field(value, 'cancels')
  const listed = readSnapshot(field(value, 'paths'))
  const files = optionalText(value, 'files')
  const priceRatio = optionalText(value, 'priceRatio')
  if (url === undefined || !isBatchUrl(url) || files === null || priceRatio === null)
    return 'invalid'
  if (files !== undefined && (!isBatchUrl(files) || new URL(files).host !== new URL(url).host))
    return 'invalid'
  if (priceRatio !== undefined && !PRICE_RATIO.test(priceRatio)) return 'invalid'
  if (cancels?.kind !== 'boolean' || listed?.kind !== 'array' || listed.items.length === 0)
    return 'invalid'
  const paths: { protocol: string; path: string }[] = []
  for (const entry of listed.items) {
    const protocol = isObject(entry) ? stringField(entry, 'protocol') : undefined
    const path = isObject(entry) ? stringField(entry, 'path') : undefined
    if (protocol === undefined || path === undefined || !path.startsWith('/')) return 'invalid'
    if (paths.some(each => each.protocol === protocol)) return 'invalid'
    paths.push({ protocol, path })
  }
  return {
    url,
    paths,
    cancels: cancels.value,
    ...(files === undefined ? {} : { files }),
    ...(priceRatio === undefined ? {} : { priceRatio }),
  }
}

const isBatchUrl = (url: string): boolean => isEndpointUrl(url) && /^https:.*[^/]$/u.test(url)

function optionalText(body: JsonValue, key: string): string | undefined | null {
  return field(body, key) === undefined ? undefined : (stringField(body, key) ?? null)
}

function accountingOf(value: JsonValue | undefined): ModelProviderBody['accounting'] | undefined {
  if (!isObject(value)) return undefined
  const place = stringField(value, 'place')
  const costUnit = stringField(value, 'costUnit')
  if (place === undefined || place === '' || costUnit === undefined || costUnit === '')
    return undefined
  const stated = field(value, 'generation')
  const generation = stated === undefined ? undefined : generationOf(stated)
  if (stated !== undefined && generation === undefined) return undefined
  const listed = field(value, 'prices')
  const prices = listed === undefined ? undefined : pricesOf(listed)
  if (listed !== undefined && prices === undefined) return undefined
  return {
    place,
    costUnit,
    ...(generation === undefined ? {} : { generation }),
    ...(prices === undefined ? {} : { prices }),
  }
}

function pricesOf(value: JsonValue): ProviderAccounting['prices'] {
  const url = stringField(value, 'url')
  const query = stringField(value, 'query')
  if (url === undefined || query === undefined || query === '') return undefined
  const address = URL.canParse(url) ? new URL(url) : null
  return address?.protocol === 'https:' && address.search === '' && address.hash === ''
    ? { url: address.href, query }
    : undefined
}

function generationOf(value: JsonValue): ProviderAccounting['generation'] {
  const requestHeader = stringField(value, 'requestHeader')
  const path = stringField(value, 'path')
  return requestHeader === undefined ||
    !HEADER_NAME.test(requestHeader) ||
    path === undefined ||
    !path.startsWith('/')
    ? undefined
    : { requestHeader, path }
}

function credentialsOf(value: JsonValue | undefined): CredentialItemDeclaration[] | 'invalid' {
  const tree = readSnapshot(value)
  if (tree === undefined || tree.kind !== 'array') return 'invalid'
  const out: CredentialItemDeclaration[] = []
  for (const entry of tree.items) {
    const item = stringField(entry, 'item')
    const title = stringField(entry, 'title')
    const description = stringField(entry, 'description')
    const impact = stringField(entry, 'impact')
    const clear = stringField(entry, 'clear')
    if (
      item === undefined ||
      !CREDENTIAL_ITEM.test(item) ||
      !title ||
      !description ||
      !impact ||
      !clear
    )
      return 'invalid'
    out.push({ item, title, description, impact, clear })
  }
  return out
}

function isEndpointUrl(text: string): boolean {
  if (!URL.canParse(text)) return false
  const url = new URL(text)
  const scheme = url.protocol === 'https:' || url.protocol === 'wss:'
  return scheme && url.username === '' && url.password === '' && url.hash === ''
}

function stringField(body: unknown, key: string): string | undefined {
  const value = field(body, key)
  return value?.kind === 'string' ? value.value : undefined
}

function field(body: unknown, key: string): JsonValue | undefined {
  const document = readSnapshot(body)
  if (document === undefined || document.kind !== 'object') return undefined
  return document.entries.find(entry => entry.key === key)?.value
}

function isObject(body: unknown): boolean {
  if (!isReadBody(body)) return false
  return readSnapshot(body)?.kind === 'object'
}

const PREFERENCES_GROUP = 'models'

const PREFERENCE_ITEMS = [
  {
    id: MODEL_SWITCHES,
    groupId: PREFERENCES_GROUP,
    category: 'preference' as const,
    presentation: {
      title: '启用的模型',
      description: '这家供应商的每个模型按模型类型开或关；没有设的按发行缺省。',
      impact: '之后的模型列表与请求按新的开关；正在跑的调用不受影响。',
      clear: '清除之后每个模型回到发行缺省。',
      adoption: 'next-read' as const,
    },
    valueSchema: {
      type: 'object',
      properties: {
        llm: { type: 'object', additionalProperties: { type: 'boolean' } },
        decisions: { type: 'object', additionalProperties: { type: 'boolean' } },
        live: { type: 'object', additionalProperties: { type: 'boolean' } },
        generation: { type: 'object', additionalProperties: { type: 'boolean' } },
        embedding: { type: 'object', additionalProperties: { type: 'boolean' } },
        rerank: { type: 'object', additionalProperties: { type: 'boolean' } },
      } satisfies Record<CatalogKind, unknown>,
      additionalProperties: false,
    },
    default: { kind: 'absent' as const },
    merge: 'override' as const,
    sensitivity: 'ordinary' as const,
  },
  {
    id: MODEL_REASONING_EFFORTS,
    groupId: PREFERENCES_GROUP,
    category: 'preference' as const,
    presentation: {
      title: '模型的缺省推理强度',
      description: '会话没有另选推理强度时，每个模型用这里定的一档。',
      impact: '之后的请求按新的缺省推理强度；已经发出的不变。',
      clear: '清除之后每个模型回到供应商默认。',
      adoption: 'next-read' as const,
    },
    valueSchema: { type: 'object', additionalProperties: { enum: [...REASONING_EFFORTS] } },
    default: { kind: 'absent' as const },
    merge: 'override' as const,
    sensitivity: 'ordinary' as const,
  },
]

function preferencesAndCredentials(provider: ModelProviderBody) {
  const groups = [
    {
      id: PREFERENCES_GROUP,
      parentId: null,
      title: '模型',
      description: `模型供应商 ${provider.name} 的模型开关与缺省推理强度。`,
      order: 0,
    },
    ...(provider.credentials.length === 0
      ? []
      : [
          {
            id: CREDENTIALS_GROUP,
            parentId: null,
            title: '凭据',
            description: `模型供应商 ${provider.name} 要的凭据。`,
            order: 1,
          },
        ]),
  ]
  const items = [
    ...PREFERENCE_ITEMS,
    ...provider.credentials.map(credential => ({
      id: credential.item,
      groupId: CREDENTIALS_GROUP,
      category: 'binding' as const,
      presentation: {
        title: credential.title,
        description: credential.description,
        impact: credential.impact,
        clear: credential.clear,
        adoption: 'next-read' as const,
      },
      valueSchema: { type: 'string' },
      default: { kind: 'absent' as const },
      merge: 'override' as const,
      sensitivity: 'secret' as const,
    })),
  ]
  // The version follows the declaration alone, so a catalog that changes leaves stored values valid.
  const version = digestBytes(new TextEncoder().encode(JSON.stringify({ groups, items })))
  return { providerId: SETTINGS_PROVIDER_ID, definitionId: provider.name, version, groups, items }
}

const WINDOW = /^[1-9][0-9]{0,15}$/u

function textsOf(value: JsonValue | undefined): string[] | undefined {
  if (value?.kind !== 'array') return undefined
  const out: string[] = []
  for (const item of value.items) {
    if (item.kind !== 'string') return undefined
    out.push(item.value)
  }
  return out
}

const TAKE_VIDEO: ReadonlySet<CatalogKind> = new Set(['generation', 'embedding', 'rerank'])
const GIVE_NO_CONTENT: ReadonlySet<CatalogKind> = new Set(['embedding', 'rerank'])

function modalitiesOf(value: JsonValue | undefined): Modality[] | undefined {
  const texts = textsOf(value)
  if (texts === undefined || texts.length === 0) return undefined
  const modalities = texts.filter((text): text is Modality =>
    MODALITIES.some(each => each === text),
  )
  return modalities.length === texts.length ? modalities : undefined
}

const nothingOf = (value: JsonValue | undefined): Modality[] | undefined =>
  textsOf(value)?.length === 0 ? [] : undefined

function effortsOf(value: JsonValue | undefined): ReasoningEffort[] | undefined {
  const texts = textsOf(value)
  if (texts === undefined) return undefined
  const ordered = REASONING_EFFORTS.filter(effort => texts.includes(effort))
  return ordered.length === texts.length && ordered.every((effort, i) => texts[i] === effort)
    ? ordered
    : undefined
}

function llmCatalogOf(entry: JsonValue): LlmCatalog | undefined {
  const window = stringField(entry, 'window')
  const efforts = effortsOf(field(entry, 'efforts'))
  if (window === undefined || !WINDOW.test(window) || efforts === undefined) return undefined
  return { kind: 'llm', window, efforts }
}

function statedLimit(entry: JsonValue, name: string): { value?: string } | undefined {
  if (field(entry, name) === undefined) return {}
  const value = stringField(entry, name)
  return value !== undefined && WINDOW.test(value) ? { value } : undefined
}

function decisionsCatalogOf(entry: JsonValue): DecisionsCatalog | undefined {
  const limit = statedLimit(entry, 'maxQuestions')
  if (limit === undefined) return undefined
  return limit.value === undefined
    ? { kind: 'decisions' }
    : { kind: 'decisions', maxQuestions: limit.value }
}

function liveCatalogOf(entry: JsonValue): LiveCatalog | undefined {
  const limit = statedLimit(entry, 'maxSessionSeconds')
  if (limit === undefined) return undefined
  return limit.value === undefined
    ? { kind: 'live' }
    : { kind: 'live', maxSessionSeconds: limit.value }
}

function generationCatalogOf(entry: JsonValue): GenerationCatalog | undefined {
  const limit = statedLimit(entry, 'maxProducts')
  if (limit === undefined) return undefined
  return limit.value === undefined
    ? { kind: 'generation' }
    : { kind: 'generation', maxProducts: limit.value }
}

function embeddingCatalogOf(entry: JsonValue): EmbeddingCatalog | undefined {
  const dimensions = textsOf(field(entry, 'dimensions'))
  const maxItems = statedLimit(entry, 'maxItems')?.value
  return dimensions === undefined || dimensions.length === 0 || maxItems === undefined
    ? undefined
    : { kind: 'embedding', dimensions, maxItems }
}

function rerankCatalogOf(entry: JsonValue): RerankCatalog | undefined {
  const maxDocuments = statedLimit(entry, 'maxDocuments')?.value
  return maxDocuments === undefined ? undefined : { kind: 'rerank', maxDocuments }
}

function ownCatalogOf(entry: JsonValue): OwnCatalog | undefined {
  switch (stringField(entry, 'kind')) {
    case 'llm':
      return llmCatalogOf(entry)
    case 'decisions':
      return decisionsCatalogOf(entry)
    case 'live':
      return liveCatalogOf(entry)
    case 'generation':
      return generationCatalogOf(entry)
    case 'embedding':
      return embeddingCatalogOf(entry)
    case 'rerank':
      return rerankCatalogOf(entry)
  }
  return undefined
}

function catalogModelOf(entry: JsonValue): CatalogModel | undefined {
  const model = stringField(entry, 'model')
  const title = stringField(entry, 'title')
  const enabled = field(entry, 'enabled')
  const input = modalitiesOf(field(entry, 'input'))
  const own = ownCatalogOf(entry)
  if (!model || !title || own === undefined) return undefined
  const output = GIVE_NO_CONTENT.has(own.kind)
    ? nothingOf(field(entry, 'output'))
    : modalitiesOf(field(entry, 'output'))
  if (enabled?.kind !== 'boolean' || input === undefined || output === undefined) return undefined
  if (!TAKE_VIDEO.has(own.kind) && input.includes('video')) return undefined
  return { model, title, input, output, enabled: enabled.value, ...own }
}

function modelsOf(value: JsonValue | undefined): CatalogModel[] | undefined {
  if (value?.kind !== 'array') return undefined
  const out: CatalogModel[] = []
  for (const entry of value.items) {
    const model = catalogModelOf(entry)
    if (
      model === undefined ||
      out.some(other => other.kind === model.kind && other.model === model.model)
    )
      return undefined
    out.push(model)
  }
  return out
}

const entryOf = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.hasOwn(value, key)
    ? Reflect.get(value, key)
    : undefined

// Without a boolean switch a model keeps its release default; an unsupported effort or a key outside the catalog is ignored.
export function preferencesOf(
  body: ModelProviderBody,
  switches: unknown,
  efforts: unknown,
): ProviderPreferences {
  const enabled: Record<CatalogKind, Set<string>> = {
    llm: new Set(),
    decisions: new Set(),
    live: new Set(),
    generation: new Set(),
    embedding: new Set(),
    rerank: new Set(),
  }
  const chosen = new Map<string, ReasoningEffort>()
  for (const entry of body.models) {
    const on = entryOf(entryOf(switches, entry.kind), entry.model)
    if (typeof on === 'boolean' ? on : entry.enabled) enabled[entry.kind].add(entry.model)
    if (entry.kind !== 'llm') continue
    const effort = entryOf(efforts, entry.model)
    const supported = entry.efforts.find(level => level === effort)
    if (supported !== undefined) chosen.set(entry.model, supported)
  }
  return { enabled, efforts: chosen }
}

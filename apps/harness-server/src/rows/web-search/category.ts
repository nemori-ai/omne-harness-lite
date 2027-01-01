import { createHash } from 'node:crypto'
import {
  heldPoint,
  readSnapshot,
  refusal,
  type CategoryDisplay,
  type JsonValue,
  type SyncBodyContract,
} from '@omne-harness/assets'
import type { Shape } from '@omne-harness/shape'
import { writeJsonText } from '@omne-harness/json-text'
import type { SettingDefinitions } from '@omne-harness/settings'
import { z } from 'zod'
import {
  jinaSearchConfigurationSchema,
  deepseekSearchConfigurationSchema,
  kimiBasicSearchConfigurationSchema,
  kimiProSearchConfigurationSchema,
} from '@omne-harness/tool-host-local/web'
import { SEARCH_KEYS } from './credentials.ts'
import { officialItem, releasedHolding, releaseDocument } from '../../assets/official-holdings.ts'

export const WEB_SEARCH_CATEGORY = 'web-search'

export const webSearchCategoryDisplay: CategoryDisplay = Object.freeze({
  title: '搜索引擎',
  summary: 'Web 搜索使用的独立服务配置。',
  when: '发行里的搜索服务不是你要用的那个，或者你要用自己的账号搜时，做这一类。',
  trial: '发布并填上密钥之后让 agent 搜一次：请求记录里写着查询发给了你写的那个地址。',
  creation: '一份数据：哪个引擎、发往哪个地址、带什么原生选项、用哪一项凭据。',
  authoring: [
    'A search configuration is data, not a directory. Publish with data, whole and minimal:',
    '{"engine":"jina","protocolVersion":1,"target":"https://s.jina.ai/","options":{},"credentials":[{"item":"apiKey","header":"authorization","scheme":"bearer"}]}',
    'engine names the engine whose native options this writes: it decides what options is checked against. protocolVersion is always 1.',
    'target is the address a query is sent to; readingTarget, for a service that also reads pages the way Jina Reader does, is where it does that. Each is https, or http only on 127.0.0.1 or localhost, with no user, password, query or fragment.',
    'options is what that engine reads natively; an engine whose defaults suit you takes {}.',
    'credentials names at most one item the person fills: item is its name, header the request header it goes in, and scheme "bearer" (allowed on the authorization header alone).',
    'The key itself is never written here. Published, the person sets it on the 资产 page in the section of this configuration; the address is a setting too, so changing it asks for the key again.',
  ].join('\n'),
})
export const searchConfigurationSelectionSchema = z.strictObject({
  tenant: z.string().min(1),
  holdingRef: z.string().min(1),
  asset: z.strictObject({ category: z.literal(WEB_SEARCH_CATEGORY), name: z.string().min(1) }),
  holding: z.strictObject({ providerId: z.string().min(1), definitionId: z.string().min(1) }),
})
export const WEB_SEARCH_CONFIGURATIONS_POINT = 'web.search-configurations'
export const webSearchConfigurationsPoint = heldPoint({
  name: WEB_SEARCH_CONFIGURATIONS_POINT,
  key: 'the search configuration name',
  summary: 'Search configurations held by each tenant, independent of the engine implementation.',
})
const credential = z
  .strictObject({
    item: z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,63}$/u),
    header: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u),
    scheme: z.literal('bearer').optional(),
  })
  .refine(value => value.scheme === undefined || value.header === 'authorization', {
    message: 'bearer scheme requires the authorization header',
  })
const serviceAddress = z
  .string()
  .max(8192)
  .url()
  .refine(value => {
    try {
      const url = new URL(value)
      return (
        ['https:', 'http:'].includes(url.protocol) &&
        !url.username &&
        !url.password &&
        !url.hash &&
        !url.search
      )
    } catch {
      return false
    }
  })
export const webSearchConfigurationSchema = z.strictObject({
  engine: z.string().regex(/^[a-z][a-z0-9.-]{0,63}$/u),
  protocolVersion: z.literal(1),
  target: serviceAddress,
  readingTarget: serviceAddress.optional(),
  options: z.record(z.string(), z.json()),
  credentials: z.array(credential).max(1),
})
export type WebSearchConfiguration = z.infer<typeof webSearchConfigurationSchema>
/** A configuration with what the tenant set on it. Whether withheld pages go to its service is theirs alone to say. */
export const heldSearchConfigurationSchema = webSearchConfigurationSchema.extend({
  readWithheldPages: z.boolean().default(false),
})
export type HeldSearchConfiguration = z.infer<typeof heldSearchConfigurationSchema>
export function parseWebSearchConfiguration(value: JsonValue | undefined) {
  return webSearchConfigurationSchema.safeParse(
    value === undefined ? undefined : JSON.parse(writeJsonText(value)),
  )
}
const presentation = (title: string, description: string) => ({
  title,
  description,
  impact: '下一次搜索采用新值。',
  clear: '恢复资产声明的默认值。',
  adoption: 'next-read' as const,
})
const optionSchemas = {
  jina: jinaSearchConfigurationSchema,
  deepseek: deepseekSearchConfigurationSchema,
  'kimi-basic': kimiBasicSearchConfigurationSchema,
  'kimi-pro': kimiProSearchConfigurationSchema,
}
// The engine checks its full schema; settings supports a bounded schema subset.
function settingsSchema(
  value: z.infer<ReturnType<typeof z.json>>,
): z.infer<ReturnType<typeof z.json>> {
  if (Array.isArray(value)) return value.map(settingsSchema)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !['$schema', 'pattern', 'format'].includes(key))
      .map(([key, child]) => [key, settingsSchema(child)]),
  )
}
const projectedOptions = new Map<string, Record<string, z.infer<ReturnType<typeof z.json>>>>()
function searchOptionsSchema(engine: string) {
  const cached = projectedOptions.get(engine)
  if (cached) return structuredClone(cached)
  const schema = Object.entries(optionSchemas).find(([key]) => key === engine)?.[1]
  if (!schema) return { type: 'object' }
  const document = z.toJSONSchema(schema, {
    io: 'input',
    target: 'draft-7',
    unrepresentable: 'any',
  })
  const result = settingsSchema(z.json().parse(document))
  if (result === null || Array.isArray(result) || typeof result !== 'object')
    throw new TypeError('search option schema must be an object')
  projectedOptions.set(engine, result)
  return structuredClone(result)
}
export function webSearchSettings(
  configuration: WebSearchConfiguration,
  name: string,
  assetRef: string,
): SettingDefinitions {
  const groups = [
    {
      id: 'search',
      parentId: null,
      title: '搜索配置',
      description: '服务地址、原生选项及本租户凭据。',
      order: 0,
    },
  ]
  const items = [
    {
      id: 'target',
      groupId: 'search',
      category: 'binding' as const,
      presentation: presentation('服务地址', '搜索查询实际发往的地址；改址后必须重新确认凭据。'),
      valueSchema: { type: 'string', minLength: 1 },
      default: { kind: 'value' as const, value: configuration.target },
      merge: 'override' as const,
      sensitivity: 'ordinary' as const,
    },
    {
      id: 'options',
      groupId: 'search',
      category: 'preference' as const,
      presentation: presentation('原生搜索选项', '由所选引擎校验的原生参数。'),
      valueSchema: searchOptionsSchema(configuration.engine),
      default: { kind: 'value' as const, value: configuration.options },
      merge: 'override' as const,
      sensitivity: 'ordinary' as const,
    },
    ...(configuration.readingTarget === undefined
      ? []
      : [
          {
            id: 'readWithheldPages',
            groupId: 'search',
            category: 'preference' as const,
            presentation: {
              title: '打不开的网页，用它再读一次',
              description:
                '网站拒绝了 agent，或只给出空壳页时，把这个网址交给下面的阅读服务再读一次。网址会发给这家服务，用本页的密钥计费。换别家搜索引擎时也有效。',
              impact: '下一次读网页采用新值。',
              clear: '恢复为不交出去。',
              adoption: 'next-read' as const,
            },
            valueSchema: { type: 'boolean' },
            default: { kind: 'value' as const, value: false },
            merge: 'override' as const,
            sensitivity: 'ordinary' as const,
          },
          {
            id: 'readingTarget',
            groupId: 'search',
            category: 'binding' as const,
            presentation: presentation(
              '阅读服务地址',
              '打不开的网页交给的地址；改址后必须重新确认凭据。',
            ),
            valueSchema: { type: 'string', minLength: 1 },
            default: { kind: 'value' as const, value: configuration.readingTarget },
            merge: 'override' as const,
            sensitivity: 'ordinary' as const,
          },
        ]),
    ...configuration.credentials.map(({ item }) => ({
      id: item,
      groupId: 'search',
      category: 'binding' as const,
      presentation: {
        ...presentation('API 密钥', '仅供本租户、此持有及当前服务地址使用；改址后须重新填写。'),
        clear: '清除后搜索不能使用此凭据，须重新填写。',
      },
      valueSchema: { type: 'string' },
      default: { kind: 'absent' as const },
      merge: 'override' as const,
      sensitivity: 'secret' as const,
    })),
  ]
  const version = createHash('sha256').update(JSON.stringify({ groups, items })).digest('hex')
  return { providerId: assetRef, definitionId: name, version, groups, items }
}
const text = { kind: 'text' } as const

/** What one search configuration looks like. The key itself is a setting, not written here. */
const bodyShape: Shape = {
  kind: 'object',
  says: 'one search configuration',
  fields: {
    engine: { shape: text, says: 'whose native options `options` is checked against' },
    protocolVersion: { shape: { kind: 'literal', values: [1] } },
    target: { shape: text, says: 'the address a query is sent to' },
    readingTarget: {
      shape: text,
      optional: true,
      says: 'the address of the page reader of the same service, for pages a site withholds; the person turns it on',
    },
    options: {
      shape: { kind: 'record', value: { kind: 'json' } },
      says: 'the native options of that engine',
    },
    credentials: {
      says: 'at most one item the person fills in; the key is never written here',
      shape: {
        kind: 'array',
        max: 1,
        item: {
          kind: 'object',
          fields: {
            item: { shape: text, says: 'the name of the setting the person fills' },
            header: { shape: text, says: 'the request header it goes in' },
            scheme: { shape: { kind: 'literal', values: ['bearer'] }, optional: true },
          },
        },
      },
    },
  },
}

export function webSearchBodyContract(): SyncBodyContract {
  const typed = (value: JsonValue, name?: string) => {
    const result = parseWebSearchConfiguration(value)
    if (!result.success || !name) throw new TypeError('invalid search configuration')
    return result.data
  }
  return {
    category: WEB_SEARCH_CATEGORY,
    keys: SEARCH_KEYS,
    shape: bodyShape,
    schema: releaseDocument({
      kind: 'web-search-configuration',
      engine: 'string',
      protocolVersion: 1,
      target: 'url',
      readingTarget: 'optional url',
      options: 'object',
      credentials: [
        { item: 'string', header: 'string', scheme: 'optional bearer; authorization only' },
      ],
    }),
    judge(value) {
      const parsed = parseWebSearchConfiguration(readSnapshot(value))
      return parsed.success ? { ok: true } : refusal('invalid-search-configuration')
    },
    deriveDeclarations(body, context) {
      typed(body, context?.capabilityName)
      return { entries: [] }
    },
    references(body, context) {
      typed(body, context?.capabilityName)
      return []
    },
    settings(body, context) {
      return webSearchSettings(
        typed(body, context?.capabilityName),
        context!.capabilityName!,
        context?.assetRef ?? WEB_SEARCH_CATEGORY,
      )
    },
    summarize(body, context) {
      const config = typed(body, context?.capabilityName)
      return {
        title: context!.capabilityName!,
        description: config.target,
        facts: [{ name: '引擎', text: config.engine }],
      }
    },
  }
}
const official = [
  {
    name: 'Exa',
    configuration: {
      engine: 'exa',
      protocolVersion: 1,
      target: 'https://api.exa.ai/search',
      options: { type: 'auto' },
      credentials: [{ item: 'apiKey', header: 'x-api-key' }],
    },
  },
  {
    name: 'SearXNG',
    configuration: {
      engine: 'searxng',
      protocolVersion: 1,
      target: 'https://searxng.example/search',
      options: {},
      credentials: [],
    },
  },
  {
    name: 'Jina',
    configuration: {
      engine: 'jina',
      protocolVersion: 1,
      target: 'https://s.jina.ai/',
      readingTarget: 'https://r.jina.ai/',
      options: { provider: 'google', respondWith: 'no-content', excerptChars: 2000 },
      credentials: [{ item: 'apiKey', header: 'authorization', scheme: 'bearer' }],
    },
  },
  {
    name: 'DeepSeek',
    configuration: {
      engine: 'deepseek',
      protocolVersion: 1,
      target: 'https://api.deepseek.com/v1/tools/search',
      options: { need_content: false, excerptChars: 2000 },
      credentials: [{ item: 'apiKey', header: 'authorization', scheme: 'bearer' }],
    },
  },
  ...(['basic', 'pro'] as const).map(mode => ({
    name: mode === 'basic' ? 'Kimi-Basic' : 'Kimi-Pro',
    configuration: {
      engine: `kimi-${mode}`,
      protocolVersion: 1,
      target: `https://api.moonshot.ai/v1/tools/${mode === 'basic' ? 'search' : 'search_pro'}`,
      options: {},
      credentials: [{ item: 'apiKey', header: 'authorization', scheme: 'bearer' }],
    },
  })),
] as const
export function releaseSearchConfigurations() {
  return official.map(({ name, configuration }) => {
    const body = releaseDocument(configuration)
    const contract = webSearchBodyContract()
    const { version, holding } = releasedHolding(writeJsonText(body), { contract, name, body })
    if (holding.kind !== 'declared')
      throw new Error(`invalid official search settings for ${name}: ${JSON.stringify(holding)}`)
    return { name, body, version, holding }
  })
}
export function officialSearchItems() {
  return releaseSearchConfigurations().map(({ name, version, body }) => ({
    name,
    body,
    item: officialItem(WEB_SEARCH_CATEGORY, name, version),
  }))
}

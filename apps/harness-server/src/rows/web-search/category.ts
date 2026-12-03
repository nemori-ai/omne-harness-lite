import { createHash } from 'node:crypto'
import {
  heldPoint,
  readSnapshot,
  refusal,
  type JsonValue,
  type SyncBodyContract,
} from '@omne-harness/assets'
import { writeJsonText } from '@omne-harness/json-text'
import type { SettingDefinitions } from '@omne-harness/settings'
import { z } from 'zod'
import { officialHolding, officialItem, releaseDocument } from '../../assets/official-holdings.ts'

export const WEB_SEARCH_CATEGORY = 'web-search'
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
const credential = z.strictObject({
  item: z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,63}$/u),
  header: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u),
})
export const webSearchConfigurationSchema = z.strictObject({
  engine: z.string().regex(/^[a-z][a-z0-9.-]{0,63}$/u),
  protocolVersion: z.literal(1),
  target: z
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
    }),
  options: z.record(z.string(), z.json()),
  credentials: z.array(credential).max(1),
})
export type WebSearchConfiguration = z.infer<typeof webSearchConfigurationSchema>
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
      valueSchema: { type: 'object' },
      default: { kind: 'value' as const, value: configuration.options },
      merge: 'override' as const,
      sensitivity: 'ordinary' as const,
    },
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
export function webSearchBodyContract(): SyncBodyContract {
  const typed = (value: JsonValue, name?: string) => {
    const result = parseWebSearchConfiguration(value)
    if (!result.success || !name) throw new TypeError('invalid search configuration')
    return result.data
  }
  return {
    category: WEB_SEARCH_CATEGORY,
    schema: releaseDocument({
      kind: 'web-search-configuration',
      engine: 'string',
      protocolVersion: 1,
      target: 'url',
      options: 'object',
      credentials: [{ item: 'string', header: 'string' }],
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
] as const
export function releaseSearchConfigurations() {
  return official.map(({ name, configuration }) => {
    const body = releaseDocument(configuration)
    const version = createHash('sha256').update(writeJsonText(body)).digest('hex')
    const holding = officialHolding({ contract: webSearchBodyContract(), name, version, body })
    if (holding.kind !== 'declared')
      throw new Error(`invalid official search settings: ${JSON.stringify(holding)}`)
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

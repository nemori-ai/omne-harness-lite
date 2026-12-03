import { succeed } from '@omne-harness/operation-result'
import { z } from 'zod'
import {
  decodedHits,
  excerpt,
  protocolFailure,
  sourceUrlSchema,
  type WebSearchCodec,
} from './search-codec.ts'
const names = z
  .array(
    z
      .string()
      .min(1)
      .max(100)
      .regex(/^[^,\r\n]+$/u),
  )
  .min(1)
  .max(100)
export const searxngSearchConfigurationSchema = z.strictObject({
  engines: names.optional(),
  categories: names.optional(),
  language: z.string().min(1).max(40).optional(),
  timeRange: z.enum(['day', 'month', 'year']).optional(),
  safeSearch: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
  excerptChars: z.number().int().min(1).max(20_000).default(2000),
})
export type SearxngSearchConfiguration = z.input<typeof searxngSearchConfigurationSchema>
const responseSchema = z.looseObject({
  results: z.array(
    z.looseObject({
      url: sourceUrlSchema,
      title: z.string().nullish(),
      content: z.string().nullish(),
      publishedDate: z.string().nullish(),
    }),
  ),
  unresponsive_engines: z.array(z.unknown()).optional(),
  error: z.unknown().optional(),
})
export const searxngSearchCodec: WebSearchCodec = Object.freeze<WebSearchCodec>({
  acceptsConfiguration: configuration =>
    searxngSearchConfigurationSchema.safeParse(configuration).success,
  encode(input, configuration) {
    const parsed = searxngSearchConfigurationSchema.safeParse(configuration)
    if (!parsed.success)
      return protocolFailure(
        `unsupported SearXNG configuration: ${(parsed.error.issues[0]?.message ?? 'invalid options').slice(0, 256)}`,
      )
    const config = parsed.data
    const fields: Record<string, string> = { q: input.query, format: 'json' }
    if (config.engines) fields.engines = config.engines.join(',')
    if (config.categories) fields.categories = config.categories.join(',')
    if (config.language) fields.language = config.language
    if (config.timeRange) fields.time_range = config.timeRange
    if (config.safeSearch !== undefined) fields.safesearch = String(config.safeSearch)
    return succeed({
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    })
  },
  decode(value, input, configuration) {
    const config = searxngSearchConfigurationSchema.safeParse(configuration)
    const response = responseSchema.safeParse(value)
    if (!config.success || !response.success || response.data.error !== undefined)
      return protocolFailure('SearXNG response has an unexpected shape or error')
    if (response.data.unresponsive_engines?.length)
      return protocolFailure('SearXNG reported partial upstream failure')
    return decodedHits(
      response.data.results.map(row => ({
        url: row.url,
        title: row.title?.trim() ?? '',
        excerpt: excerpt(row.content ?? '', config.data.excerptChars),
        ...(row.publishedDate ? { publishedAt: row.publishedDate } : {}),
      })),
      input,
    )
  },
})

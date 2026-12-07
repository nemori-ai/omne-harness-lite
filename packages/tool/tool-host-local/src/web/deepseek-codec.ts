import { succeed } from '@omne-harness/operation-result'
import { z } from 'zod'
import {
  decodedHits,
  excerpt,
  protocolFailure,
  sourceUrlSchema,
  type WebSearchCodec,
} from './search-codec.ts'

const question = z.string().refine(value => value.trim().length > 0 && [...value].length <= 128)
export const deepseekSearchConfigurationSchema = z.strictObject({
  need_content: z.boolean().default(false),
  localization: z.union([z.ipv4(), z.ipv6()]).optional(),
  excerptChars: z.number().int().min(1).max(20_000).default(2000),
})
export type DeepSeekSearchConfiguration = z.input<typeof deepseekSearchConfigurationSchema>
const responseSchema = z.looseObject({
  results: z.array(
    z.looseObject({
      url: sourceUrlSchema,
      title: z.string().nullish(),
      snippet: z.string().nullish(),
      summary: z.string().nullish(),
      content: z.string().nullish(),
      date: z.iso.datetime({ offset: true }).nullish(),
    }),
  ),
  error: z.unknown().optional(),
})
export const deepseekSearchCodec: WebSearchCodec = Object.freeze<WebSearchCodec>({
  acceptsConfiguration: value => deepseekSearchConfigurationSchema.safeParse(value).success,
  encode(input, configuration) {
    const parsed = deepseekSearchConfigurationSchema.safeParse(configuration)
    if (!parsed.success || !question.safeParse(input.query).success || input.limit > 50)
      return protocolFailure(
        'DeepSeek requires a nonblank query of at most 128 Unicode characters and limit at most 50',
      )
    const { excerptChars: _, ...settings } = parsed.data
    return succeed({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...settings, query: input.query, count: input.limit }),
    })
  },
  decode(value, input, configuration) {
    const config = deepseekSearchConfigurationSchema.safeParse(configuration)
    const response = responseSchema.safeParse(value)
    if (!config.success || !response.success || response.data.error !== undefined)
      return protocolFailure('DeepSeek response has an unexpected shape or error')
    return decodedHits(
      response.data.results.map(row => ({
        url: row.url,
        title: row.title?.trim() ?? '',
        excerpt: excerpt(
          (config.data.need_content && row.content) || row.summary || row.snippet || '',
          config.data.excerptChars,
        ),
        ...(row.date ? { publishedAt: row.date } : {}),
      })),
      input,
    )
  },
})

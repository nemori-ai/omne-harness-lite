import { succeed } from '@omne-harness/operation-result'
import { z } from 'zod'
import {
  decodedHits,
  excerpt,
  protocolFailure,
  sourceUrlSchema,
  type WebSearchCodec,
} from './search-codec.ts'

export const jinaSearchConfigurationSchema = z
  .strictObject({
    provider: z.enum(['bing', 'google', 'reader']).default('google'),
    respondWith: z.enum(['no-content', 'content', 'markdown', 'text']).default('no-content'),
    site: z.array(z.string().min(1).max(253)).max(20).optional(),
    maxTokens: z.number().int().min(500).max(100_000).optional(),
    timeout: z.number().int().min(1).max(180).optional(),
    noCache: z.boolean().optional(),
    excerptChars: z.number().int().min(1).max(20_000).default(2000),
  })
  .refine(
    value =>
      value.respondWith !== 'no-content' ||
      (value.maxTokens === undefined && value.timeout === undefined && value.noCache === undefined),
    'page extraction settings require content mode',
  )
export type JinaSearchConfiguration = z.input<typeof jinaSearchConfigurationSchema>
const responseSchema = z.looseObject({
  code: z.literal(200),
  data: z.array(
    z.looseObject({
      url: sourceUrlSchema,
      title: z.string().nullish(),
      description: z.string().nullish(),
      content: z.string().nullish(),
      publishedTime: z.string().nullish(),
    }),
  ),
  error: z.unknown().optional(),
})
/** Where Google sends a reader on to a source, given in place of the source itself. */
const GOOGLE_REDIRECT = /^https?:\/\/(?:www\.)?google\.[a-z.]+\/(?:goto|url)\?/iu
const noResultsSchema = z.looseObject({
  code: z.literal(422),
  status: z.literal(42206),
  message: z.string().startsWith('No search results available'),
})
export const jinaSearchCodec: WebSearchCodec = Object.freeze<WebSearchCodec>({
  acceptsConfiguration: value => jinaSearchConfigurationSchema.safeParse(value).success,
  encode(input, configuration) {
    const parsed = jinaSearchConfigurationSchema.safeParse(configuration)
    if (!parsed.success || !input.query.trim() || input.limit > 20)
      return protocolFailure(
        'Jina requires supported options, a nonblank query and limit at most 20',
      )
    const { excerptChars: _, ...settings } = parsed.data
    return succeed({
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ...settings, q: input.query, num: input.limit }),
    })
  },
  decode(value, input, configuration) {
    const config = jinaSearchConfigurationSchema.safeParse(configuration)
    const response = responseSchema.safeParse(value)
    if (!config.success || !response.success || response.data.error !== undefined)
      return protocolFailure('Jina response has an unexpected shape or error')
    if (response.data.data.some(({ url }) => GOOGLE_REDIRECT.test(url)))
      return protocolFailure('Jina gave redirects of Google in place of the sources')
    return decodedHits(
      response.data.data.map(row => ({
        url: row.url,
        title: row.title?.trim() ?? '',
        excerpt: excerpt(
          (config.data.respondWith !== 'no-content' && row.content) || row.description || '',
          config.data.excerptChars,
        ),
        ...(row.publishedTime ? { publishedAt: row.publishedTime } : {}),
      })),
      input,
    )
  },
  decodeStatus: (status, value) =>
    status === 422 && noResultsSchema.safeParse(value).success ? succeed([]) : undefined,
})

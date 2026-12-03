import { succeed } from '@omne-harness/operation-result'
import { z } from 'zod'
import {
  decodedHits,
  excerpt,
  protocolFailure,
  sourceUrlSchema,
  type WebSearchCodec,
} from './search-codec.ts'

const domains = z.array(z.string().min(1).max(253)).max(100)
export const exaSearchConfigurationSchema = z
  .strictObject({
    type: z.enum(['lite', 'auto', 'deep-lite', 'deep']).default('auto'),
    highlightChars: z.number().int().min(1).max(20_000).default(2000),
    includeDomains: domains.optional(),
    excludeDomains: domains.optional(),
    category: z.string().min(1).max(100).optional(),
    startPublishedDate: z.iso.datetime({ offset: true }).optional(),
    endPublishedDate: z.iso.datetime({ offset: true }).optional(),
    additionalQueries: z.array(z.string().min(1).max(16_384)).min(1).max(10).optional(),
  })
  .superRefine((value, context) => {
    if (value.additionalQueries && !['deep', 'deep-lite'].includes(value.type))
      context.addIssue({ code: 'custom', message: 'additionalQueries requires deep search' })
    if (
      ['people', 'company'].includes(value.category ?? '') &&
      (value.startPublishedDate || value.endPublishedDate)
    )
      context.addIssue({ code: 'custom', message: 'category does not support dates' })
    if (value.category === 'people' && value.excludeDomains)
      context.addIssue({ code: 'custom', message: 'people does not support excludeDomains' })
    if (
      value.startPublishedDate &&
      value.endPublishedDate &&
      Date.parse(value.startPublishedDate) > Date.parse(value.endPublishedDate)
    )
      context.addIssue({ code: 'custom', message: 'date range reversed' })
  })
export type ExaSearchConfiguration = z.input<typeof exaSearchConfigurationSchema>
const responseSchema = z.looseObject({
  results: z.array(
    z.looseObject({
      url: sourceUrlSchema,
      title: z.string().nullish(),
      publishedDate: z.string().nullish(),
      highlights: z.array(z.string()).nullish(),
    }),
  ),
  error: z.unknown().optional(),
})
export const exaSearchCodec: WebSearchCodec = Object.freeze<WebSearchCodec>({
  acceptsConfiguration: configuration =>
    exaSearchConfigurationSchema.safeParse(configuration).success,
  encode(input, configuration) {
    const parsed = exaSearchConfigurationSchema.safeParse(configuration)
    if (!parsed.success)
      return protocolFailure(
        `unsupported Exa configuration: ${(parsed.error.issues[0]?.message ?? 'invalid options').slice(0, 256)}`,
      )
    const { highlightChars, ...settings } = parsed.data
    return succeed({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...settings,
        query: input.query,
        numResults: input.limit,
        contents: { highlights: { maxCharacters: highlightChars } },
      }),
    })
  },
  decode(value, input, configuration) {
    const config = exaSearchConfigurationSchema.safeParse(configuration)
    const response = responseSchema.safeParse(value)
    if (!config.success || !response.success || response.data.error !== undefined)
      return protocolFailure('Exa response has an unexpected shape or error')
    return decodedHits(
      response.data.results.map(row => ({
        url: row.url,
        title: row.title?.trim() ?? '',
        excerpt: excerpt((row.highlights ?? []).join(' '), config.data.highlightChars),
        ...(row.publishedDate ? { publishedAt: row.publishedDate } : {}),
      })),
      input,
    )
  },
})

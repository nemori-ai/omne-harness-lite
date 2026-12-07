import { succeed } from '@omne-harness/operation-result'
import { z } from 'zod'
import {
  decodedHits,
  excerpt,
  protocolFailure,
  sourceUrlSchema,
  type WebSearchCodec,
} from './search-codec.ts'

function normalizedDate(value: string): string {
  return value.length === 4 ? `${value}-01-01` : value.length === 7 ? `${value}-01` : value
}
const date = z.string().refine(value => {
  if (!/^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/u.test(value)) return false
  const normalized = normalizedDate(value)
  const time = Date.parse(normalized)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === normalized
}, 'expected a real YYYY, YYYY-MM or YYYY-MM-DD date')
const shared = {
  timeout_seconds: z.number().int().min(1).max(60).optional(),
  excerptChars: z.number().int().min(1).max(20_000).default(2000),
  // Exact native labels; no undocumented ordering of authority tiers is assumed.
  allowedAuthorities: z.array(z.string().min(1).max(128)).min(1).max(20).optional(),
}
export const kimiBasicSearchConfigurationSchema = z.strictObject({
  ...shared,
  include_content: z.boolean().default(false),
})
export const kimiProSearchConfigurationSchema = z.strictObject({
  ...shared,
  sites: z
    .array(
      z
        .string()
        .min(1)
        .max(253)
        .regex(/^[^\s()]+$/u),
    )
    .max(5)
    .optional(),
  time_window: z
    .strictObject({ start: date.optional(), end: date.optional() })
    .refine(
      value =>
        !value.start || !value.end || normalizedDate(value.start) <= normalizedDate(value.end),
    )
    .optional(),
})
export type KimiBasicSearchConfiguration = z.input<typeof kimiBasicSearchConfigurationSchema>
export type KimiProSearchConfiguration = z.input<typeof kimiProSearchConfigurationSchema>
const row = {
  url: sourceUrlSchema,
  title: z.string().nullish(),
  date: z.string().nullish(),
  snippet: z.string().nullish(),
  authority: z.string().optional(),
}
const responseSchema = z.looseObject({
  search_results: z.array(
    z.looseObject({
      ...row,
      text: z.string().nullish(),
      chunks: z.array(z.looseObject({ text: z.string(), score: z.number().finite() })).optional(),
    }),
  ),
  error: z.unknown().optional(),
})
function modeCodec(mode: 'basic' | 'pro'): WebSearchCodec {
  const schema =
    mode === 'basic' ? kimiBasicSearchConfigurationSchema : kimiProSearchConfigurationSchema
  return Object.freeze<WebSearchCodec>({
    acceptsConfiguration: value => schema.safeParse(value).success,
    encode(input, configuration) {
      const parsed = schema.safeParse(configuration)
      if (
        !parsed.success ||
        !input.query.trim() ||
        !Number.isInteger(input.limit) ||
        input.limit < 1 ||
        input.limit > 20
      )
        return protocolFailure(
          'Kimi requires supported options, a nonblank query and limit from 1 to 20',
        )
      const { excerptChars: _, allowedAuthorities: __, ...settings } = parsed.data
      return succeed({
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...settings, text_query: input.query, limit: input.limit }),
      })
    },
    decode(value, input, configuration) {
      const config = schema.safeParse(configuration)
      const response = responseSchema.safeParse(value)
      if (
        !config.success ||
        !response.success ||
        response.data.error !== undefined ||
        (mode === 'pro' && response.data.search_results.some(hit => hit.chunks === undefined))
      )
        return protocolFailure('Kimi response has an unexpected shape or error')
      const settings = config.data
      return decodedHits(
        response.data.search_results
          .filter(
            hit =>
              !settings.allowedAuthorities ||
              (hit.authority !== undefined && settings.allowedAuthorities.includes(hit.authority)),
          )
          .map(hit => ({
            url: hit.url,
            title: hit.title?.trim() ?? '',
            excerpt: excerpt(
              mode === 'pro'
                ? [...(hit.chunks ?? [])]
                    .sort((a, b) => b.score - a.score)
                    .map(chunk => chunk.text)
                    .join(' ') ||
                    hit.snippet ||
                    ''
                : ('include_content' in settings && settings.include_content && hit.text) ||
                    hit.snippet ||
                    '',
              settings.excerptChars,
            ),
            ...(hit.date ? { publishedAt: hit.date } : {}),
          })),
        input,
      )
    },
  })
}
export const kimiBasicSearchCodec = modeCodec('basic')
export const kimiProSearchCodec = modeCodec('pro')

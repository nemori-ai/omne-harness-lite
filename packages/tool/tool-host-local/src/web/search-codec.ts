import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { SearchHit, WebFailure } from '@omne-harness/tool-definitions'
import { z } from 'zod'

export type WebSearchInput = Readonly<{ query: string; limit: number }>
export type WebSearchRequest = Readonly<{
  method: 'GET' | 'POST'
  headers: Readonly<Record<string, string>>
  query?: Readonly<Record<string, string>>
  body?: string
}>
export interface WebSearchCodec {
  acceptsConfiguration(configuration: unknown): boolean | Promise<boolean>
  encode(
    input: WebSearchInput,
    configuration: unknown,
  ): Outcome<WebSearchRequest, WebFailure> | Promise<Outcome<WebSearchRequest, WebFailure>>
  decode(
    value: unknown,
    input: WebSearchInput,
    configuration: unknown,
  ): Outcome<readonly SearchHit[], WebFailure> | Promise<Outcome<readonly SearchHit[], WebFailure>>
  /** Answers a non-2xx JSON reply the provider documents as a definite answer; undefined leaves it to its status. */
  decodeStatus?(
    status: number,
    value: unknown,
    input: WebSearchInput,
    configuration: unknown,
  ):
    | Outcome<readonly SearchHit[], WebFailure>
    | undefined
    | Promise<Outcome<readonly SearchHit[], WebFailure> | undefined>
}
export const searchInputSchema = z.strictObject({
  query: z.string().min(1).max(16_384),
  limit: z.number().int().min(1).max(100),
})
export function protocolFailure(diagnostic: string): Outcome<never, WebFailure> {
  return fail({ kind: 'unavailable', diagnostic })
}
export function excerpt(value: string, maximum: number): string {
  const text = value.replace(/\s+/gu, ' ').trim()
  const points = [...text]
  return points.length <= maximum ? text : `${points.slice(0, maximum).join('')}…`
}
export const sourceUrlSchema = z
  .string()
  .max(8192)
  .transform((value, context) => {
    try {
      const url = new URL(value)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        throw new Error('source')
      return url.href
    } catch {
      context.addIssue({ code: 'custom', message: 'invalid source URL' })
      return z.NEVER
    }
  })
export function decodedHits(
  hits: readonly SearchHit[],
  input: WebSearchInput,
): Outcome<readonly SearchHit[], WebFailure> {
  return succeed(hits.slice(0, input.limit))
}

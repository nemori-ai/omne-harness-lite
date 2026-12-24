import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed } from '@omne-harness/operation-result'
import type { Adoption, ToolRenderedResult } from '@omne-harness/tool-contract'
import type { OutputCodec } from '@omne-harness/tool-contract/provider'

const NO_DATA = Object.freeze({ kind: 'none' as const })
const unreadable = fail({ reason: 'invalid-result-with-data' })
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Keeps the value for a program beside what is shown, so that the limit on what is shown does not cut it. */
export function resultWithData<B extends ContentBlock>(
  message: OutputCodec<ToolRenderedResult<B>>,
  adoption: Adoption,
): OutputCodec<ToolRenderedResult<B>> {
  return {
    adoption,
    encode(value) {
      if (!isRecord(value) || !isRecord(value['data'])) return unreadable
      const encoded = message.encode({ ...value, data: NO_DATA })
      if ('failure' in encoded) return encoded
      const saved = { message: new TextDecoder().decode(encoded.ok), data: value['data'] }
      return succeed(new TextEncoder().encode(JSON.stringify(saved)))
    },
    decode(bytes) {
      let saved: unknown
      try {
        saved = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      } catch {
        return unreadable
      }
      if (!isRecord(saved) || typeof saved['message'] !== 'string' || !isRecord(saved['data']))
        return unreadable
      const decoded = message.decode(new TextEncoder().encode(saved['message']))
      if ('failure' in decoded) return decoded
      const data = saved['data'] as ToolRenderedResult<B>['data']
      return succeed({ ...decoded.ok, data })
    },
  }
}

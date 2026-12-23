import { judgeContentBlock } from '@omne-harness/content-block'
import { writeJsonText } from '@omne-harness/json-text'
import type { ModelBlock, ModelFault } from '@omne-harness/model-contract'
import type { CallAccountReport, SentFact } from '@omne-harness/model-contract/provider'
import { plainDecimal } from '../chat-completions/decimal.ts'
import type { RouteAccounting } from '../config.ts'
import { unreportedCost } from '../cost-lookup.ts'
import type { PiResponseDecoder } from '../family.ts'

const INDEX = '0'
type Answer = Readonly<Record<string, unknown>>
const isRecord = (value: unknown): value is Answer =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const protocol = (diagnostic: string): ModelFault => ({
  cause: 'upstream-protocol',
  diagnostic,
  upstreamStatus: null,
})

/** A measure the answer gives as a number; one it leaves out is not reported, for a model is billed by the second or by the token. */
function measured(usage: Answer, field: string, name: string, unit: string) {
  const given = usage[field]
  const lexeme = typeof given === 'number' && given >= 0 ? plainDecimal(String(given)) : null
  return lexeme === null ? [] : [{ name, state: 'known', lexeme, unit } as const]
}

function reportOf(usage: Answer, accounting: RouteAccounting): CallAccountReport {
  const cost = usage['cost'] === undefined ? null : plainDecimal(String(usage['cost']))
  return {
    usage: [
      ...measured(usage, 'seconds', 'sound', 'second'),
      ...measured(usage, 'input_tokens', 'input', 'token'),
      ...measured(usage, 'output_tokens', 'output', 'token'),
    ],
    cost:
      cost === null
        ? unreportedCost(accounting)
        : [{ state: 'known', lexeme: cost, unit: accounting.costUnit, source: 'billable' }],
    trimmed: { state: 'unknown', unit: 'token' },
    place: accounting.place,
    duration: { state: 'unknown' },
    revision: '1',
  }
}

function wordsBlock(text: string): ModelBlock {
  const judged = judgeContentBlock({
    kind: 'text',
    id: 'transcript',
    visibility: { toHuman: true, toModel: true },
    text,
  })
  if ('rejected' in judged) throw new TypeError('the words of a sound are one text block')
  return judged.ok
}

/** Reads the one body of a transcription: the words are the product, and a sound without speech has none in it. */
export function transcriptDecoderOf(accounting: RouteAccounting): PiResponseDecoder<SentFact> {
  let heard = false
  return {
    accept(frame) {
      if (frame.kind !== 'data' || heard) return { failure: protocol('transcript-second-body') }
      const answer: unknown = JSON.parse(writeJsonText(frame.value))
      if (!isRecord(answer) || typeof answer['text'] !== 'string')
        return { failure: protocol('transcript-without-text') }
      heard = true
      const { text } = answer
      const usage = isRecord(answer['usage']) ? answer['usage'] : {}
      return {
        ok: [
          { kind: 'block-open', index: INDEX, mode: 'append', content: 'text' },
          ...(text === '' ? [] : [{ kind: 'block-delta', index: INDEX, delta: text } as const]),
          { kind: 'block-seal', index: INDEX, block: wordsBlock(text) },
          { kind: 'account', event: 'usage', value: reportOf(usage, accounting) },
        ],
      }
    },
    end() {
      if (!heard) return { failure: protocol('transcript-no-answer') }
      return { ok: [{ kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }] }
    },
  }
}

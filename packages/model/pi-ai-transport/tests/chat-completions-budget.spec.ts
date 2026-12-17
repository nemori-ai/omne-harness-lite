import type { ModelBlock } from '@omne-harness/model-contract'
import type { SentFact } from '@omne-harness/model-contract/provider'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { bindChatCompletions } from '../src/chat-completions/index.ts'
import type { PiChatBinding } from '../src/index.ts'
import { replayStream } from '../src/testing/fixtures.ts'
import {
  LIMITS,
  engineProbe,
  fixedRequest,
  supplierOf,
  testHooks,
  testMeter,
  testRecord,
} from './support/chat-record.ts'

function bind(): PiChatBinding {
  const record = testRecord()
  const probe = engineProbe()
  return bindChatCompletions({
    record,
    supplier: supplierOf(record),
    hooks: testHooks(probe, true),
    meter: testMeter(record, probe),
    limits: LIMITS,
    release: async () => undefined,
  })
}

function chunk(delta: Record<string, unknown>, finish: string | null = null) {
  return {
    id: 'gen-1',
    object: 'chat.completion.chunk',
    model: 'lab/model-a',
    provider: 'Lab',
    choices: [{ index: 0, delta, finish_reason: finish }],
  }
}

/** Decodes a reply whose request allows `bytes` of buffer: the output limit is bytes / 8 tokens. */
async function decoded(bytes: number, deltas: readonly Record<string, unknown>[]) {
  const request = fixedRequest(testRecord(), {
    parameters: [{ kind: 'max-output-tokens', value: String(bytes / 8) }],
  })
  const events = [...deltas.map(delta => chunk(delta)), chunk({}, 'stop')]
  const text = events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')
  const facts = await replayStream(bind(), new TextEncoder().encode(text), request)
  const sealed = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
  return { sealed, ended: facts.at(-1) as SentFact }
}

function textOf(blocks: readonly ModelBlock[], kind: 'text' | 'thinking'): string {
  const block = blocks.find(item => item.kind === kind)
  return block !== undefined && 'text' in block ? block.text : ''
}

const bytesOf = (text: string): number => Buffer.byteLength(text, 'utf8')

/** Cuts a text between code points at the given places. */
function pieces(text: string, cuts: readonly number[]): readonly string[] {
  const points = [...text]
  const at = [...new Set(cuts.map(cut => cut % (points.length + 1)))].toSorted((a, b) => a - b)
  return [0, ...at, points.length]
    .slice(1)
    .map((end, index, ends) => points.slice(index === 0 ? 0 : ends[index - 1], end).join(''))
    .filter(piece => piece.length > 0)
}

const TEXT = fc.string({ unit: 'grapheme', minLength: 1, maxLength: 60 })
const CUTS = fc.array(fc.nat(80), { maxLength: 12 })
const BUDGET = fc.integer({ min: 1, max: 40 }).map(tokens => tokens * 8)

describe('the reply buffer budget counts a reply the same however it is cut', () => {
  it('keeps the longest start of the text that fits, whatever the pieces', async () => {
    await fc.assert(
      fc.asyncProperty(TEXT, CUTS, CUTS, BUDGET, async (text, first, second, budget) => {
        const one = await decoded(
          budget,
          pieces(text, first).map(content => ({ content })),
        )
        const other = await decoded(
          budget,
          pieces(text, second).map(content => ({ content })),
        )
        expect(other).toEqual(one)
        const kept = textOf(one.sealed, 'text')
        expect(text.startsWith(kept)).toBe(true)
        expect(bytesOf(kept)).toBeLessThanOrEqual(budget)
        if (kept === text) {
          expect(one.ended).toMatchObject({ termination: { reason: 'stop' } })
          return
        }
        const next = String.fromCodePoint(text.codePointAt(kept.length) ?? 0)
        expect(bytesOf(kept) + bytesOf(next)).toBeGreaterThan(budget)
        expect(one.ended).toMatchObject({ termination: { truncation: 'buffer-budget' } })
      }),
    )
  })

  it("counts reasoning once, a detail's fixed members once, however many pieces and whether it also came plain", async () => {
    const head = { type: 'reasoning.text', format: 'lab-v1', index: 0 }
    const fixed = bytesOf(head.type) + bytesOf(head.format)
    await fc.assert(
      fc.asyncProperty(TEXT, CUTS, BUDGET, fc.boolean(), async (text, cuts, budget, plain) => {
        const details = pieces(text, cuts).map(piece => ({
          ...(plain ? { reasoning: piece } : {}),
          reasoning_details: [{ ...head, text: piece }],
        }))
        const { ended } = await decoded(budget, [...details, { content: 'x' }])
        const fits = fixed + bytesOf(text) + 1 <= budget
        expect(ended).toMatchObject(
          fits
            ? { termination: { reason: 'stop' } }
            : { termination: { truncation: 'buffer-budget' } },
        )
      }),
    )
  })
})

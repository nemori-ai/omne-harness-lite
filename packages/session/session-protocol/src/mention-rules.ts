import { ruleCodec } from '@omne-harness/public-contract'
import { anyText, boolean, literal, nullable, object, text } from './rules.ts'

const span = object({ from: { rule: { kind: 'count' } }, to: { rule: { kind: 'count' } } })
/** One thing pointed at beside the words. `identity` is its source's to read; `at` counts UTF-16 units of the words. */
const mention = object({
  source: { rule: text },
  identity: { rule: text },
  version: { rule: nullable(text) },
  shown: { rule: text },
  by: { rule: literal('person', 'interface') },
  at: { rule: nullable(span) },
  drafted: { rule: boolean },
  lines: { rule: span, optional: true },
  place: { rule: text, optional: true },
  quote: { rule: object({ text: { rule: anyText }, drafted: { rule: boolean } }), optional: true },
})
export const mentions = {
  rule: { kind: 'array', item: mention, max: 64 },
  optional: true,
  since: 28,
} as const
const mentionRefused = object({
  code: { rule: literal('mention-refused') },
  mention: { rule: { kind: 'count' } },
  why: { rule: literal('gone', 'no-source', 'unavailable') },
  movedTo: { rule: text, optional: true },
})
export const inputRefusal = ruleCodec(
  object({
    field: { rule: text, optional: true, since: 3 },
    reason: { rule: text, optional: true, since: 3 },
    refused: { rule: mentionRefused, optional: true, since: 28 },
  }),
)

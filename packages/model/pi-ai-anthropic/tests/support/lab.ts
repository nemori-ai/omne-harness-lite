import type { ReasoningEffortMapping } from '@omne-harness/model-contract'
import { anthropicTokenizerResources, type AnthropicRecord } from '@omne-harness/pi-ai-anthropic'
import type { RecordProvenance } from '@omne-harness/pi-ai-transport'

/** The owner of the records these tests keep for the mechanisms; no product record is one of them. */
export const LAB_OWNER = 'pi-ai-anthropic-lab'

const FORMAT = 'anthropic-messages-v1'

const NOT_MEASURED = {
  measuredAt: '2026-12-04',
  evidence: 'packages/model/pi-ai-anthropic/tests/support/lab.ts',
  note: 'A record of the tests, not measured.',
} as const

const PROVENANCE: RecordProvenance = {
  engine: NOT_MEASURED,
  efforts: NOT_MEASURED,
  'reasoning-off': NOT_MEASURED,
  'forced-tool-choice': NOT_MEASURED,
  'ends-with-assistant': NOT_MEASURED,
  'replay-shape': NOT_MEASURED,
  'replay-binding': NOT_MEASURED,
  cache: NOT_MEASURED,
  'system-placement': NOT_MEASURED,
  'usage-fields': NOT_MEASURED,
  'output-schema': NOT_MEASURED,
}

const COMMON = {
  revision: '1',
  status: 'current',
  engine: 'messages',
  serving: { order: ['anthropic'], reports: ['Anthropic', 'anthropic'] },
  wire: {
    cache: { kind: 'last-message', ttl: '1h' },
    image: { mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] },
    thinking: { display: 'summarized' },
    toolNames: { rule: 'underscore/1', maxLength: 64 },
  },
  parameters: {
    temperature: { support: 'unsupported' },
    'top-p': { support: 'unsupported' },
    'max-output-tokens': {
      support: 'supported',
      default: { kind: 'absent' },
      accept: { max: '128000' },
      wire: { field: 'max_tokens' },
    },
    stop: {
      support: 'supported',
      default: { kind: 'absent' },
      accept: { maxItems: 16, maxLength: 1024 },
      wire: { field: 'stop' },
    },
    'reasoning-effort': {
      support: 'supported',
      default: { kind: 'absent' },
      accept: {},
      wire: {
        none: 'unsupported',
        low: { field: 'reasoning.effort', value: 'low' },
        medium: { field: 'reasoning.effort', value: 'medium' },
        high: { field: 'reasoning.effort', value: 'high' },
        max: { field: 'reasoning.effort', value: 'max' },
      },
    },
    seed: { support: 'unsupported' },
    'frequency-penalty': { support: 'unsupported' },
    'presence-penalty': { support: 'unsupported' },
    'output-schema': {
      support: 'supported',
      default: { kind: 'absent' },
      accept: {},
      wire: { field: 'response_format' },
    },
  },
  extensions: [],
  profile: {
    input: ['text', 'image'],
    output: ['text'],
    context: {
      window: { provided: '1000000', upstream: { kind: 'finite', amount: '1000000' } },
      input: { provided: '872000', upstream: { kind: 'unknown' } },
      output: { provided: '128000', upstream: { kind: 'finite', amount: '128000' } },
    },
    limits: [{ metric: 'image-bytes', provided: '4194304', upstream: { kind: 'unknown' } }],
    evidence: 'A record of the tests, not measured.',
  },
  meter: {
    representation: 'anthropic-visible-json/1',
    text: 'claude-legacy-bpe-estimate/1',
    image: 'claude-patch-28/1',
    tokenizer: anthropicTokenizerResources().definition,
  },
  provenance: PROVENANCE,
} as const

/** A record that keeps its reasoning whatever came before it, and takes a forced tool choice. */
export const LAB_MESSAGES = {
  ...COMMON,
  name: 'lab/anthropic-messages',
  route: { provider: 'openrouter', model: 'lab/anthropic-messages' },
  accepts: { forcedToolChoice: true, endsWithAssistant: false },
  replay: { declaration: {}, formats: { produces: FORMAT, accepts: [FORMAT] }, binding: 'none' },
} as const satisfies AnthropicRecord

/** A record that binds its reasoning to the prefix it was produced on, and takes no forced tool choice. */
export const LAB_PREFIX = {
  ...COMMON,
  name: 'lab/anthropic-prefix',
  route: { provider: 'openrouter', model: 'lab/anthropic-prefix' },
  accepts: { forcedToolChoice: false, endsWithAssistant: false },
  replay: { declaration: {}, formats: { produces: FORMAT, accepts: [FORMAT] }, binding: 'prefix' },
} as const satisfies AnthropicRecord

export const LAB_RECORDS: readonly AnthropicRecord[] = [LAB_MESSAGES, LAB_PREFIX]

const EFFORTS: ReasoningEffortMapping = {
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
}

export function labEfforts(): ReasoningEffortMapping {
  return EFFORTS
}

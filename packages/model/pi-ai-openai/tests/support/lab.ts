import type { ReasoningEffortMapping } from '@omne-harness/model-contract'
import {
  OPENAI_REASONING_FORMAT,
  type OpenAiChatRecord,
  type OpenAiRecord,
  type OpenAiResponsesRecord,
} from '@omne-harness/pi-ai-openai'
import type { RecordProvenance } from '@omne-harness/pi-ai-transport'
import { O200K_PROXY_TOKENIZER } from '@omne-harness/pi-ai-transport/family-kit'

/** The owner of the records these tests keep for the mechanisms; no product record is one of them. */
export const LAB_OWNER = 'pi-ai-openai-lab'

// The route is the upstream that answered the real stream in fixtures/captured, so the body a
// request forms on this record is the body that was sent; the record itself belongs to the tests.
export const LAB_CHAT = {
  name: 'lab/openai-chat',
  revision: '1',
  route: { provider: 'openrouter', model: 'openai/gpt-5.6-sol' },
  status: 'current',
  serving: { order: ['openai'], reports: ['OpenAI', 'openai'] },
  wire: {
    roles: { instruction: 'system', reminder: 'developer' },
    content: 'compact',
    cache: { kind: 'none' },
    image: { mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], detail: 'auto' },
    fixed: [{ field: 'store', value: false }],
    usageTail: { maxFrames: 2 },
    toolNames: { rule: 'underscore/1', maxLength: 64 },
  },
  extensions: [],
  replay: {
    declaration: {},
    formats: { produces: 'openai-responses-v1', accepts: ['openai-responses-v1'] },
  },
  profile: {
    input: ['text', 'image'],
    output: ['text'],
    context: {
      window: { provided: '1050000', upstream: { kind: 'finite', amount: '1050000' } },
      input: { provided: '922000', upstream: { kind: 'finite', amount: '922000' } },
      output: { provided: '128000', upstream: { kind: 'finite', amount: '128000' } },
    },
    limits: [{ metric: 'image-bytes', provided: '4194304', upstream: { kind: 'unknown' } }],
    evidence: 'A record of the tests, not measured.',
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
    stop: { support: 'unsupported' },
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
  rules: {
    reasoning: 'openai-encrypted/1',
    usage: 'unknown-scope/1',
    toolSchema: 'object-root/1',
    check: 'none/1',
  },
  meter: {
    representation: 'openai-visible-json/1',
    text: 'o200k-proxy/1',
    image: 'gpt56-patch/1',
    tokenizer: O200K_PROXY_TOKENIZER,
  },
} as const satisfies OpenAiChatRecord

const NOT_MEASURED = {
  measuredAt: '2026-12-04',
  evidence: 'packages/model/pi-ai-openai/tests/support/lab.ts',
  note: 'A record of the tests, not measured.',
} as const

const LAB_PROVENANCE: RecordProvenance = {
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

/** A record of these tests on the Responses interface; no stream was recorded on it. */
export const LAB_RESPONSES = {
  name: 'lab/openai-responses',
  revision: '1',
  route: { provider: 'openrouter', model: 'lab/openai-responses' },
  status: 'current',
  engine: 'responses',
  serving: { order: ['openai'], reports: ['OpenAI'] },
  wire: {
    system: 'developer',
    cache: { kind: 'automatic', lifetime: null },
    image: { mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] },
    reasoning: { summary: 'auto' },
    toolNames: { rule: 'underscore/1', maxLength: 64 },
  },
  parameters: LAB_CHAT.parameters,
  extensions: [],
  accepts: { forcedToolChoice: true, endsWithAssistant: true },
  replay: {
    declaration: {},
    formats: { produces: OPENAI_REASONING_FORMAT, accepts: [OPENAI_REASONING_FORMAT] },
    binding: 'none',
  },
  profile: LAB_CHAT.profile,
  meter: { ...LAB_CHAT.meter, image: 'astra-patch/1' },
  provenance: LAB_PROVENANCE,
} as const satisfies OpenAiResponsesRecord

/** A Responses record that takes a recording by its URL. */
export const LAB_HEARING = {
  ...LAB_RESPONSES,
  name: 'lab/openai-hearing',
  route: { provider: 'openrouter', model: 'lab/openai-hearing' },
  wire: { ...LAB_RESPONSES.wire, voice: { mediaTypes: ['audio/wav', 'audio/mpeg'] } },
  profile: {
    ...LAB_CHAT.profile,
    input: ['text', 'image', 'voice'],
    limits: [
      ...LAB_CHAT.profile.limits,
      { metric: 'voice-bytes', provided: '37748736', upstream: { kind: 'unknown' } },
      { metric: 'voice-duration-ms', provided: '1200000', upstream: { kind: 'unknown' } },
    ],
  },
} as const satisfies OpenAiResponsesRecord

export const LAB_RECORDS: readonly OpenAiRecord[] = [LAB_CHAT, LAB_RESPONSES, LAB_HEARING]

const THREE: ReasoningEffortMapping = { low: 'low', medium: 'medium', high: 'high' }
const FOUR: ReasoningEffortMapping = { ...THREE, xhigh: 'xhigh' }

/** The efforts of a lab record: three on the chat record, four on the Responses records. */
export function labEfforts(record: OpenAiRecord): ReasoningEffortMapping {
  return 'engine' in record ? FOUR : THREE
}

/** The replay scope of a message the lab chat record produced. */
export const LAB_SCOPE = `${LAB_CHAT.route.provider}/${LAB_CHAT.route.model}`

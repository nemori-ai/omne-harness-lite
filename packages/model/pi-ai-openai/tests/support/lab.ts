import type { ReasoningEffortMapping } from '@omne-harness/model-contract'
import type { OpenAiChatRecord } from '@omne-harness/pi-ai-openai'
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

export const LAB_RECORDS: readonly OpenAiChatRecord[] = [LAB_CHAT]

const LAB_EFFORTS: ReasoningEffortMapping = { low: 'low', medium: 'medium', high: 'high' }

export function labEfforts(): ReasoningEffortMapping {
  return LAB_EFFORTS
}

/** The replay scope of a message the lab chat record produced. */
export const LAB_SCOPE = `${LAB_CHAT.route.provider}/${LAB_CHAT.route.model}`

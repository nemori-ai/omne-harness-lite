import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  Adoption,
  LlmModelRequest,
  ModelProfileDefinition,
  ReasoningEffortMapping,
} from '@omne-harness/model-contract'
import { judgeModelRequest, judgeReplayDeclaration } from '@omne-harness/model-contract/provider'
import {
  anthropicTokenizerResources,
  type AnthropicFamilyConfig,
  type AnthropicRecord,
} from '@omne-harness/pi-ai-anthropic'
import { defineAnthropicFamily } from '@omne-harness/pi-ai-anthropic/testing'
import {
  openAiTokenizerResources,
  type OpenAiChatRecord,
  type OpenAiFamilyConfig,
} from '@omne-harness/pi-ai-openai'
import { defineOpenAiFamily } from '@omne-harness/pi-ai-openai/testing'
import {
  recordAdoption,
  recordProvider,
  type PiChatBinding,
  type PiFamily,
  type RecordProvenance,
} from '@omne-harness/pi-ai-transport'
import {
  componentAdoption,
  O200K_PROXY_TOKENIZER,
  officialProfilesOf,
  type OfficialProfilesInput,
} from '@omne-harness/pi-ai-transport/family-kit'
import type { RecordFixture } from './records.ts'

// The records of these tests: no product record is one of them, so a model the release withdraws
// takes nothing from here. Each one keeps the wire of the record the recordings in
// pi-ai-transport/tests/fixtures/recordings were made with, and its route is the upstream that
// answered them, so the bodies these tests form are the bodies that were sent.

export const LAB_OPENAI_OWNER = 'model-host-local-lab-openai'
export const LAB_ANTHROPIC_OWNER = 'model-host-local-lab-anthropic'

const IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

const EFFORT_WIRE = {
  none: 'unsupported',
  low: { field: 'reasoning.effort', value: 'low' },
  medium: { field: 'reasoning.effort', value: 'medium' },
  high: { field: 'reasoning.effort', value: 'high' },
  max: { field: 'reasoning.effort', value: 'max' },
} as const

const IMAGE_LIMIT = {
  metric: 'image-bytes',
  provided: '4194304',
  upstream: { kind: 'unknown' },
} as const
const EVIDENCE = 'A record of the tests, not measured.'

export const LAB_OPENAI = {
  name: 'lab/openai-chat',
  revision: '1',
  route: { provider: 'openrouter', model: 'openai/gpt-5.6-sol' },
  status: 'current',
  serving: { order: ['openai'], reports: ['OpenAI', 'openai'] },
  wire: {
    roles: { instruction: 'system', reminder: 'developer' },
    content: 'compact',
    cache: { kind: 'none' },
    image: { mediaTypes: IMAGE_MEDIA_TYPES, detail: 'auto' },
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
    limits: [IMAGE_LIMIT],
    evidence: EVIDENCE,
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
      wire: EFFORT_WIRE,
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
  measuredAt: '2026-10-23',
  evidence:
    'packages/model/pi-ai-transport/tests/fixtures/recordings/anthropic-reasoning/stream.sse',
  note: EVIDENCE,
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

export const LAB_ANTHROPIC = {
  name: 'lab/anthropic-messages',
  revision: '1',
  route: { provider: 'openrouter', model: 'anthropic/claude-sonnet-5' },
  status: 'current',
  engine: 'messages',
  serving: { order: ['anthropic'], reports: ['Anthropic', 'anthropic'] },
  wire: {
    cache: { kind: 'last-message', ttl: '1h' },
    image: { mediaTypes: IMAGE_MEDIA_TYPES },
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
      wire: EFFORT_WIRE,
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
    limits: [IMAGE_LIMIT],
    evidence: EVIDENCE,
  },
  meter: {
    representation: 'anthropic-visible-json/1',
    text: 'claude-legacy-bpe-estimate/1',
    image: 'claude-patch-28/1',
    tokenizer: anthropicTokenizerResources().definition,
  },
  accepts: { forcedToolChoice: true, endsWithAssistant: false },
  replay: {
    declaration: {},
    formats: { produces: 'anthropic-messages-v1', accepts: ['anthropic-messages-v1'] },
    binding: 'none',
  },
  provenance: LAB_PROVENANCE,
} as const satisfies AnthropicRecord

export type LabRecord = typeof LAB_OPENAI | typeof LAB_ANTHROPIC

function ownerOf(record: LabRecord): string {
  return record === LAB_OPENAI ? LAB_OPENAI_OWNER : LAB_ANTHROPIC_OWNER
}

const OPENAI_EFFORTS: ReasoningEffortMapping = { low: 'low', medium: 'medium', high: 'high' }
const ANTHROPIC_EFFORTS: ReasoningEffortMapping = {
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
}

type LabFamilyConfig = Omit<OpenAiFamilyConfig & AnthropicFamilyConfig, 'tokenizer'>

export function labFamilies(config: LabFamilyConfig): readonly PiFamily<PiChatBinding>[] {
  return [
    defineOpenAiFamily(
      LAB_OPENAI_OWNER,
      [LAB_OPENAI],
      { ...config, tokenizer: openAiTokenizerResources() },
      () => OPENAI_EFFORTS,
    ),
    defineAnthropicFamily(
      LAB_ANTHROPIC_OWNER,
      [LAB_ANTHROPIC],
      { ...config, tokenizer: anthropicTokenizerResources() },
      () => ANTHROPIC_EFFORTS,
    ),
  ]
}

export function labProfiles(
  input: OfficialProfilesInput,
): readonly ModelProfileDefinition<'llm'>[] {
  return [
    ...officialProfilesOf(LAB_OPENAI_OWNER, [LAB_OPENAI], input, () => OPENAI_EFFORTS),
    ...officialProfilesOf(LAB_ANTHROPIC_OWNER, [LAB_ANTHROPIC], input, () => ANTHROPIC_EFFORTS),
  ]
}

function testAdoption(name: string): Adoption {
  return { owner: 'model-host-local-lab', name, revision: '1', digest: 'a'.repeat(64) }
}

const SOURCE = testAdoption('source')
const LAB_ROOT = fileURLToPath(new URL('../fixtures/lab/', import.meta.url))

type Conversation = Readonly<{
  system: readonly unknown[]
  messages: readonly unknown[]
  tools: readonly unknown[]
  toolChoice: unknown
  parameters: readonly unknown[]
}>

/** The request of a conversation on a lab record: the adoptions are the record's own. */
function requestJsonOf(record: LabRecord, conversation: Conversation): unknown {
  const adoption = recordAdoption(ownerOf(record), record)
  const provider = recordProvider(record)
  const declaration = judgeReplayDeclaration(
    { provider, model: record.route.model, replay: record.replay.declaration },
    0,
  )
  if (!('ok' in declaration)) throw new Error(`declaration of ${record.name}`)
  return {
    kind: 'llm',
    profile: testAdoption('profile'),
    suppliers: [
      { adoption, provider, model: record.route.model, credential: { layer: 'official' } },
    ],
    fallback: false,
    retryPolicy: testAdoption('retry'),
    ...conversation,
    declarations: [declaration.ok],
    representation: componentAdoption(ownerOf(record), record, 'representation'),
    parameterAdoptions: conversation.parameters.map(requested => ({
      supplier: adoption,
      applied: requested,
      origin: { kind: 'explicit', requested, source: SOURCE },
    })),
    source: SOURCE,
  }
}

/** The conversation and the stream these tests keep for a lab record. */
export function readLabFixture(record: LabRecord): RecordFixture {
  const directory = join(LAB_ROOT, encodeURIComponent(record.name))
  const read = (name: string) => readFileSync(join(directory, name), 'utf8')
  const conversation: Conversation = JSON.parse(read('conversation.json'))
  const requestJson = requestJsonOf(record, conversation)
  const judged = judgeModelRequest('llm', requestJson)
  if (!('ok' in judged)) throw new Error(`${record.name}: ${JSON.stringify(judged.failure)}`)
  const request: LlmModelRequest = judged.ok
  return { request, requestJson, stream: read('stream.sse') }
}

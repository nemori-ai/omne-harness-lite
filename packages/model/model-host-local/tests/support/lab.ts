import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  Adoption,
  LlmModelRequest,
  ModelProfileDefinition,
  ReasoningEffort,
} from '@omne-harness/model-contract'
import { NO_RESEND_RETRY_POLICY } from '@omne-harness/model'
import { judgeModelRequest, judgeReplayDeclaration } from '@omne-harness/model-contract/provider'
import {
  anthropicTokenizerResources,
  type AnthropicFamilyConfig,
  type AnthropicRecord,
} from '@omne-harness/pi-ai-anthropic'
import { defineAnthropicFamily } from '@omne-harness/pi-ai-anthropic/testing'
import {
  OPENAI_REASONING_FORMAT,
  openAiTokenizerResources,
  type OpenAiChatRecord,
  type OpenAiFamilyConfig,
  type OpenAiRecord,
  type OpenAiResponsesRecord,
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
  officialDecisionsProfilesOf,
  officialLiveProfilesOf,
  officialProfilesOf,
  type DecisionsRecord,
  officialEmbeddingProfilesOf,
  officialRerankProfilesOf,
  type EmbeddingRecord,
  type LiveRecord,
  type RerankRecord,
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

function provenanceOf(fact: RecordProvenance['engine']): RecordProvenance {
  return {
    engine: fact,
    efforts: fact,
    'reasoning-off': fact,
    'forced-tool-choice': fact,
    'ends-with-assistant': fact,
    'replay-shape': fact,
    'replay-binding': fact,
    cache: fact,
    'system-placement': fact,
    'usage-fields': fact,
    'output-schema': fact,
  }
}

const LAB_PROVENANCE = provenanceOf(NOT_MEASURED)

export const LAB_ANTHROPIC = {
  name: 'lab/anthropic-messages',
  revision: '1',
  route: { provider: 'openrouter', model: 'anthropic/claude-sonnet-5' },
  status: 'current',
  engine: 'messages',
  serving: { order: ['anthropic'], reports: ['Anthropic', 'anthropic'] },
  wire: {
    cache: { kind: 'explicit', ttl: '1h' },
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

// The wire of the Responses record the stream in fixtures/lab was captured on; its route is the
// upstream that answered it.
export const LAB_OPENAI_RESPONSES = {
  name: 'lab/openai-responses',
  revision: '1',
  route: { provider: 'openrouter', model: 'openai/gpt-6.1-sol' },
  status: 'current',
  engine: 'responses',
  serving: { order: ['openai'], reports: ['OpenAI'] },
  wire: {
    system: 'developer',
    cache: { kind: 'automatic', lifetime: null },
    image: { mediaTypes: IMAGE_MEDIA_TYPES },
    reasoning: { summary: 'auto' },
    toolNames: { rule: 'underscore/1', maxLength: 64 },
  },
  parameters: LAB_OPENAI.parameters,
  extensions: [],
  accepts: { forcedToolChoice: true, endsWithAssistant: true },
  replay: {
    declaration: {},
    formats: { produces: OPENAI_REASONING_FORMAT, accepts: [OPENAI_REASONING_FORMAT] },
    binding: 'none',
  },
  profile: LAB_OPENAI.profile,
  meter: { ...LAB_OPENAI.meter, image: 'sol-luna-auto-proxy/1' },
  provenance: provenanceOf({
    measuredAt: '2026-11-18',
    evidence:
      'packages/model/model-host-local/tests/fixtures/lab/lab%2Fopenai-responses/stream.sse',
    note: EVIDENCE,
  }),
} as const satisfies OpenAiResponsesRecord

export type LabRecord = typeof LAB_OPENAI | typeof LAB_OPENAI_RESPONSES | typeof LAB_ANTHROPIC

function ownerOf(record: LabRecord): string {
  return record === LAB_ANTHROPIC ? LAB_ANTHROPIC_OWNER : LAB_OPENAI_OWNER
}

const THREE_EFFORTS: readonly ReasoningEffort[] = ['low', 'medium', 'high']
const FOUR_EFFORTS: readonly ReasoningEffort[] = [...THREE_EFFORTS, 'xhigh']
const LAB_OPENAI_RECORDS: readonly OpenAiRecord[] = [LAB_OPENAI, LAB_OPENAI_RESPONSES]
const openAiEfforts = (record: OpenAiRecord) =>
  record === LAB_OPENAI ? THREE_EFFORTS : FOUR_EFFORTS

type LabFamilyConfig = Omit<OpenAiFamilyConfig & AnthropicFamilyConfig, 'tokenizer'>

export function labFamilies(config: LabFamilyConfig): readonly PiFamily<PiChatBinding>[] {
  return [
    defineOpenAiFamily(
      LAB_OPENAI_OWNER,
      LAB_OPENAI_RECORDS,
      { ...config, tokenizer: openAiTokenizerResources() },
      openAiEfforts,
    ),
    defineAnthropicFamily(
      LAB_ANTHROPIC_OWNER,
      [LAB_ANTHROPIC],
      { ...config, tokenizer: anthropicTokenizerResources() },
      () => FOUR_EFFORTS,
    ),
  ]
}

export function labProfiles(
  input: OfficialProfilesInput,
): readonly ModelProfileDefinition<'llm'>[] {
  return [
    ...officialProfilesOf(LAB_OPENAI_OWNER, LAB_OPENAI_RECORDS, input, openAiEfforts),
    ...officialProfilesOf(LAB_ANTHROPIC_OWNER, [LAB_ANTHROPIC], input, () => FOUR_EFFORTS),
  ]
}

export const LAB_DECISIONS_OWNER = 'model-host-local-lab-decisions'
export const LAB_LIVE_OWNER = 'model-host-local-lab-live'
const LAB_DIRECT_OWNER = 'model-host-local-lab-direct'

function decisionsRecord(name: string, provider: string): DecisionsRecord {
  return {
    name,
    revision: '1',
    route: { provider, model: name },
    status: 'current',
    decisions: { maxQuestions: '200' },
    profile: { input: ['text'], output: ['text'], evidence: EVIDENCE },
  }
}

export const LAB_DECISIONS = decisionsRecord('lab/decisions', 'openrouter')
export const LAB_OTHER_DECISIONS = decisionsRecord('lab/other-decisions', 'openrouter')

const READING_HEAD = { revision: '1', status: 'current', evidence: EVIDENCE } as const
export const LAB_EMBEDDING: EmbeddingRecord = {
  ...READING_HEAD,
  name: 'lab/embedding',
  route: { provider: 'openrouter', model: 'lab/embedding' },
  embedding: {
    input: ['text'],
    dimensions: ['8', '4'],
    purposes: { query: 'q' },
    purposeField: 'purpose',
    forms: ['single'],
    space: 'lab/embedding',
    maxItems: '4',
    maxItemTokens: '100',
    overlong: 'refused',
  },
}
export const LAB_RERANK: RerankRecord = {
  ...READING_HEAD,
  name: 'lab/rerank',
  route: { provider: 'openrouter', model: 'lab/rerank' },
  rerank: {
    input: ['text'],
    query: ['text'],
    maxDocuments: '2',
    maxDocumentTokens: '100',
    overlong: 'cut',
    scores: 'any',
  },
}

export const LAB_LIVE: LiveRecord = {
  name: 'lab/live',
  revision: '1',
  route: { provider: 'openai', model: 'lab/live' },
  status: 'current',
  live: {
    media: [
      { via: 'link', evidence: EVIDENCE },
      { via: 'direct', evidence: EVIDENCE },
    ],
    voices: ['marin'],
    audioFormats: ['pcm16'],
    maxSessionSeconds: null,
    limits: {
      instructionsTokens: { max: '16384', evidence: EVIDENCE },
      historyMessages: { max: '128', evidence: EVIDENCE },
      historyTokens: { max: '8192', evidence: EVIDENCE },
      commandTokens: { max: '500', evidence: EVIDENCE },
    },
    counting: { tokenizer: O200K_PROXY_TOKENIZER, perMessage: '4', evidence: EVIDENCE },
  },
  profile: { input: ['voice', 'text'], output: ['voice', 'text'], evidence: EVIDENCE },
}

/** One model that one provider serves as a chat model and as a decisions model. */
export const LAB_TWO_KINDS = 'lab/two-kinds'
const TWO_KINDS_CHAT = {
  ...LAB_OPENAI_RESPONSES,
  name: LAB_TWO_KINDS,
  route: { provider: 'openai', model: LAB_TWO_KINDS },
  serving: null,
} as const satisfies OpenAiResponsesRecord

/** The lab profiles of every kind, published as the official profiles publish theirs. */
export function labDefinitions(input: OfficialProfilesInput): readonly ModelProfileDefinition[] {
  const once = { retryPolicy: NO_RESEND_RETRY_POLICY }
  return [
    ...labProfiles(input),
    ...officialProfilesOf(LAB_DIRECT_OWNER, [TWO_KINDS_CHAT], input, () => FOUR_EFFORTS),
    ...officialDecisionsProfilesOf(
      LAB_DECISIONS_OWNER,
      [LAB_DECISIONS, LAB_OTHER_DECISIONS, decisionsRecord(LAB_TWO_KINDS, 'openai')],
      once,
    ),
    ...officialLiveProfilesOf(LAB_LIVE_OWNER, [LAB_LIVE], once),
    ...officialEmbeddingProfilesOf('model-host-local-lab-embedding', [LAB_EMBEDDING], once),
    ...officialRerankProfilesOf('model-host-local-lab-rerank', [LAB_RERANK], once),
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

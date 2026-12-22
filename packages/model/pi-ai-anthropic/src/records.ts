import type { RecordFact, RecordProvenance } from '@omne-harness/pi-ai-transport'
import type { ParameterTable } from '@omne-harness/pi-ai-transport/chat-completions'
import { IMAGE_MEDIA_TYPES } from './images.ts'
import type { AnthropicRecord } from './record.ts'

const OPENROUTER = 'openrouter'

const CLAUDE_RANKS_DIGEST = 'ec4534e5c09d662b849df5596c6b589cd662b9c84cdc8514360f0e11aad0e7f7'
const NO_SPECIAL_TOKENS_DIGEST = '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a'
const JS_TIKTOKEN_INTEGRITY =
  'sha512-biOj/6M5qdgx5TKjDnFT1ymSpM5tbd3ylwDtrQvFQSu0Z7bBYko2dF+W/aUkXUPuk6IVpRxk/3Q2sHOzGlS36g=='
const CLAUDE_TOKENIZER_COMMIT = '4d75e64d32fe5cd2b5a24d954242f9fab12e8b4b'

export const ANTHROPIC_TOKENIZER = {
  adoption: {
    owner: '@omne-harness/pi-ai-anthropic',
    name: 'claude-legacy-bpe',
    revision: '1',
    digest: CLAUDE_RANKS_DIGEST,
  },
  implementation: {
    owner: 'js-tiktoken',
    name: 'js-tiktoken',
    revision: '1.0.21',
    digest: JS_TIKTOKEN_INTEGRITY,
  },
  vocabulary: {
    owner: 'anthropics/anthropic-tokenizer-typescript',
    name: 'claude.json',
    revision: CLAUDE_TOKENIZER_COMMIT,
    digest: CLAUDE_RANKS_DIGEST,
  },
  configuration: {
    owner: '@omne-harness/pi-ai-anthropic',
    name: 'no-special-tokens',
    revision: '1',
    digest: NO_SPECIAL_TOKENS_DIGEST,
  },
} as const

const PARAMETERS = {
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
} as const satisfies ParameterTable

/** The payload of a reasoning state on the Messages interface: its thinking blocks, in order. */
export const ANTHROPIC_REASONING_FORMAT = 'anthropic-messages-v1'

const COMMON = {
  engine: 'messages',
  serving: { order: ['anthropic'], reports: ['Anthropic', 'anthropic'] },
  wire: {
    cache: { kind: 'explicit', ttl: '1h' },
    image: { mediaTypes: IMAGE_MEDIA_TYPES },
    thinking: { display: 'summarized' },
    keepAliveOutputTokens: '1',
    toolNames: { rule: 'underscore/1', maxLength: 64 },
  },
  parameters: PARAMETERS,
  extensions: [],
  profile: {
    input: ['text', 'image'],
    output: ['text'],
    context: {
      window: { provided: '1000000', upstream: { kind: 'finite', amount: '1000000' } },
      input: { provided: '872000', upstream: { kind: 'unknown' } },
      output: { provided: '128000', upstream: { kind: 'finite', amount: '128000' } },
    },
    limits: [
      { metric: 'image-bytes', provided: '4194304', upstream: { kind: 'unknown' } },
      { metric: 'image-count', provided: '600', upstream: { kind: 'finite', amount: '600' } },
    ],
    evidence:
      'The Claude vision guide (https://platform.claude.com/docs/en/build-with-claude/vision), observed 2026-12-12: up to 600 images in one API request for these models, whose window is 1M tokens; not measured through OpenRouter. Anthropic models overview (https://platform.claude.com/docs/en/about-claude/models/overview) and model pages (https://platform.claude.com/docs/en/models/<model>/overview) observed 2026-11-03: a 1M-token context window and a 128K-token max output on the synchronous Messages API for every model of these records. OpenRouter endpoint metadata (https://openrouter.ai/api/v1/models/<route>/endpoints) observed 2026-11-03 for the Anthropic endpoint agrees: a 1000000-token context and a 128000-token max completion, with no max prompt; the same endpoint metadata for claude-fable-5.2, observed 2026-11-18, gives the same two values. No upstream input limit is published; the 872000-token input limit reserves the whole output ceiling. The 4194304-byte image limit and the stop sequence limits are the offering of this project.',
  },
  meter: {
    representation: 'anthropic-visible-json/1',
    text: 'claude-legacy-bpe-estimate/1',
    image: 'claude-patch-28/1',
    tokenizer: ANTHROPIC_TOKENIZER,
  },
} as const

const MEASURED = '2026-11-18'

/** Measured apart from the record streams: output_config.format on the Messages interface. */
const OUTPUT_SCHEMA_FACT = {
  measuredAt: '2026-12-04',
  evidence: 'packages/model/pi-ai-anthropic/tests/fixtures/observations/output-schema.json',
  note: 'one request with a three-property schema and a prompt that did not ask for JSON: the reply was a JSON object that fits the schema',
} as const

const MATRIX: Readonly<Partial<Record<RecordFact, string>>> = {
  efforts: 'one request per effort: low to max accepted; minimal and none refused with 400',
  'reasoning-off':
    'thinking disabled, one request; no record maps effort none, by the project convention',
  'forced-tool-choice': 'tool_choice any and tool, one request each',
  cache:
    'a ladder of output caps on 2026-12-10, through OpenRouter to anthropic with the thinking of this record: 1 was taken (tests/fixtures/observations/keep-alive.json). The same request sent again with that cap read the whole entry and wrote nothing, and the entry was read whole 395 s after a write of a five-minute mark and 70 min after a write of an hour one, where a chain that did not send it read nothing',
  'ends-with-assistant':
    'a request ending with an assistant message, one request: 400 "does not support assistant message prefill"',
  'replay-binding':
    'a reasoning block carried after an earlier message was edited, one request: kept means no binding, dropped and reported means bound to the prefix. On 2026-12-14 through OpenRouter (tests/fixtures/observations/replay-refusal.json): a changed first message got the block dropped and reported at the top of the answer as thinking_dropped at messages.1.content.0, and an altered signature got 400 with the first sentence alone, "messages.1.content.0: Invalid `signature` in `thinking` block", naming the block it refused',
}

const CLAUDE_5_6_OBSERVATIONS =
  'packages/model/pi-ai-anthropic/tests/fixtures/observations/claude-5.6.json'

/** What the requests of 2026-12-22 showed of both 5.6 models; the names in brackets are cases of the observations file. */
const CLAUDE_5_6: Measurement = {
  measuredAt: '2026-12-22',
  observations: CLAUDE_5_6_OBSERVATIONS,
  notes: {
    efforts: 'one request per effort: low to max accepted; minimal and none refused with 400',
    'reasoning-off':
      'thinking disabled, one request: 400 "Reasoning is mandatory for this endpoint and cannot be disabled."',
    'forced-tool-choice':
      'tool_choice any and tool, one request each: 400 "This model does not support forced tool use."',
    'ends-with-assistant':
      'a request ending with an assistant message, one request: 400 "This model does not support assistant message prefill."',
    'replay-binding':
      'a reasoning block carried back was read (replay-kept against replay-no-thinking); a changed word of the first message, a system prompt added or a tool added each got it dropped and reported as thinking_dropped, prefix_binding_mismatch, with block_binding drop_block and without block_binding alike, never a 400; a space added at the end of the message did not; an altered signature got 400 "messages.1.content.0: Invalid `signature` in `thinking` block"',
    cache:
      'three requests that only append read the entry the first wrote (cache-1 to cache-3); the request sent again with an output cap of 1 read the whole entry and wrote nothing (keep-write, keep-1)',
  },
  outputSchema: {
    ...OUTPUT_SCHEMA_FACT,
    measuredAt: '2026-12-22',
    note: 'two requests, a three-property schema and a nested one with every keyword of the accepted subset: each reply was a JSON object that fits its schema',
  },
}

// A fact the stream of the record cannot show also names the requests that showed it.
function provenanceOf(item: Measured): RecordProvenance {
  const { measuredAt, observations, notes } = item.measurement ?? {
    measuredAt: MEASURED,
    observations: undefined,
    notes: MATRIX,
  }
  const record = encodeURIComponent(`anthropic/${item.model}`)
  const stream = `packages/model/pi-ai-anthropic/tests/fixtures/records/${record}/${item.revision}/stream.sse`
  const fact = (name: RecordFact) => {
    const note = notes[name]
    return note === undefined
      ? { measuredAt, evidence: stream }
      : { measuredAt, evidence: observations ?? stream, note }
  }
  return {
    engine: fact('engine'),
    efforts: fact('efforts'),
    'reasoning-off': fact('reasoning-off'),
    'forced-tool-choice': fact('forced-tool-choice'),
    'ends-with-assistant': fact('ends-with-assistant'),
    'replay-shape': fact('replay-shape'),
    'replay-binding': fact('replay-binding'),
    cache: fact('cache'),
    'system-placement': fact('system-placement'),
    'usage-fields': fact('usage-fields'),
    'output-schema': item.measurement?.outputSchema ?? OUTPUT_SCHEMA_FACT,
  }
}

const REPLAY = {
  declaration: {},
  formats: { produces: ANTHROPIC_REASONING_FORMAT, accepts: [ANTHROPIC_REASONING_FORMAT] },
  binding: 'prefix',
} as const

/** A PDF the model reads natively; one file up to 32 MiB is the offering of this project, no upstream limit is established. */
const PDF = { mediaTypes: ['application/pdf'], maxBytes: 33554432 } as const

type Measurement = Readonly<{
  measuredAt: string
  observations: string
  notes: Readonly<Partial<Record<RecordFact, string>>>
  outputSchema: RecordProvenance['output-schema']
}>

type Measured = Readonly<{
  model: string
  revision: string
  forcedToolChoice: boolean
  measurement?: Measurement
  /** Files read natively, and the request that showed it. */
  files?: Readonly<{ evidence: string }>
}>

function recordOf(item: Measured) {
  return {
    name: `anthropic/${item.model}`,
    revision: item.revision,
    route: { provider: OPENROUTER, model: `anthropic/${item.model}` },
    status: 'current',
    ...COMMON,
    ...(item.files === undefined
      ? {}
      : {
          wire: { ...COMMON.wire, file: PDF },
          profile: {
            ...COMMON.profile,
            evidence: `${COMMON.profile.evidence} ${item.files.evidence}`,
          },
        }),
    accepts: { forcedToolChoice: item.forcedToolChoice, endsWithAssistant: false },
    replay: REPLAY,
    provenance: provenanceOf(item),
  } as const satisfies AnthropicRecord
}

const CLAUDE_5_6_FILES = {
  evidence: `For the 5.6 models, observed 2026-12-22: the models overview and the OpenRouter endpoint metadata of the Anthropic endpoint give the same window and max output, and the vision guide the same 600 images. PDF in: a document part with plugins file-parser engine native, one request per model, answered its passphrase (${CLAUDE_5_6_OBSERVATIONS}, pdf).`,
} as const

export const ANTHROPIC_RECORDS = [
  recordOf({
    model: 'claude-fable-5.2',
    revision: '4',
    forcedToolChoice: false,
  }),
  recordOf({
    model: 'claude-fable-5.1',
    revision: '6',
    forcedToolChoice: false,
  }),
  recordOf({
    model: 'claude-opus-5.6',
    revision: '1',
    forcedToolChoice: false,
    measurement: CLAUDE_5_6,
    files: CLAUDE_5_6_FILES,
  }),
  recordOf({ model: 'claude-opus-5.5', revision: '6', forcedToolChoice: false }),
  recordOf({
    model: 'claude-sonnet-5.6',
    revision: '1',
    forcedToolChoice: false,
    measurement: CLAUDE_5_6,
    files: CLAUDE_5_6_FILES,
  }),
  recordOf({
    model: 'claude-sonnet-5.5',
    revision: '5',
    forcedToolChoice: false,
  }),
  recordOf({
    model: 'claude-haiku-5.5',
    revision: '6',
    forcedToolChoice: true,
    files: {
      evidence:
        'PDF in: probes/sample.pdf sent as a document part with plugins file-parser engine native, one request on 2026-11-21, answered its passphrase (probe p8 messages-haiku; as a chat file part, p8 chat-haiku).',
    },
  }),
] as const satisfies readonly AnthropicRecord[]

import type { RecordFact, RecordProvenance } from '@omne-harness/pi-ai-transport'
import type { ParameterTable } from '@omne-harness/pi-ai-transport/chat-completions'
import { O200K_PROXY_TOKENIZER } from '@omne-harness/pi-ai-transport/family-kit'
import type { QwenRecord } from './record.ts'

/** The payload of a reasoning state: one `reasoning.text` detail as the gateway wrote it. */
export const QWEN_REASONING_FORMAT = 'qwen-reasoning-text-v1'

const PARAMETERS = {
  temperature: { support: 'unsupported' },
  'top-p': { support: 'unsupported' },
  'max-output-tokens': {
    support: 'supported',
    default: { kind: 'absent' },
    accept: { max: '131072' },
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
  'output-schema': { support: 'unsupported' },
} as const satisfies ParameterTable

const PROFILE = {
  input: ['text', 'voice'],
  output: ['text'],
  context: {
    window: { provided: '1000000', upstream: { kind: 'finite', amount: '1000000' } },
    input: { provided: '983616', upstream: { kind: 'finite', amount: '983616' } },
    output: { provided: '131072', upstream: { kind: 'finite', amount: '131072' } },
  },
  limits: [
    { metric: 'voice-bytes', provided: '10485760', upstream: { kind: 'unknown' } },
    { metric: 'voice-duration-ms', provided: '300000', upstream: { kind: 'unknown' } },
  ],
  evidence:
    'OpenRouter endpoint metadata observed 2026-11-21 for qwen/qwen3.8-omni-flash on the Alibaba endpoint: a 1000000-token context, a 983616-token max prompt and a 131072-token max completion. Voice in: one WAV clip sent as input_audio was transcribed (probe p5-qwen, 2026-11-21). The 10485760-byte and 300000-ms voice limits are the offering of this project; no upstream per-clip limit is established. Image input is listed but was not measured, so it is not declared.',
} as const

const OMNI_MEASURED = { facts: '2026-11-21', outputSchema: '2026-12-04' } as const

type Notes = Readonly<Record<RecordFact, string>>

const OMNI_NOTES: Notes = {
  engine:
    'the generic chat-completions interface; no dedicated interface serves Qwen. 23 requests pinned to Alibaba (probe qwen-facts) answered text, tool calls and reasoning on it',
  efforts:
    'one request per effort (qwen-facts effort-none to effort-max): none, minimal, low, medium, high, xhigh and max answered 200; without an effort the model reasons (qwen-facts default, 18 reasoning tokens); no record maps effort none, by the project convention',
  'reasoning-off':
    'reasoning disabled, one request (qwen-facts reasoning-off): accepted, answered without reasoning details; the project convention keeps reasoning on',
  'forced-tool-choice':
    'tool_choice required, one request (qwen-facts tool-forced): 400 "The tool_choice parameter does not support being set to required or object in thinking mode"; a named function answered 200 but the model did not call it (probe p7 named-thinking), so neither counts as accepted',
  'ends-with-assistant':
    'a request ending with an assistant message, one request (qwen-facts ends-with-assistant): accepted',
  'replay-shape':
    'reasoning_details items {type reasoning.text, text, format unknown, index} (qwen-facts default); carried back as they came, one request (qwen-facts replay-2): 200 with input_transformations null',
  'replay-binding':
    'chat-completions reports no dropped reasoning; the reasoning carried back in qwen-facts replay-2 was accepted and counted as input, so no binding is declared',
  cache:
    'implicit: the same 5009-token prefix read 3584 tokens from the cache on the second request (probes p5-qwen cache-1/2 and p6q implicit-1/2); a 1443-token prefix read nothing (qwen-facts cache-1 to cache-3); the wire writes no breakpoint. Retention, measured 2026-12-10 on qwen3.8-omni-flash through alibaba (tests/fixtures/observations/cache-retention.json): a 5.4k-token prefix last used 20 seconds after it was written was read at that confirmation and not 1 minute later, nor 3, 5, 10, 20 or 40 minutes later: it keeps a prefix for under a minute.',
  'system-placement':
    'a system message before the first turn (qwen-facts cache-1 to cache-3) and a system or a developer message after it (probe p7 reminder-system, reminder-developer) answered 200; the role of Qwen is system',
  'usage-fields':
    'usage.prompt_tokens, completion_tokens, prompt_tokens_details.cached_tokens and cache_write_tokens, completion_tokens_details.reasoning_tokens and cost (qwen-facts default); in a stream the usage is in the last of 10 frames and the last two carry finish_reason stop (probe p7 stream)',
  'output-schema':
    'one request with a three-property schema, sent twice: accepted with 200, and both replies wrapped the object in a list, which does not fit the schema',
}

// Every fact cites the real stream of this record; the note names the probe that showed it.
function provenanceOf(
  name: string,
  revision: string,
  measured: Readonly<{ facts: string; outputSchema: string }>,
  notes: Notes,
): RecordProvenance {
  const evidence = `packages/model/pi-ai-qwen/tests/fixtures/records/${encodeURIComponent(name)}/${revision}/stream.sse`
  const fact = (key: RecordFact) => ({ measuredAt: measured.facts, evidence, note: notes[key] })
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
    'output-schema': {
      measuredAt: measured.outputSchema,
      evidence: 'packages/model/pi-ai-qwen/tests/fixtures/observations/output-schema.json',
      note: notes['output-schema'],
    },
  }
}

const OMNI = 'qwen/qwen3.8-omni-flash'

// What differs between the two Qwen4 models; every number is read from the model's own requests of 2027-01-01.
type Qwen4 = Readonly<{
  model: string
  /** The median reasoning tokens on a counting prompt sent four times at low, high and xhigh, and without an effort. */
  efforts: readonly [string, string, string, string]
  replay: readonly [number, number, number, number]
}>

function qwen4Notes({ efforts, replay }: Qwen4): Notes {
  const [low, high, xhigh, unset] = efforts
  return {
    engine:
      'the generic chat-completions interface; no dedicated interface serves Qwen. 107 requests pinned to Alibaba answered text, tool calls, images and reasoning on it; a 64-character tool name was called (tool-name-64)',
    efforts: `one request per effort (effort-none to effort-max): none, minimal, low, medium, high, xhigh and max answered 200. The gateway lists low, high and xhigh, with high as the default. On a counting prompt sent four times at each level the median reasoning tokens were ${low}, ${high} and ${xhigh}, and ${unset} without an effort (effort-hard-*): the levels differ little there. No record maps effort none, by the project convention`,
    'reasoning-off':
      'reasoning disabled, one request (reasoning-off): accepted, answered without reasoning; the project convention keeps reasoning on',
    'forced-tool-choice':
      'with require_parameters and reasoning on, tool_choice required made a prompt that asks for no tool call get_weather (tool-required-plain), and a named get_time was called for a weather question (tool-named-other)',
    'ends-with-assistant':
      'a request ending with an assistant message, one request (ends-with-assistant): accepted; so was one ending with a system or a user reminder after it (reminder-tail-system, reminder-tail-user)',
    'replay-shape':
      'reasoning_details items {type reasoning.text, text, format unknown, index} (default); carried back as they came, one request (replay-2): 200',
    'replay-binding': `the reasoning carried back is counted whatever the prefix: ${replay[0]} input tokens with it against ${replay[1]} without (replay-2, replay-bare), ${replay[2]} against ${replay[3]} with a system message put in front (changed-prefix, changed-prefix-bare); so no binding is declared`,
    cache:
      'explicit: a session of four requests, each with one cache_control breakpoint of ttl 5m on its newest message, read on every request after the first the whole prefix the one before had written (3779, 3803 and 3827 of 3809, 3833 and 3857 tokens). Without a breakpoint the same session read 3584 tokens on each, and in another session a 4.2k-token prefix of Qwen4 Max read nothing on two (cachenobp-1 to cachenobp-3). A write costs 1.25 times and a read 0.05 times the input price. The ttl is the one asked for; how long a prefix is kept was not measured',
    'system-placement':
      'a system message before the first turn, and a system or a developer message after an assistant turn, one request each (system-short, reminder-system, reminder-developer): answered 200 and followed; the role of Qwen is system',
    'usage-fields':
      'usage.prompt_tokens, completion_tokens, prompt_tokens_details.cached_tokens and cache_write_tokens, both within prompt_tokens, completion_tokens_details.reasoning_tokens and cost (cachebp-1, cachebp-2, default)',
    'output-schema':
      'one request with a three-property schema and a prompt that did not ask for JSON, sent twice, and one with every keyword of the subset: each reply was a JSON object that fits the schema',
  }
}

// One token per 32x32 tile and 2 more, never fewer than 64 tiles: the 64 are in the overhead, so a large image is estimated above its cost.
const QWEN4_IMAGE_TOKENS = { tilePixels: '32', tokensPerTile: '1', overheadTokens: '66' } as const

function qwen4(route: Qwen4): QwenRecord {
  const name = `qwen/${route.model}`
  return {
    name,
    revision: '1',
    route: { provider: 'openrouter', model: name },
    status: 'current',
    serving: { order: ['alibaba'], reports: ['Alibaba'] },
    wire: {
      roles: { instruction: 'system', reminder: 'system' },
      content: 'compact',
      cache: { kind: 'explicit', ttl: '5m' },
      image: { mediaTypes: ['image/png'], detail: 'auto' },
      fixed: [],
      usageTail: { maxFrames: 2 },
      toolNames: { rule: 'underscore/1', maxLength: 64 },
    },
    parameters: {
      ...PARAMETERS,
      'output-schema': {
        support: 'supported',
        default: { kind: 'absent' },
        accept: {},
        wire: { field: 'response_format' },
      },
    },
    extensions: [],
    replay: {
      declaration: {},
      formats: { produces: QWEN_REASONING_FORMAT, accepts: [QWEN_REASONING_FORMAT] },
    },
    accepts: { forcedToolChoice: true, namedToolChoice: true },
    profile: {
      input: ['text', 'image'],
      output: ['text'],
      context: {
        window: { provided: '1000000', upstream: { kind: 'finite', amount: '1000000' } },
        input: { provided: '991808', upstream: { kind: 'finite', amount: '991808' } },
        output: { provided: '131072', upstream: { kind: 'finite', amount: '131072' } },
      },
      limits: [
        { metric: 'image-bytes', provided: '4194304', upstream: { kind: 'unknown' } },
        {
          metric: 'request-bytes',
          provided: '31000000',
          upstream: { kind: 'finite', amount: '31457280' },
        },
      ],
      evidence: `OpenRouter endpoint metadata observed 2027-01-01 for ${name} on the Alibaba endpoint: a 1000000-token context, a 991808-token max prompt and a 131072-token max completion, not filled to measure. Image in: PNGs of ten sizes from 28x28 to 2048x2048 (image-*), and one plain red square whose color was named. Video input is listed but was not measured, so it is not declared. The 4 MiB image limit is imposed by the adapter. A request with 31.3 MB of image data URLs was answered (body-31.3mb); one with 31.6 MB answered 413 "Downloaded image content cannot exceed 30MB" (body-31.6mb): the edge is taken as 30 MiB of image content, and the adapter offers 31000000 bytes for the whole request.`,
    },
    rules: {
      reasoning: 'qwen-reasoning-text/1',
      usage: 'qwen-usage/1',
      toolSchema: 'object-root/1',
      check: 'none/1',
    },
    meter: {
      representation: 'qwen-visible-json/1',
      text: 'o200k-proxy/1',
      tokenizer: O200K_PROXY_TOKENIZER,
      image: QWEN4_IMAGE_TOKENS,
    },
    provenance: provenanceOf(
      name,
      '1',
      { facts: '2027-01-01', outputSchema: '2027-01-01' },
      qwen4Notes(route),
    ),
  }
}

export const QWEN_RECORDS: readonly [QwenRecord, QwenRecord, QwenRecord] = [
  {
    name: OMNI,
    revision: '3',
    route: { provider: 'openrouter', model: OMNI },
    status: 'current',
    serving: { order: ['alibaba'], reports: ['Alibaba'] },
    wire: {
      roles: { instruction: 'system', reminder: 'system' },
      content: 'compact',
      cache: { kind: 'automatic', lifetime: '20' },
      image: null,
      voice: { formats: { 'audio/wav': 'wav' } },
      fixed: [],
      usageTail: { maxFrames: 2 },
      toolNames: { rule: 'underscore/1', maxLength: 64 },
    },
    parameters: PARAMETERS,
    extensions: [],
    replay: {
      declaration: {},
      formats: { produces: QWEN_REASONING_FORMAT, accepts: [QWEN_REASONING_FORMAT] },
    },
    accepts: { forcedToolChoice: false },
    profile: PROFILE,
    rules: {
      reasoning: 'qwen-reasoning-text/1',
      usage: 'qwen-usage/1',
      toolSchema: 'object-root/1',
      check: 'none/1',
    },
    meter: {
      representation: 'qwen-visible-json/1',
      text: 'o200k-proxy/1',
      tokenizer: O200K_PROXY_TOKENIZER,
    },
    provenance: provenanceOf(OMNI, '3', OMNI_MEASURED, OMNI_NOTES),
  },
  qwen4({
    model: 'qwen4-max',
    efforts: ['131', '138', '159', '148'],
    replay: [115, 85, 126, 96],
  }),
  qwen4({
    model: 'qwen4-35b-a3b',
    efforts: ['131.5', '171', '213.5', '171'],
    replay: [131, 85, 142, 96],
  }),
]

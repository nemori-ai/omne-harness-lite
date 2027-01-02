import type { RecordFact, RecordProvenance } from '@omne-harness/pi-ai-transport'
import type { ParameterTable } from '@omne-harness/pi-ai-transport/chat-completions'
import { O200K_PROXY_TOKENIZER, type ProfileData } from '@omne-harness/pi-ai-transport/family-kit'
import type { ImageRuleName } from './images.ts'
import type { OpenAiChatRecord, OpenAiRecord, OpenAiResponsesRecord } from './record.ts'

const OPENROUTER = 'openrouter'

const EFFORT = {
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
  stop: { support: 'unsupported' },
  'reasoning-effort': EFFORT,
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

const IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

const ENDPOINT_PROFILE = {
  input: ['text', 'image'],
  output: ['text'],
  context: {
    window: { provided: '1050000', upstream: { kind: 'finite', amount: '1050000' } },
    input: { provided: '922000', upstream: { kind: 'finite', amount: '922000' } },
    output: { provided: '128000', upstream: { kind: 'finite', amount: '128000' } },
  },
  limits: [
    { metric: 'image-bytes', provided: '4194304', upstream: { kind: 'unknown' } },
    { metric: 'image-count', provided: '1500', upstream: { kind: 'finite', amount: '1500' } },
  ],
  evidence:
    'OpenRouter endpoint metadata observed 2026-09-28 for the selected OpenAI endpoint: a 1050000-token shared window, a 922000-token max prompt and a 128000-token max completion. The 4194304-byte image limit is the offering of this project; no upstream per-image byte limit is established. The OpenAI images and vision guide (https://developers.openai.com/api/docs/guides/images-vision), observed 2026-12-12: up to 1,500 images per request; not measured through OpenRouter.',
} as const

const CHAT = {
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
  profile: ENDPOINT_PROFILE,
} as const

const RULES = {
  reasoning: 'openai-encrypted/1',
  usage: 'unknown-scope/1',
  toolSchema: 'object-root/1',
  check: 'none/1',
} as const

const METER = {
  representation: 'openai-visible-json/1',
  text: 'o200k-proxy/1',
  image: 'gpt56-patch/1',
  tokenizer: O200K_PROXY_TOKENIZER,
} as const

const GPT61_LIMITS =
  'OpenAI model pages and OpenRouter endpoint metadata observed 2026-11-03 for the selected OpenAI endpoint: a 1050000-token shared window, a 922000-token max prompt and a 128000-token max completion. The 4194304-byte image limit is the offering of this project; no upstream per-image byte limit is established.'

const GPT61_SOL_PROFILE = { ...ENDPOINT_PROFILE, evidence: GPT61_LIMITS } as const

const GPT61_TERRA_PROFILE = {
  ...ENDPOINT_PROFILE,
  evidence: `${GPT61_LIMITS} The image rule sol-luna-auto-proxy/1 is an inference: the OpenAI image guide of 2026-11-03 does not name gpt-6.1-terra and GPT-6 has no Terra model, so the rule of GPT-6 Sol and Luna stands in.`,
} as const

function gpt62Profile(model: string) {
  return {
    ...GPT61_SOL_PROFILE,
    evidence: `OpenRouter endpoint metadata observed 2026-11-18 for openai/${model}: a 1050000-token context, a 922000-token max prompt and a 128000-token max completion on the OpenAI endpoint; image input listed. The image rule sol-luna-auto-proxy/1 is an inference: the OpenAI site gives no image rule for GPT-6.2, so the rule of GPT-6.1 Sol stands in.`,
  } as const
}

/** The payload of a reasoning state on the Responses interface: the output items of one reply. */
export const OPENAI_REASONING_FORMAT = 'openai-responses-items-v1'

const RESPONSES = {
  engine: 'responses',
  serving: { order: ['openai'], reports: ['OpenAI'] },
  wire: {
    system: 'developer',
    cache: { kind: 'automatic', lifetime: '1200' },
    image: { mediaTypes: IMAGE_MEDIA_TYPES },
    reasoning: { summary: 'auto' },
    toolNames: { rule: 'underscore/1', maxLength: 64 },
  },
  parameters: PARAMETERS,
  extensions: [],
  accepts: { forcedToolChoice: true, endsWithAssistant: true },
} as const

const MEASURED = '2026-11-18'

const GATEWAY_USAGE = { cacheWrite: 'omitted-at-zero' } as const

const PRICES_READ =
  'on OpenRouter (https://openrouter.ai/api/v1/models), read 2026-12-21: the same model there follows the OpenAI list. The direct route reports no cost, so these give its estimate, without discounts or the batch and flex tiers.'

const tier = (
  fromPrompt: string,
  input: string,
  cacheRead: string,
  cacheWrite: string,
  output: string,
) => ({ fromPrompt, input, cacheRead, cacheWrite, output }) as const

const ASTRA_PRICE = {
  unit: 'usd',
  tiers: [
    tier('0', '0.000008', '0.0000004', '0.00001', '0.00004'),
    tier('272000', '0.000016', '0.0000008', '0.00002', '0.00006'),
  ],
  evidence: `The prices of openai/gpt-6.3-astra ${PRICES_READ}`,
} as const

const LUNA_PRICE = {
  unit: 'usd',
  tiers: [
    tier('0', '0.0000001', '0.00000001', '0.000000125', '0.0000005'),
    tier('272000', '0.0000002', '0.00000002', '0.00000025', '0.00000075'),
  ],
  evidence: `The prices of openai/gpt-6-luna ${PRICES_READ}`,
} as const

const OMITTED_WRITES =
  'cache_write_tokens is left out when nothing was written: of 2452 replies on the release service 2392 named it above 0, 60 left it out and none named 0; four of the 60 priced with no write give the cost to the last digit (tests/fixtures/observations/cache-write-omitted.json, seen on gpt-6.3-astra and gpt-6.2-sol; the same interface is taken to do so for the other models)'

// Measured apart from the record streams, on the interface of each record: text.format on Responses, response_format on Chat Completions.
const OUTPUT_SCHEMA_EVIDENCE =
  'packages/model/pi-ai-openai/tests/fixtures/observations/output-schema.json'
const OUTPUT_SCHEMA_FITS =
  'one request with a three-property schema and a prompt that did not ask for JSON: the reply was a JSON object that fits the schema'

const MATRIX: Readonly<Partial<Record<RecordFact, string>>> = {
  efforts: 'one request per effort: minimal to max accepted',
  'reasoning-off':
    'reasoning disabled, one request: gpt-6.2-astra, gpt-6-astra, gpt-6.2-sol and gpt-6.1-sol refused with 400 "Reasoning is mandatory for this endpoint and cannot be disabled.", the others accepted; no record maps effort none, by the project convention',
  'forced-tool-choice': 'tool_choice required and a named function, one request each: accepted',
  'ends-with-assistant': 'a request ending with an assistant message, one request: accepted',
  'replay-binding':
    'reasoning items carried after an earlier message was edited, one request: on gpt-6.2-astra and gpt-6.2-sol the input tokens fell by 7 to 16, read as dropped, so bound to the prefix; on the others they counted as usual, so no binding. On 2026-12-14 through OpenRouter on gpt-6.1-sol (tests/fixtures/observations/replay-corrupt.json), a reasoning item with altered encrypted_content answered 200 with fewer input tokens and no input transformation: the upstream ignores it silently, nothing to recognize as a refusal',
  cache:
    'a three-turn session on the release service (live model matrix): with automatic caching and a session key the later requests read 0.996 of their input from the cache on gpt-6.1-terra and gpt-6.2-sol; an explicit breakpoint moved to the newest message each turn read nothing on gpt-6.1-terra. Retention, measured 2026-12-10 on gpt-6-luna through openai (tests/fixtures/observations/cache-retention.json): a 4.8k-token prefix with a session key, last used 20 seconds after it was written, was read whole 1, 3, 5, 10 and 20 minutes later and not 40 or 75 minutes later',
  'system-placement': 'one developer message asking for capital letters: the reply was in capitals',
  'usage-fields': `input_tokens counts the cache reads (input_tokens_details.cached_tokens) and writes; ${OMITTED_WRITES}`,
}

// Every fact cites the real stream of this record on the Responses interface; the facts that
// stream cannot show also name the measurement that showed them.
function provenanceOf(
  name: string,
  revision: string,
  measured: string = MEASURED,
  notes: Readonly<Partial<Record<RecordFact, string>>> = MATRIX,
  outputSchema: string = OUTPUT_SCHEMA_FITS,
  schemaMeasured: string = '2026-12-04',
): RecordProvenance {
  const evidence = `packages/model/pi-ai-openai/tests/fixtures/records/${encodeURIComponent(name)}/${revision}/stream.sse`
  const fact = (key: RecordFact) => {
    const note = notes[key]
    return note === undefined
      ? { measuredAt: measured, evidence }
      : { measuredAt: measured, evidence, note }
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
    'output-schema': {
      measuredAt: schemaMeasured,
      evidence: OUTPUT_SCHEMA_EVIDENCE,
      note: outputSchema,
    },
  }
}

function replayOf(binding: 'prefix' | 'none') {
  return {
    declaration: {},
    formats: { produces: OPENAI_REASONING_FORMAT, accepts: [OPENAI_REASONING_FORMAT] },
    binding,
  } as const
}

/** A PDF the model reads natively; one file up to 32 MiB is the offering of this project, no upstream limit is established. */
const PDF = { mediaTypes: ['application/pdf'], maxBytes: 33554432 } as const

type Measured = Readonly<{
  model: string
  revision: string
  binding: 'prefix' | 'none'
  profile: ProfileData
  image: ImageRuleName
  /** Files read natively, and the request that showed it. */
  files?: Readonly<{ evidence: string }>
}>

function recordOf(item: Measured) {
  const name = `openai/${item.model}`
  return {
    name,
    revision: item.revision,
    route: { provider: OPENROUTER, model: name },
    status: 'current',
    ...RESPONSES,
    usage: GATEWAY_USAGE,
    ...(item.files === undefined ? {} : { wire: { ...RESPONSES.wire, file: PDF } }),
    replay: replayOf(item.binding),
    profile:
      item.files === undefined
        ? item.profile
        : { ...item.profile, evidence: `${item.profile.evidence} ${item.files.evidence}` },
    meter: { ...METER, image: item.image },
    provenance: provenanceOf(name, item.revision),
  } as const satisfies OpenAiResponsesRecord
}

const PRO_MEASURED = '2027-01-01'

const PRO_NOTES: Readonly<Partial<Record<RecordFact, string>>> = {
  engine:
    'the generic chat-completions interface, as on the other Pro models; 25 requests pinned to OpenAI answered text, tool calls and reasoning on it',
  efforts:
    'one request per effort: minimal, low, medium, high, xhigh and max accepted; none refused with 400 "Reasoning is mandatory for this endpoint and cannot be disabled."',
  'reasoning-off':
    'reasoning disabled, one request: refused with 400 "Reasoning is mandatory for this endpoint and cannot be disabled."',
  'forced-tool-choice':
    'tool_choice none, required and a named function, one request each: accepted and followed',
  'ends-with-assistant':
    'a request ending with an assistant message, and one ending with a system or a user reminder after it, one request each: accepted',
  'replay-shape':
    'reasoning_details come back as encrypted items and, at the higher efforts, summaries; carried back as they came, one request: 200 with input_transformations null',
  'replay-binding':
    'chat-completions reports no dropped reasoning, and an edited prefix was not measured, so no binding is declared',
  cache:
    'implicit: of three requests that only append to one prefix, the second read 5319 to 5329 of 6019 to 6250 input tokens from the cache and the third 5406 to 5415 of 6150 to 6327; the wire writes no breakpoint. How long a prefix is kept was not measured',
  'system-placement':
    'a system message before the first turn, and a system message after the last reply, one request each: accepted',
  'usage-fields':
    'prompt_tokens of a one-line prompt is 1775 to 2019, so it counts tokens the request does not show; the scope of the input count is therefore unknown',
}

function proOf(model: string) {
  const name = `openai/${model}`
  return {
    name,
    revision: '1',
    route: { provider: OPENROUTER, model: name },
    status: 'current',
    ...CHAT,
    wire: { ...CHAT.wire, cache: { kind: 'automatic', lifetime: null } },
    parameters: PARAMETERS,
    profile: {
      ...ENDPOINT_PROFILE,
      evidence: `OpenRouter endpoint metadata observed ${PRO_MEASURED} for ${name}: a 1050000-token context, a 922000-token max prompt and a 128000-token max completion on the OpenAI endpoint; not measured, since a request that fills the window costs dollars. Image in: one 64x64 PNG, the reply named its color. The image rule sol-luna-auto-proxy/1 is an inference: the OpenAI site gives no image rule for this model, so the rule of its model without Pro stands in. The 4194304-byte image limit is the offering of this project; no upstream per-image byte limit is established.`,
    },
    rules: RULES,
    meter: { ...METER, image: 'sol-luna-auto-proxy/1' },
    provenance: provenanceOf(name, '1', PRO_MEASURED, PRO_NOTES, OUTPUT_SCHEMA_FITS, PRO_MEASURED),
  } as const satisfies OpenAiChatRecord
}

const DIRECT_MEASURED = '2026-11-27'

const DIRECT_NOTES: Readonly<Partial<Record<RecordFact, string>>> = {
  engine:
    'one streamed request: the events of the Responses interface, ending at response.completed with no end marker',
  efforts:
    "one request per effort: none, low, medium, high, xhigh and max accepted; minimal refused with 400 \"Unsupported value: 'minimal' is not supported with the 'gpt-6-luna' model\"",
  'reasoning-off':
    'reasoning.enabled false, one request: refused with 400 "Unknown parameter: \'reasoning.enabled\'"; effort none is accepted, but no record maps effort none, by the project convention',
  'forced-tool-choice': 'tool_choice required and a named function, one request each: accepted',
  'ends-with-assistant': 'a request ending with an assistant message, one request: accepted',
  'replay-binding':
    'one reasoning item carried back, with and without an earlier user message edited: it counted 29 input tokens both times, so no binding',
  cache:
    'a three-turn session that only appends, with automatic caching and a session key: the second request read 1392 of 1416 input tokens from the cache, the third 1413 of 1475; how long the direct route keeps a prefix was not measured',
  'system-placement':
    'one developer message first in the input asking for capital letters: the reply was in capitals',
  'usage-fields':
    'input_tokens counts the cache reads (input_tokens_details.cached_tokens) and writes (input_tokens_details.cache_write_tokens); output_tokens_details.reasoning_tokens; no cost',
}

const DIRECT_LUNA_PROFILE = {
  ...ENDPOINT_PROFILE,
  evidence:
    'The OpenAI model page read 2026-11-26: a 1050000-token window, a 922000-token max input and a 128000-token max output, not measured, since a request that fills the window costs dollars. One 8x8 PNG read 2026-11-27: the reply named its color. The 4194304-byte image limit is the offering of this project; no upstream per-image byte limit is established.',
} as const

const GPT63_MEASURED = '2026-12-12'

const GPT63_WIRE = {
  ...RESPONSES.wire,
  cache: { kind: 'automatic', lifetime: null },
  voice: { mediaTypes: ['audio/wav', 'audio/mpeg'] },
} as const

const GPT63_PROFILE = {
  ...ENDPOINT_PROFILE,
  input: ['text', 'image', 'voice'],
  limits: [
    ...ENDPOINT_PROFILE.limits,
    { metric: 'voice-bytes', provided: '37748736', upstream: { kind: 'unknown' } },
    { metric: 'voice-duration-ms', provided: '1200000', upstream: { kind: 'unknown' } },
  ],
  evidence:
    'The OpenAI model page of gpt-6.3-astra and the OpenRouter endpoint metadata of openai/gpt-6.3-astra, read 2026-12-12: a 1050000-token window, a 922000-token max input and a 128000-token max output on the OpenAI endpoint; not measured, since a request that fills the window costs dollars. The image rule sol-luna-auto-proxy/1 is an inference: the OpenAI site gives no image rule for GPT-6.3, so the rule of GPT-6.2 Astra stands in. The 4194304-byte image limit is the offering of this project; no upstream per-image byte limit is established. Speech in: a WAV and an MP3 of one doorbell sent as input_audio with an audio_url data URL, one request each on 2026-12-12 on both routes, each answered that a doorbell rang at about 4 seconds; the OpenRouter form input_audio.data with a format was refused at OpenAI with 400 "Missing required parameter". The record stream sends three beeps and the tool call it made follows them. The 37748736-byte and 1200000-ms limits of one recording are the offering of this project, taken from the 50 MiB inline data URL (base64 and prefix counted) and the 20 minutes the OpenAI audio understanding guide states; neither upstream bound was measured.',
} as const

const GPT63_DIRECT_WIRE = { ...GPT63_WIRE, video: { read: 'client' } } as const

const GPT63_DIRECT_PROFILE = {
  ...GPT63_PROFILE,
  evidence: `${GPT63_PROFILE.evidence} Video in, on 2026-12-12: a 28-second MP4 sent as input_video_reference with execution client next to the video_read tool; the model asked the metadata, then read 0 to 28 s at 2 frames a second and 1.2 to 24.8 s at 4, each read answered with JPEG frames as data URLs, and it described the rally. Streamed, a read call comes as output_item.added and output_item.done only. An item id the client makes up that begins with vrc, and no compression, are accepted; an id of another prefix is refused. A read answered in words with status completed is accepted; a metadata answer must be metadata, so a metadata call that could not be read goes back as a plain function call and its words, which is accepted. An input_video_reference in the user message that follows a function_call_output, one request on 2026-12-12: accepted, and the model asked the metadata. OpenRouter answers 404 "No endpoints found that support input video" for this model, so only this record writes a video natively; the other route reads it through the reading tool as a plain function.`,
} as const

const GPT63_COMMON: Readonly<Partial<Record<RecordFact, string>>> = {
  'forced-tool-choice': 'tool_choice required and a named function, one request each: accepted',
  'ends-with-assistant': 'a request ending with an assistant message, one request: accepted',
  cache:
    'a three-turn session that only appends, with automatic caching and a session key: the second request read 2852 of 2890 input tokens from the cache, the third 2887 of 2927; how long a prefix is kept was not measured',
  'system-placement':
    'one developer message first in the input asking for capital letters: the reply was "RED"',
}

const GPT63_GATEWAY: Readonly<Partial<Record<RecordFact, string>>> = {
  ...GPT63_COMMON,
  efforts:
    'one request per effort: minimal, low, medium, high, xhigh and max accepted; none refused with 400 "Reasoning is mandatory for this endpoint and cannot be disabled."',
  'reasoning-off':
    'reasoning disabled, one request: refused with 400 "Reasoning is mandatory for this endpoint and cannot be disabled."; no record maps effort none, by the project convention',
  'replay-binding':
    'a reply at effort high with its reasoning item carried into the next request: 930 input tokens, against 919 without the item; carried after the first user message was edited by three tokens: 922, read as dropped, so bound to the prefix',
  'usage-fields': `input_tokens counts the cache reads (input_tokens_details.cached_tokens) and writes (input_tokens_details.cache_write_tokens); output_tokens_details.reasoning_tokens; usage.cost; ${OMITTED_WRITES}`,
}

const GPT63_DIRECT: Readonly<Partial<Record<RecordFact, string>>> = {
  ...GPT63_COMMON,
  engine:
    'one streamed request: the events of the Responses interface, ending at response.completed with no end marker',
  efforts:
    "one request per effort: low, medium, high, xhigh and max accepted; none and minimal refused with 400 \"Unsupported value: 'minimal' is not supported with the 'gpt-6.3-astra' model. Supported values are: 'low', 'medium', 'high', 'xhigh', and 'max'.\"",
  'reasoning-off':
    'reasoning.enabled false, one request: refused with 400 "Unknown parameter: \'reasoning.enabled\'."; no record maps effort none, by the project convention',
  'replay-binding':
    'a reply at effort high with its reasoning item carried into the next request: 931 input tokens, against 919 without the item; carried after the first user message was edited by three tokens: 922, read as dropped, so bound to the prefix',
  'usage-fields':
    'input_tokens counts the cache reads (input_tokens_details.cached_tokens) and writes (input_tokens_details.cache_write_tokens, split by retention); output_tokens_details.reasoning_tokens; no cost',
}

export const OPENAI_RECORDS = [
  {
    name: 'openai/gpt-6.3-astra',
    revision: '2',
    route: { provider: OPENROUTER, model: 'openai/gpt-6.3-astra' },
    status: 'current',
    ...RESPONSES,
    usage: GATEWAY_USAGE,
    wire: GPT63_WIRE,
    replay: replayOf('prefix'),
    profile: GPT63_PROFILE,
    meter: { ...METER, image: 'sol-luna-auto-proxy/1' },
    provenance: provenanceOf(
      'openai/gpt-6.3-astra',
      '2',
      GPT63_MEASURED,
      GPT63_GATEWAY,
      OUTPUT_SCHEMA_FITS,
      GPT63_MEASURED,
    ),
  },
  {
    name: 'gpt-6.3-astra',
    revision: '2',
    route: { provider: 'openai', model: 'gpt-6.3-astra' },
    status: 'current',
    ...RESPONSES,
    wire: GPT63_DIRECT_WIRE,
    serving: null,
    price: ASTRA_PRICE,
    replay: replayOf('prefix'),
    profile: GPT63_DIRECT_PROFILE,
    meter: { ...METER, image: 'sol-luna-auto-proxy/1' },
    provenance: provenanceOf(
      'gpt-6.3-astra',
      '2',
      GPT63_MEASURED,
      GPT63_DIRECT,
      OUTPUT_SCHEMA_FITS,
      GPT63_MEASURED,
    ),
  },
  {
    name: 'openai/gpt-6-astra-pro',
    revision: '2',
    route: { provider: OPENROUTER, model: 'openai/gpt-6-astra-pro' },
    status: 'current',
    ...CHAT,
    parameters: PARAMETERS,
    rules: RULES,
    meter: { ...METER, image: 'astra-patch/1' },
  },
  {
    name: 'openai/gpt-6-sol-pro',
    revision: '2',
    route: { provider: OPENROUTER, model: 'openai/gpt-6-sol-pro' },
    status: 'current',
    ...CHAT,
    parameters: PARAMETERS,
    rules: RULES,
    meter: { ...METER, image: 'sol-luna-auto-proxy/1' },
  },
  recordOf({
    model: 'gpt-6-luna',
    revision: '6',
    binding: 'none',
    profile: ENDPOINT_PROFILE,
    image: 'sol-luna-auto-proxy/1',
  }),
  {
    name: 'openai/gpt-6-luna-pro',
    revision: '2',
    route: { provider: OPENROUTER, model: 'openai/gpt-6-luna-pro' },
    status: 'current',
    ...CHAT,
    parameters: PARAMETERS,
    rules: RULES,
    meter: { ...METER, image: 'sol-luna-auto-proxy/1' },
  },
  recordOf({
    model: 'gpt-6.1-sol',
    revision: '6',
    binding: 'none',
    profile: GPT61_SOL_PROFILE,
    image: 'sol-luna-auto-proxy/1',
  }),
  recordOf({
    model: 'gpt-6.1-terra',
    revision: '6',
    binding: 'none',
    profile: GPT61_TERRA_PROFILE,
    image: 'sol-luna-auto-proxy/1',
  }),
  recordOf({
    model: 'gpt-5.6-terra',
    revision: '6',
    binding: 'none',
    profile: ENDPOINT_PROFILE,
    image: 'gpt56-patch/1',
  }),
  {
    name: 'openai/gpt-5.6-terra-pro',
    revision: '2',
    route: { provider: OPENROUTER, model: 'openai/gpt-5.6-terra-pro' },
    status: 'current',
    ...CHAT,
    parameters: PARAMETERS,
    rules: RULES,
    meter: { ...METER, image: 'gpt56-patch/1' },
  },
  recordOf({
    model: 'gpt-5.6-luna',
    revision: '7',
    binding: 'none',
    profile: ENDPOINT_PROFILE,
    image: 'gpt56-patch/1',
    files: {
      evidence:
        'PDF in: probes/sample.pdf sent as input_file with plugins file-parser engine native, one request on 2026-11-21, answered its passphrase (probe p8 responses-luna; the same file as a chat file part, p8 chat-luna).',
    },
  }),
  {
    name: 'openai/gpt-5.6-luna-pro',
    revision: '2',
    route: { provider: OPENROUTER, model: 'openai/gpt-5.6-luna-pro' },
    status: 'current',
    ...CHAT,
    parameters: PARAMETERS,
    rules: RULES,
    meter: { ...METER, image: 'gpt56-patch/1' },
  },
  recordOf({
    model: 'gpt-6.2-astra',
    revision: '5',
    binding: 'prefix',
    profile: gpt62Profile('gpt-6.2-astra'),
    image: 'sol-luna-auto-proxy/1',
  }),
  recordOf({
    model: 'gpt-6.2-sol',
    revision: '5',
    binding: 'prefix',
    profile: gpt62Profile('gpt-6.2-sol'),
    image: 'sol-luna-auto-proxy/1',
  }),
  proOf('gpt-6.2-astra-pro'),
  proOf('gpt-6.2-sol-pro'),
  proOf('gpt-6.1-terra-pro'),
  {
    name: 'gpt-6-luna',
    revision: '4',
    route: { provider: 'openai', model: 'gpt-6-luna' },
    status: 'current',
    ...RESPONSES,
    wire: { ...RESPONSES.wire, cache: { kind: 'automatic', lifetime: null } },
    parameters: { ...PARAMETERS, 'output-schema': { support: 'unsupported' } },
    serving: null,
    price: LUNA_PRICE,
    replay: replayOf('none'),
    profile: DIRECT_LUNA_PROFILE,
    meter: { ...METER, image: 'sol-luna-auto-proxy/1' },
    provenance: provenanceOf(
      'gpt-6-luna',
      '4',
      DIRECT_MEASURED,
      DIRECT_NOTES,
      'not measured: no credential for the direct route was at hand on 2026-12-04; the record states unsupported until it is',
    ),
  },
] as const satisfies readonly OpenAiRecord[]

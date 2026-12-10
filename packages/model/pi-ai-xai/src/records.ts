import type { RecordFact, RecordProvenance } from '@omne-harness/pi-ai-transport'
import type { ParameterTable } from '@omne-harness/pi-ai-transport/chat-completions'
import { O200K_PROXY_TOKENIZER } from '@omne-harness/pi-ai-transport/family-kit'
import type { XaiRecord } from './record.ts'

/** The payload of a reasoning state: one Grok encrypted reasoning item as the gateway wrote it. */
const REASONING_FORMAT = 'grok-encrypted-v1'
const MEASURED = '2026-12-04'

const PARAMETERS: Omit<ParameterTable, 'output-schema'> = {
  temperature: { support: 'unsupported' },
  'top-p': { support: 'unsupported' },
  'max-output-tokens': {
    support: 'supported',
    default: { kind: 'absent' },
    accept: { max: '450000' },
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
      max: 'unsupported',
    },
  },
  seed: { support: 'unsupported' },
  'frequency-penalty': { support: 'unsupported' },
  'presence-penalty': { support: 'unsupported' },
}

// What differs between the two routes; every number is read from the route's own samples.
type Route = Readonly<{
  model: string
  /** What a request with an output schema came to on this route. */
  outputSchema: 'fits' | 'rate-limited'
  cold: string
  efforts: string
  /** Input tokens with and without the encrypted item carried back: after a reply, after a changed prefix, after a tool call. */
  replay: readonly [number, number, number, number, number, number]
  /** The input of a 5k prefix, then what it and the next two appended requests read from the cache. */
  cache: readonly [number, number, number, number]
}>

type Fact = Exclude<RecordFact, 'output-schema'>

const OUTPUT_SCHEMA_NOTES = {
  fits: 'A schema with every keyword of the subset, and a three-property schema with a prompt that did not ask for JSON: both replies were JSON objects that fit the schema (the first plain request was rate-limited, 429).',
  'rate-limited':
    'Not measured: two plain and two nested requests were each rate-limited upstream (429). It states unsupported until a request shows otherwise.',
} as const

function notesOf(route: Route): Readonly<Record<Fact, string>> {
  const [details, bare, prefixed, prefixedBare, continued, continuedBare] = route.replay
  const [prefix, first, second, third] = route.cache
  return {
    engine:
      'the generic chat-completions interface; OpenRouter serves Grok on no dedicated one. Pinned to xai with require_parameters, a system instruction and one tool answered with reasoning details and a get_weather call (tool-first, stream-tool), and the tool result was answered in text (tool-continuation); a 64-character tool name was called (tool-name-64)',
    efforts: route.efforts,
    'reasoning-off':
      'reasoning.enabled=false answered 400 "Reasoning is mandatory for this endpoint and cannot be disabled." (reasoning-off)',
    'forced-tool-choice':
      'with require_parameters, tool_choice required made a prompt that asks for no tool call get_weather (tool-required-plain), and a named get_time was called for a weather question (tool-named-other)',
    'ends-with-assistant':
      'a request ending with an assistant message answered 200 (ends-with-assistant); two user messages in a row answered 200 (consecutive-user); an empty user message answered 400 "Input must have at least 1 token." (empty-user)',
    'replay-shape':
      'reasoning_details carry a reasoning.summary item and one reasoning.encrypted item with an rs_ id, both format unknown (default, replay-1, tool-first). The gateway sends the summary nowhere upstream: the encrypted item alone cost the same input as all the details (replay-encrypted, tool-continuation-encrypted)',
    'replay-binding': `the encrypted item is read whatever the prefix: ${details} input tokens with it against ${bare} without (replay-details, replay-bare), ${prefixed} against ${prefixedBare} with a system message put in front (changed-prefix, changed-prefix-bare), and ${continued} against ${continuedBare} after a tool call (tool-continuation, tool-continuation-bare). A changed item answered 200 at the input without it (replay-corrupt): the upstream drops it silently`,
    cache: `implicit: a ${prefix}-token prefix, only appended, read ${first}, ${second} and ${third} (cachenobp-1 to cachenobp-3); the first read is the endpoint's own preamble; the wire writes no breakpoint. Retention, measured 2026-12-10 on grok-4.7 through xai (tests/fixtures/observations/cache-retention.json): a 6k-token prefix last used 20 seconds after it was written was read whole 1, 3 and 5 minutes later and not 10, 20, 40 or 75 minutes later.`,
    'system-placement':
      'a system message before the first turn answered with a tool call (tool-first); a system or a developer message after an assistant turn answered 200 and was followed (reminder-system, reminder-developer); the role of both is system',
    'usage-fields': `usage.prompt_tokens includes prompt_tokens_details.cached_tokens (cachenobp-2); cache_write_tokens, completion_tokens, completion_tokens_details.reasoning_tokens and cost are reported (default); in a stream the usage is in the last frame, one after the frame that carries finish_reason (stream-tool). The endpoint adds about 1150 tokens of its own to every prompt (default: 1222 for a one-line question). Cold input calibration compared the visible o200k representation with each sample prompt: the largest residual was ${route.cold} tokens, on the two-tool input (tools-two). This allowance is omitted after an actual-usage prefix anchor hit`,
  }
}

function record(route: Route): XaiRecord {
  const name = `x-ai/${route.model}`
  const evidence = `packages/model/pi-ai-xai/tests/fixtures/observations/${route.model}.json`
  const notes = notesOf(route)
  const fact = (key: Fact) => ({ measuredAt: MEASURED, evidence, note: notes[key] })
  const provenance: RecordProvenance = {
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
      measuredAt: '2026-12-04',
      evidence: 'packages/model/pi-ai-xai/tests/fixtures/observations/output-schema.json',
      note: OUTPUT_SCHEMA_NOTES[route.outputSchema],
    },
  }
  return {
    name,
    revision: '3',
    status: 'current',
    route: { provider: 'openrouter', model: name },
    serving: { order: ['xai'], reports: ['xAI'] },
    wire: {
      roles: { instruction: 'system', reminder: 'system' },
      content: 'compact',
      cache: { kind: 'automatic', lifetime: '300' },
      image: { mediaTypes: ['image/png'], detail: 'auto' },
      fixed: [],
      usageTail: { maxFrames: 2 },
      toolNames: { rule: 'underscore/1', maxLength: 64 },
    },
    parameters: {
      ...PARAMETERS,
      'output-schema':
        route.outputSchema === 'fits'
          ? {
              support: 'supported',
              default: { kind: 'absent' },
              accept: {},
              wire: { field: 'response_format' },
            }
          : { support: 'unsupported' },
    },
    extensions: [],
    replay: {
      declaration: {},
      formats: { produces: REASONING_FORMAT, accepts: [REASONING_FORMAT] },
    },
    accepts: { forcedToolChoice: true, namedToolChoice: true },
    profile: {
      input: ['text', 'image'],
      output: ['text'],
      context: {
        window: { provided: '500000', upstream: { kind: 'finite', amount: '500000' } },
        input: null,
        output: { provided: '450000', upstream: { kind: 'finite', amount: '450000' } },
      },
      limits: [{ metric: 'image-bytes', provided: '4194304', upstream: { kind: 'unknown' } }],
      evidence:
        'Limits from the fixed xai endpoint directory observed 2026-12-04: a 500000-token context and a 450000-token max completion, not filled to measure; prompts over 200000 tokens cost twice as much. max_tokens bounds the visible output only: with 16 the answer stopped at 16 tokens with finish length while reasoning tokens were billed on top (length-visible), and a counting prompt at max effort reasoned past it (length). A PNG cost one token per 32×32 tile plus 39 from 28×28 to 1024×1024; 2048×2048 cost 2440, as if scaled to 49×49 tiles (image-*). The 4 MiB image limit is imposed by the adapter.',
    },
    rules: {
      reasoning: 'xai-encrypted/1',
      usage: 'xai-usage/1',
      toolSchema: 'object-root/1',
      check: 'none/1',
    },
    meter: {
      representation: 'xai-visible-json/1',
      text: 'o200k-proxy/1',
      coldRequestTokens: route.cold,
      image: { tilePixels: '32', tokensPerTile: '1', overheadTokens: '39' },
      tokenizer: O200K_PROXY_TOKENIZER,
    },
    provenance,
  }
}

const ACCEPTED =
  'none answered 400 "Reasoning is mandatory for this endpoint and cannot be disabled." (effort-none); minimal, low, medium, high, xhigh and max answered 200 (effort-*)'
const NO_MAX = 'No Grok level is called max, so max is not sent'

export const XAI_RECORDS: readonly XaiRecord[] = [
  record({
    model: 'grok-4.6',
    outputSchema: 'rate-limited',
    cold: '1226',
    efforts: `${ACCEPTED}. ${NO_MAX}`,
    replay: [1523, 1252, 1530, 1259, 1689, 1381],
    cache: [5323, 1152, 5248, 6144],
  }),
  record({
    model: 'grok-4.7',
    outputSchema: 'fits',
    cold: '1226',
    efforts: `${ACCEPTED}. On a counting prompt the reasoning tokens were 487, 418, 527, 498 and 551 from low to max, and 518 without an effort (effort-hard-*): this verifies acceptance, not distinct levels. ${NO_MAX}`,
    replay: [1476, 1252, 1483, 1259, 1681, 1381],
    cache: [5323, 1152, 5248, 5376],
  }),
]

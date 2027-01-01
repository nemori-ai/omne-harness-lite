import type { RecordFact, RecordProvenance } from '@omne-harness/pi-ai-transport'
import type { ParameterTable } from '@omne-harness/pi-ai-transport/chat-completions'
import { O200K_PROXY_TOKENIZER } from '@omne-harness/pi-ai-transport/family-kit'
import type { GoogleRecord } from './record.ts'

/** The payload of a reasoning state: one Gemini thought signature as the gateway wrote it. */
const REASONING_FORMAT = 'gemini-signature-v1'
const MEASURED = '2026-12-04'
const GEMINI_4_RETENTION =
  'Retention, measured 2026-12-10 on gemini-4-hydrogen through google-vertex/global (tests/fixtures/observations/cache-retention.json): a 4.3k-token prefix last used 20 seconds after it was written was read whole 1, 3 and 5 minutes later and not 10 or 20 minutes later. Through google-ai-studio (gemini-4-carbon, the same file) 2 of 7 confirmations read the prefix and one chain read it 40 minutes later: its retention is not known.'

function parameters(maxOutput: string): ParameterTable {
  return {
    temperature: { support: 'unsupported' },
    'top-p': { support: 'unsupported' },
    'max-output-tokens': {
      support: 'supported',
      default: { kind: 'absent' },
      accept: { max: maxOutput },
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
    'output-schema': {
      support: 'supported',
      default: { kind: 'absent' },
      accept: {},
      wire: { field: 'response_format' },
    },
  }
}

// What differs between the routes; every number is read from the route's own samples.
type Route = Readonly<{
  model: string
  upstream: string
  reports: string
  output: string
  cold: string
  coldSample: string
  image: string
  efforts: string
  /** Input tokens with and without the signature carried back: after a reply, after a changed prefix, after a tool call. */
  replay: readonly [number, number, number, number, number, number]
  /** The input of a 4k prefix, then what the next two appended requests read from the cache. */
  cache: readonly [number, number, number]
  /** The largest request body this upstream takes, where one was measured. */
  body?: Readonly<{ revision: string; upstream: string; provided: string; evidence: string }>
  measured?: string
  revision?: string
  retention?: string
  refusals?: Readonly<{ prefill: string; signature: string }>
}>

const REMINDED = '2027-01-01'

const REFUSALS = {
  prefill: 'This Gemini model does not support assistant prefill',
  signature: 'Gemini models require OpenRouter reasoning details to be preserved in each request',
} as const

type Fact = Exclude<RecordFact, 'output-schema'>

function notesOf(route: Route): Readonly<Record<Fact, string>> {
  const [details, bare, prefixed, prefixedBare, continued, continuedBare] = route.replay
  const [prefix, second, third] = route.cache
  const { prefill, signature } = route.refusals ?? REFUSALS
  return {
    engine: `the generic chat-completions interface; OpenRouter serves Gemini on no dedicated one. Pinned to ${route.upstream} with require_parameters, a system instruction and one tool answered with reasoning details and a get_weather call (tool-first, stream-tool), and the tool result was answered in text (tool-continuation); a 64-character tool name was called (tool-name-64)`,
    efforts: route.efforts,
    'reasoning-off':
      'reasoning.enabled=false answered 400 "Reasoning is mandatory for this endpoint and cannot be disabled." (reasoning-off)',
    'forced-tool-choice':
      'with require_parameters, tool_choice required made a prompt that asks for no tool call get_weather (tool-required-plain), and a named get_time was called for a weather question (tool-named-other)',
    'ends-with-assistant':
      'a request ending with an assistant message answered 400 "' +
      prefill +
      '" (ends-with-assistant); two user messages in a row answered 200 (consecutive-user); an empty user message answered 400 "Input must have at least 1 token." (empty-user)',
    'replay-shape':
      'reasoning_details carry reasoning.text summaries and one reasoning.encrypted signature, both format google-gemini-v1; on a tool call the signature carries the call id (default, replay-1, tool-first). The gateway sends the summaries nowhere upstream: the signature alone cost the same input as all the details (replay-encrypted, tool-continuation-encrypted)',
    'replay-binding': `the signature is read whatever the prefix: ${details} input tokens with it against ${bare} without (replay-details, replay-bare), ${prefixed} against ${prefixedBare} with a system message put in front (changed-prefix, changed-prefix-bare), and ${continued} against ${continuedBare} after a tool call (tool-continuation, tool-continuation-bare). A changed signature answered 400 "${signature}" (replay-corrupt); a call without it answered 200. On 2026-12-14 through OpenRouter on gemini-4-neon (tests/fixtures/observations/replay-refusal.json), an altered signature still in base64 answered 400 with the upstream error in the metadata: "Corrupted thought signature." or "Invalid thought signature.", reason INVALID_THOUGHT_SIGNATURE, naming no place`,
    cache: `implicit: a 1440-token prefix read nothing (cache-1 to cache-3); a ${prefix}-token prefix, only appended, read ${second} and ${third} on the next two requests (cachenobp-1 to cachenobp-3); the wire writes no breakpoint. ${route.retention ?? GEMINI_4_RETENTION}`,
    'system-placement': `a system message before the first turn answered with a tool call (tool-first); a system or a developer message after an assistant turn answered 200 and was followed (reminder-system, reminder-developer). On ${REMINDED} (tests/fixtures/observations/reminder-tail.json) a system message after the last reply, the last message of the request, answered 400 "Requests ending with a model turn are not supported": the upstream takes it out of the turns. The same words as a user message in system-reminder tags answered 200 and were followed. So a reminder is a user message in tags, and the instruction a system one`,
    'usage-fields': `usage.prompt_tokens includes prompt_tokens_details.cached_tokens (cachenobp-2); cache_write_tokens, completion_tokens, completion_tokens_details.reasoning_tokens and cost are reported (default); in a stream the usage is in the last frame, one after the frame that carries finish_reason (stream-tool). Cold input calibration compared the visible o200k representation with each sample prompt: the largest residual was ${route.cold} tokens, on ${route.coldSample}. This allowance is omitted after an actual-usage prefix anchor hit`,
  }
}

function record(route: Route): GoogleRecord {
  const name = `google/${route.model}`
  const evidence = `packages/model/pi-ai-google/tests/fixtures/observations/${route.model}.json`
  const notes = notesOf(route)
  const measuredAt = route.measured ?? MEASURED
  const fact = (key: Fact) => ({ measuredAt, evidence, note: notes[key] })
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
      measuredAt: route.measured ?? '2026-12-04',
      evidence: 'packages/model/pi-ai-google/tests/fixtures/observations/output-schema.json',
      note: 'A three-property schema with a prompt that did not ask for JSON, and a schema with every keyword of the subset: both replies were JSON objects that fit the schema.',
    },
  }
  return {
    name,
    revision: route.revision ?? route.body?.revision ?? '3',
    status: 'current',
    route: { provider: 'openrouter', model: name },
    serving: { order: [route.upstream], reports: [route.reports] },
    wire: {
      roles: { instruction: 'system', reminder: 'user' },
      reminderTag: 'system-reminder',
      content: 'compact',
      cache: {
        kind: 'automatic',
        lifetime: route.upstream === 'google-vertex/global' ? '300' : null,
      },
      image: { mediaTypes: ['image/png'], detail: 'auto' },
      fixed: [],
      usageTail: { maxFrames: 2 },
      toolNames: { rule: 'underscore/1', maxLength: 64 },
    },
    parameters: parameters(route.output),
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
        window: { provided: '1048576', upstream: { kind: 'finite', amount: '1048576' } },
        input: null,
        output: { provided: route.output, upstream: { kind: 'finite', amount: route.output } },
      },
      limits: [
        { metric: 'image-bytes', provided: '4194304', upstream: { kind: 'unknown' } },
        { metric: 'image-count', provided: '3600', upstream: { kind: 'finite', amount: '3600' } },
        ...(route.body === undefined
          ? []
          : [
              {
                metric: 'request-bytes' as const,
                provided: route.body.provided,
                upstream: { kind: 'finite' as const, amount: route.body.upstream },
              },
            ]),
      ],
      evidence: `Limits from the fixed ${route.upstream} endpoint directory observed ${measuredAt}: a 1048576-token context and a ${route.output}-token max completion, not filled to measure. A PNG cost about the same at every size measured from 28×28 to 2048×2048, at most ${route.image} tokens (image-*). The 4 MiB image limit is imposed by the adapter. The Gemini image understanding guide (https://ai.google.dev/gemini-api/docs/image-understanding), observed 2026-12-12: at most 3,600 image files per request; not measured through OpenRouter.${route.body === undefined ? '' : ` ${route.body.evidence}`}`,
    },
    rules: {
      reasoning: 'gemini-signature/1',
      usage: 'google-usage/1',
      toolSchema: 'object-root/1',
      check: 'none/1',
    },
    meter: {
      representation: 'google-visible-json/1',
      text: 'o200k-proxy/1',
      coldRequestTokens: route.cold,
      image: { tilePixels: '2048', tokensPerTile: route.image, overheadTokens: '0' },
      tokenizer: O200K_PROXY_TOKENIZER,
    },
    provenance,
  }
}

// Measured on 2026-12-07 with noise PNGs of 3.5 MiB each: four were answered, five were refused.
const AI_STUDIO_BODY = {
  revision: '4',
  upstream: '20000000',
  provided: '19900000',
  evidence:
    'A request body of 19669855 bytes was answered (body-19mb); one of 24587249 bytes answered 413 "Request body exceeds the provider maximum size: 24588992 bytes exceeds the 20000000 byte limit for Google AI Studio" (body-24mb). The gateway counted 1743 bytes more than were sent, so the adapter offers 19900000.',
} as const

const VERTEX_BODY = {
  revision: '4',
  upstream: '31457280',
  provided: '31000000',
  evidence:
    'Measured on 2026-12-07: a request whose images are 31286604 bytes of base64 was answered (body-31.3mb); one with 31588812 bytes answered 413 "Downloaded image content cannot exceed 30MB" (body-31.6mb). The edge is taken as 30 MiB of image content, and the adapter offers 31000000 bytes for the whole request.',
} as const

const ARGON_BODY = {
  ...VERTEX_BODY,
  evidence:
    'Measured on 2027-01-01: a request with 31.3 MB of image data URLs was answered (body-31.3mb); one with 31.6 MB answered 413 "Downloaded image content cannot exceed 30MB" (body-31.6mb). The edge is taken as 30 MiB of image content, and the adapter offers 31000000 bytes for the whole request.',
} as const

const HELIUM_BODY = {
  revision: '1',
  upstream: '31457280',
  provided: '31000000',
  evidence:
    'Measured on 2026-12-19: a request whose nine image data URLs are 31444210 bytes was answered (body-31.3mb); one with 31732342 bytes answered 413 "Downloaded image content cannot exceed 30MB" (body-31.6mb). The edge is taken as 30 MiB of image content, and the adapter offers 31000000 bytes for the whole request.',
} as const

const ACCEPTED =
  'none answered 400 "Reasoning is mandatory for this endpoint and cannot be disabled." (effort-none); minimal, low, medium, high, xhigh and max answered 200 (effort-*)'

export const GOOGLE_RECORDS: readonly GoogleRecord[] = [
  record({
    model: 'gemini-4-argon',
    revision: '5',
    measured: '2027-01-01',
    upstream: 'google-vertex/global',
    reports: 'Google',
    body: ARGON_BODY,
    output: '943718',
    cold: '10',
    coldSample: 'the two-tool input (tools-two)',
    image: '1091',
    efforts: `${ACCEPTED}. On a counting prompt sent four times at each level the median reasoning tokens were 0, 133.5, 817.5, 888 and 840.5 from low to max, and 133 without an effort (effort-hard-*). Vertex lists LOW to HIGH for this model, so xhigh is not offered, and no Gemini 4 level is called max`,
    replay: [370, 90, 381, 101, 160, 160],
    cache: [4160, 2103, 2136],
    refusals: {
      prefill: 'Requests ending with a model turn are not supported.',
      signature: 'Invalid thought signature.',
    },
  }),
  record({
    model: 'gemini-4-carbon',
    revision: '5',
    upstream: 'google-ai-studio',
    reports: 'Google AI Studio',
    body: AI_STUDIO_BODY,
    output: '32768',
    cold: '7',
    coldSample: 'the two-tool input (tools-two)',
    image: '1091',
    efforts: `${ACCEPTED}. Vertex lists LOW to HIGH for this model, so xhigh is not offered, and no Gemini 4 level is called max`,
    replay: [524, 76, 533, 85, 935, 188],
    cache: [4159, 2110, 2135],
  }),
  record({
    model: 'gemini-4-hydrogen',
    revision: '5',
    upstream: 'google-vertex/global',
    body: VERTEX_BODY,
    reports: 'Google',
    output: '943718',
    cold: '7',
    coldSample: 'the two-tool input (tools-two)',
    image: '1091',
    efforts: `${ACCEPTED}. On a counting prompt the reasoning tokens were 454, 675, 294, 2091 and 1733 from low to max, and 295 without an effort (effort-hard-*). No Gemini 4 level is called max, so max is not sent`,
    replay: [252, 73, 261, 82, 455, 191],
    cache: [4159, 2105, 2161],
  }),
  record({
    model: 'gemini-4-neon',
    revision: '5',
    upstream: 'google-vertex/global',
    body: VERTEX_BODY,
    reports: 'Google',
    output: '943718',
    cold: '10',
    coldSample: 'the two-tool input (tools-two)',
    image: '1091',
    efforts: `${ACCEPTED}. No Gemini 4 level is called max, so max is not sent`,
    replay: [282, 73, 291, 82, 619, 191],
    cache: [4162, 2105, 2161],
  }),
  record({
    model: 'gemini-helium',
    upstream: 'google-vertex/global',
    body: HELIUM_BODY,
    reports: 'Google',
    measured: '2026-12-19',
    revision: '2',
    output: '65536',
    cold: '21',
    coldSample: 'the two-tool input the engine wrote (meter-tools-two)',
    image: '1091',
    efforts: `${ACCEPTED}. On a counting prompt sent four times at each level the median reasoning tokens were 322.5, 401.5, 530 and 873 from low to xhigh, 941 at max (three answered) and 708.5 without an effort (effort-hard-*). Vertex lists MINIMAL to XHIGH for this model; xhigh is the highest level offered, and max is not sent`,
    replay: [258, 93, 269, 104, 204, 156],
    cache: [4162, 0, 2154],
    retention:
      'Retention, measured 2026-12-19 on gemini-helium through google-vertex/global (tests/fixtures/observations/cache-retention.json): a 4.8k-token prefix last used 20 seconds after it was written was read whole 1, 3 and 5 minutes later and not 10 or 20 minutes later; the 40-minute chain read nothing at its confirmation, so it measures nothing. A 4k-token prefix written one request before was not read on the second request (cachenobp-2) and was read on the third; the same chain with a cache_control breakpoint read 2107 tokens on its second request (cachebp-2), which of the two made the difference was not measured.',
  }),
]

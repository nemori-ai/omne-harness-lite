import type { RecordProvenance } from '@omne-harness/pi-ai-transport'
import type { ParameterTable } from '@omne-harness/pi-ai-transport/chat-completions'
import { O200K_PROXY_TOKENIZER } from '@omne-harness/pi-ai-transport/family-kit'
import type { XiaomiRecord } from './record.ts'

/** The payload of a reasoning state: one `reasoning.text` detail as the gateway wrote it. */
const REASONING_FORMAT = 'xiaomi-reasoning-text-v1'

const MEASURED = '2026-12-17'

type Route = Readonly<{
  model: string
  upstream: string
  reports: string
  maxOutput: string
  outputSchema: 'fits' | 'ignored' | 'empty-at-limit'
  named: boolean
  lifetime: string
  cold: string
  replay: readonly [number, number, number, number]
  cache: readonly [number, number, number, number, number]
}>

function parameters(route: Route): ParameterTable {
  const schema = route.outputSchema === 'fits'
  return {
    temperature: { support: 'unsupported' },
    'top-p': { support: 'unsupported' },
    'max-output-tokens': {
      support: 'supported',
      default: { kind: 'absent' },
      accept: { max: route.maxOutput },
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
    'output-schema': schema
      ? {
          support: 'supported',
          default: { kind: 'absent' },
          accept: {},
          wire: { field: 'response_format' },
        }
      : { support: 'unsupported' },
  }
}

const OUTPUT_SCHEMA_NOTES: Readonly<Record<Route['outputSchema'], string>> = {
  fits: 'Streamed requests, the prompts not asking for JSON, with a three-property schema and with the nested schema of every accepted keyword: four of four replies parsed as JSON that fit the schema (first 1-2, nested 1-2); a nested run on a harder prompt at high effort also fit (hard-nested).',
  ignored:
    'Streamed requests, the prompts not asking for JSON, with a three-property schema and with the nested schema: four of four replies were JSON objects that did not fit the schema (the model ignored it; first 1-2, nested 1-2); a nested run on a harder prompt at high effort also did not fit (hard-nested).',
  'empty-at-limit':
    'Streamed requests: a three-property schema on an easy prompt fit twice (first 1-2). The nested schema twice (nested 1-2) and the three-property schema on a harder prompt at high effort once (hard-simple) ran to the output limit with empty content; with reasoning off the nested schema fit once (hard-nested-none). The route is recorded unsupported because it does not hold a reply to the schema.',
}

function provenanceFor(route: Route): RecordProvenance {
  const evidence = `packages/model/pi-ai-xiaomi/tests/fixtures/observations/${route.model}.json`
  const [details, bare, prefixed, prefixedBare] = route.replay
  const [firstInput, secondInput, secondRead, thirdInput, thirdRead] = route.cache
  const fact = (note: string) => ({ measuredAt: MEASURED, evidence, note })
  const namedNote = route.named
    ? 'a named get_weather answered 200 and called it (tool-named-strict, tool-named-other-strict)'
    : 'a named function answered 404 "No endpoints found..." (tool-named-strict, tool-named-other-strict)'
  const retentionNote =
    route.model === 'mimo-v2.6-flash-mopd'
      ? 'a 6.8k-token prefix last used 20 seconds after it was written was read whole 1 and 3 minutes later and not 5, 10, 20, 40 or 75 minutes later'
      : route.model === 'mimo-v2.6-pro'
        ? 'a 6.8k-token prefix last used 20 seconds after it was written was read as 6656 cached tokens 1, 3, 5, 10 and 20 minutes later and not 40 or 75 minutes later'
        : 'a 6.8k-token prefix last used 20 seconds after it was written was read whole 1, 3, 5, 10, 20, 40 and 75 minutes later'
  return {
    engine: fact(
      `the generic chat-completions interface; pinned to ${route.reports} (${route.upstream}). A system instruction and one tool answered with reasoning details and a get_weather call (tool-first, stream-tool), and the tool result was answered in text (tool-continuation); a 64-character tool name was called (tool-name-64)`,
    ),
    efforts: fact(
      'effort none, minimal, low, medium, high, xhigh and max each answered 200 (effort-*, effort-hard-*); without an effort the model reasons (default). On a counting prompt, reasoning tokens at high and max show the values are accepted, not that every level is distinct (effort-hard-*). On MOPD the first pass on low, medium, high and xhigh answered 429 (capacity_exhausted) and a second pass answered 200 for every level',
    ),
    'reasoning-off': fact(
      'reasoning.enabled=false answered 200 with zero reasoning tokens (reasoning-off); effort none answered 200 without reasoning details (effort-none). The project convention keeps reasoning none unsupported',
    ),
    'forced-tool-choice': fact(
      'with require_parameters, tool_choice required answered 200 and called get_weather (tool-required-strict), auto answered 200 (tool-auto-strict), and tool_choice none answered 404 "No endpoints found..." (tool-none-strict); ' +
        namedNote +
        '; on prompts asking for a number, required was accepted (200) but flash, pro and ultraspeed replied in text without a tool call (tool-required-arithmetic, tool-required-instruction) while MOPD called get_weather',
    ),
    'ends-with-assistant': fact(
      'a request ending with an assistant message answered 200 (ends-with-assistant); two user messages in a row answered 200 (consecutive-user); an empty user message answered 400 "Input must have at least 1 token." (empty-user)',
    ),
    'replay-shape': fact(
      'reasoning_details items {type reasoning.text, text, format unknown, index 0}, whole in a reply (default) and in pieces in stream deltas (stream-tool); carried back as they came, the request answered 200 (replay-details, replay-2, tool-continuation)',
    ),
    'replay-binding': fact(
      `chat-completions reports no dropped reasoning. Carrying the details back added ${details - bare} input tokens over the same request without them (replay-details ${details}, replay-bare ${bare}), and again with a system message put in front (changed-prefix ${prefixed}, changed-prefix-bare ${prefixedBare}): the reasoning is read whatever the prefix, so no binding is declared. A detail with its text overwritten also answered 200 (replay-corrupt)`,
    ),
    cache: fact(
      `implicit: three requests that only append to a 1414-token prefix reported ${firstInput}, ${secondInput} (read ${secondRead}) and ${thirdInput} (read ${thirdRead}) tokens; the wire writes no breakpoint. Retention, measured 2026-12-17 (tests/fixtures/observations/cache-retention.json): ${retentionNote}`,
    ),
    'system-placement': fact(
      'a system message before the first turn answered with a tool call (tool-first); a reminder sent as system with no user turn (reminder-only-system), before a human user turn (reminder-then-human-user-xml), as XML-wrapped user (reminder-only-user-xml), and after an assistant turn (mid-system) all answered 200; a code name given in a mid-conversation system reminder was repeated back three of three runs on flash and MOPD, two of three on ultraspeed and one of three on pro (reminder-fact-system), while wrapped in a user system-reminder tag it was repeated back three of three on every route (reminder-fact-user-xml): the reminder role is user with the system-reminder tag',
    ),
    'usage-fields': fact(
      `usage.prompt_tokens includes prompt_tokens_details.cached_tokens (cache-2: ${secondInput} with ${secondRead} cached); cache_write_tokens, completion_tokens, completion_tokens_details.reasoning_tokens and cost are reported (default); in a stream the usage is in the last frame, one after the frame that carries finish_reason (stream-tool). Cold input calibration compared the visible o200k representation with every calibration prompt and the released 25-tool request: the largest residual, ${route.cold} tokens, is on the released request (release-tools); the smaller probes were over-counted; this allowance is omitted after an actual-usage prefix anchor hit`,
    ),
    'output-schema': {
      measuredAt: MEASURED,
      evidence: 'packages/model/pi-ai-xiaomi/tests/fixtures/observations/output-schema.json',
      note: OUTPUT_SCHEMA_NOTES[route.outputSchema],
    },
  }
}

function limit(amount: string) {
  return { provided: amount, upstream: { kind: 'finite' as const, amount } }
}

function record(route: Route): XiaomiRecord {
  const name = `xiaomi/${route.model}`
  return {
    name,
    revision: '1',
    status: 'current',
    route: { provider: 'openrouter', model: name },
    serving: { order: [route.upstream], reports: [route.reports] },
    wire: {
      roles: { instruction: 'system', reminder: 'user' },
      reminderTag: 'system-reminder',
      content: 'compact',
      cache: { kind: 'automatic', lifetime: route.lifetime },
      image: { mediaTypes: ['image/png', 'image/jpeg', 'image/webp'], detail: 'auto' },
      fixed: [],
      usageTail: { maxFrames: 2 },
      toolNames: { rule: 'underscore/1', maxLength: 64 },
    },
    parameters: parameters(route),
    extensions: [],
    replay: {
      declaration: {},
      formats: { produces: REASONING_FORMAT, accepts: [REASONING_FORMAT] },
    },
    accepts: { forcedToolChoice: true, namedToolChoice: route.named },
    profile: {
      input: ['text', 'image'],
      output: ['text'],
      context: {
        window: limit('1048576'),
        input: null,
        output: limit(route.maxOutput),
      },
      limits: [{ metric: 'image-bytes', provided: '4194304', upstream: { kind: 'unknown' } }],
      evidence:
        'Limits from the fixed endpoint directory observed 2026-12-17: a 1048576-token context and a ' +
        route.maxOutput +
        '-token max completion, not filled to measure. PNG input was read at 35 sizes from 28×28 to 2048×2048 including thin strips; the charged prompt delta matched exactly one token per 32-pixel tile after scaling the shortest side up to 32 pixels, rounding each side to whole tiles, scaling up to at least 8 tiles, plus 2 framing tokens (image-*). The 4 MiB image limit is imposed by the adapter. PNG, JPEG and WebP inputs were each read correctly through the pinned upstream (tests/fixtures/observations/image-types.json).',
    },
    rules: {
      reasoning: 'xiaomi-reasoning-text/1',
      usage: 'xiaomi-usage/1',
      toolSchema: 'object-root/1',
      check: 'none/1',
    },
    meter: {
      representation: 'xiaomi-visible-json/1',
      text: 'o200k-proxy/1',
      image: 'mimo-dynamic-32/1',
      coldRequestTokens: route.cold,
      tokenizer: O200K_PROXY_TOKENIZER,
    },
    provenance: provenanceFor(route),
  }
}

export const XIAOMI_RECORDS = [
  record({
    model: 'mimo-v2.6-flash',
    upstream: 'Xiaomi',
    reports: 'Xiaomi',
    maxOutput: '131072',
    outputSchema: 'fits',
    named: false,
    lifetime: '4500',
    cold: '2779',
    replay: [74, 46, 82, 54],
    cache: [1414, 1447, 1408, 1477, 1408],
  }),
  record({
    model: 'mimo-v2.6-pro',
    upstream: 'Xiaomi',
    reports: 'Xiaomi',
    maxOutput: '131072',
    outputSchema: 'ignored',
    named: false,
    lifetime: '1200',
    cold: '2934',
    replay: [79, 46, 87, 54],
    cache: [1415, 1450, 1280, 1472, 1280],
  }),
  record({
    model: 'mimo-v2.6-pro-ultraspeed',
    upstream: 'Xiaomi',
    reports: 'Xiaomi',
    maxOutput: '131072',
    outputSchema: 'fits',
    named: false,
    lifetime: '4500',
    cold: '2786',
    replay: [70, 46, 78, 54],
    cache: [1414, 1447, 1408, 1469, 1408],
  }),
  record({
    model: 'mimo-v2.6-flash-mopd',
    upstream: 'Featherless',
    reports: 'Featherless',
    maxOutput: '32768',
    outputSchema: 'empty-at-limit',
    named: true,
    lifetime: '180',
    cold: '2908',
    replay: [80, 46, 88, 54],
    cache: [1414, 1443, 1434, 1477, 1468],
  }),
] as const satisfies readonly XiaomiRecord[]

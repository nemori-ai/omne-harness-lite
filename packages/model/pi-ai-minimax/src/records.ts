import type { RecordFact, RecordProvenance } from '@omne-harness/pi-ai-transport'
import type { ParameterTable } from '@omne-harness/pi-ai-transport/chat-completions'
import { O200K_PROXY_TOKENIZER } from '@omne-harness/pi-ai-transport/family-kit'
import type { MiniMaxRecord } from './record.ts'

/** The payload of a reasoning state: one `reasoning.text` detail as the gateway wrote it. */
const REASONING_FORMAT = 'minimax-reasoning-text-v1'

const PARAMETERS = {
  temperature: { support: 'unsupported' },
  'top-p': { support: 'unsupported' },
  'max-output-tokens': {
    support: 'supported',
    default: { kind: 'absent' },
    accept: { max: '524288' },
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

const MEASURED = '2026-12-04'
const EVIDENCE = 'packages/model/pi-ai-minimax/tests/fixtures/observations/minimax-m4.json'

// Each note names the samples of the observation file that showed the fact.
type Fact = Exclude<RecordFact, 'output-schema' | 'system-placement'>

const NOTES: Readonly<Record<Fact, string>> = {
  engine:
    'the generic chat-completions interface; no dedicated interface serves MiniMax. Pinned to Minimax with require_parameters, a system instruction and one tool answered with reasoning details and a get_weather call (tool-first, stream-tool), and the tool result was answered in text (tool-continuation); a 64-character tool name was called (tool-name-64)',
  efforts:
    'none answered 400 "Reasoning is mandatory for this endpoint and cannot be disabled." (effort-none); minimal, low, medium, high, xhigh and max answered 200 (effort-*). On a counting prompt the reasoning tokens were 93, 80, 59, 62 and 106 from low to max, and 96 without an effort (effort-hard-*): this verifies acceptance of the values, not distinct upstream levels',
  'reasoning-off':
    'reasoning.enabled=false answered 400 "Reasoning is mandatory for this endpoint and cannot be disabled." (reasoning-off)',
  'forced-tool-choice':
    'with require_parameters, tool_choice required and a named function each answered 404 "No endpoints found that support the provided \'tool_choice\' value." (tool-required-plain, tool-named-other); auto and none answered 200 (tool-auto-strict, tool-none-strict)',
  'ends-with-assistant':
    'a request ending with an assistant message answered 200 (ends-with-assistant); two user messages in a row answered 200 (consecutive-user); an empty user message answered 400 "Input must have at least 1 token." (empty-user)',
  'replay-shape':
    'reasoning_details items {type reasoning.text, text, format unknown, index 0}, whole in a reply (default) and in pieces in stream deltas (stream-tool); carried back as they came, the request answered 200 (replay-details, tool-continuation)',
  'replay-binding':
    'chat-completions reports no dropped reasoning. Carrying the details back added 30 input tokens over the same request without them (replay-details 268, replay-bare 238), and again with a system message put in front (changed-prefix 266, changed-prefix-bare 236): the reasoning is read whatever the prefix, so no binding is declared. A detail with its text overwritten also answered 200 (replay-corrupt)',
  cache:
    'implicit: three requests that only append to a 1577-token prefix read 128, 1576 and 1628 tokens from the cache with no breakpoint (cache-1 to cache-3); the wire writes no breakpoint. Retention, measured 2026-12-10 on minimax-m4 through minimax (tests/fixtures/observations/cache-retention.json): a 5k-token prefix last used 20 seconds after it was written was read whole 1, 3, 5 and 10 minutes later and not 20, 40 or 75 minutes later.',
  'usage-fields':
    'usage.prompt_tokens includes prompt_tokens_details.cached_tokens (cache-2: 1599 with 1576 cached); cache_write_tokens, completion_tokens, completion_tokens_details.reasoning_tokens and cost are reported (default); in a stream the usage is in the last frame, one after the frame that carries finish_reason (stream-tool). Cold input calibration compared the visible o200k representation with each sample prompt: the largest residual was 372 tokens, on the two-tool input (tools-two), and each tool beyond the first added 22. This allowance is omitted after an actual-usage prefix anchor hit',
}

function provenance(): RecordProvenance {
  const fact = (key: Fact) => ({ measuredAt: MEASURED, evidence: EVIDENCE, note: NOTES[key] })
  return {
    engine: fact('engine'),
    efforts: fact('efforts'),
    'reasoning-off': fact('reasoning-off'),
    'forced-tool-choice': fact('forced-tool-choice'),
    'ends-with-assistant': fact('ends-with-assistant'),
    'replay-shape': fact('replay-shape'),
    'replay-binding': fact('replay-binding'),
    cache: fact('cache'),
    'system-placement': {
      measuredAt: '2026-12-10',
      evidence: 'packages/model/pi-ai-minimax/tests/fixtures/observations/system-reminder.json',
      note: 'A leading system instruction plus a reminder sent as system with no user turn failed in-band with 400 "Minimax midstream error: invalid params, chat content is empty" (reminder-only-system). Wrapping system_reminder text in <system-reminder> and sending it as user answered 200 on a reminder-only opening (reminder-only-user-xml), before a human user turn without confusing the two (reminder-then-human-user-xml), and after a tool result (reminder-after-tool-user-xml).',
    },
    'usage-fields': fact('usage-fields'),
    'output-schema': {
      measuredAt: MEASURED,
      evidence: 'packages/model/pi-ai-minimax/tests/fixtures/observations/output-schema.json',
      note: 'A three-property schema with a plain prompt, and a schema with every keyword of the subset: the gateway answered 404 both times, no endpoint of the pinned upstream takes the parameter.',
    },
  }
}

const NAME = 'minimax/minimax-m4'

export const MINIMAX_RECORDS = [
  {
    name: NAME,
    revision: '4',
    status: 'current',
    route: { provider: 'openrouter', model: NAME },
    serving: { order: ['minimax'], reports: ['Minimax'] },
    wire: {
      roles: { instruction: 'system', reminder: 'user' },
      reminderTag: 'system-reminder',
      content: 'compact',
      cache: { kind: 'automatic', lifetime: '600' },
      image: { mediaTypes: ['image/png'], detail: 'auto' },
      fixed: [],
      usageTail: { maxFrames: 2 },
      toolNames: { rule: 'underscore/1', maxLength: 64 },
    },
    parameters: PARAMETERS,
    extensions: [],
    replay: {
      declaration: {},
      formats: { produces: REASONING_FORMAT, accepts: [REASONING_FORMAT] },
    },
    accepts: { forcedToolChoice: false, namedToolChoice: false },
    profile: {
      input: ['text', 'image'],
      output: ['text'],
      context: {
        window: { provided: '1000000', upstream: { kind: 'finite', amount: '1000000' } },
        input: null,
        output: { provided: '524288', upstream: { kind: 'finite', amount: '524288' } },
      },
      limits: [{ metric: 'image-bytes', provided: '4194304', upstream: { kind: 'unknown' } }],
      evidence:
        'Limits from the fixed endpoint directory observed 2026-12-04: a 1000000-token context and a 524288-token max completion, not filled to measure. PNG input was read at twelve sizes from 28×28 to 2048×2048 and charged one token per 28×28 tile plus 2, with a floor of 6×6 tiles (image-*). An oblong image with a side under 168 pixels is scaled up further and costs more than that: 140×28 cost 182 tokens (image-140x28). The 4 MiB image limit is imposed by the adapter.',
    },
    rules: {
      reasoning: 'minimax-reasoning-text/1',
      usage: 'minimax-usage/1',
      toolSchema: 'object-root/1',
      check: 'none/1',
    },
    meter: {
      representation: 'minimax-visible-json/1',
      text: 'o200k-proxy/1',
      coldRequestTokens: '372',
      tokenizer: O200K_PROXY_TOKENIZER,
    },
    provenance: provenance(),
  },
] as const satisfies readonly MiniMaxRecord[]

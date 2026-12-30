import type { RecordProvenance } from '@omne-harness/pi-ai-transport'
import type { ParameterTable } from '@omne-harness/pi-ai-transport/chat-completions'
import { O200K_PROXY_TOKENIZER } from '@omne-harness/pi-ai-transport/family-kit'
import type { KimiRecord } from './record.ts'

/** The payload of a reasoning state: one `reasoning.text` detail as the gateway wrote it. */
export const KIMI_REASONING_FORMAT = 'kimi-reasoning-text-v1'

function parameters(maxOutput: string, xhigh: boolean): ParameterTable {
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
        ...(xhigh ? { xhigh: { field: 'reasoning.effort', value: 'xhigh' } } : {}),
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
  }
}

type Route = Readonly<{
  model: string
  tag: string
  window: string
  maxOutput: string
  required: boolean
  named: boolean
  reasoningOff: string
  xhigh?: true
  /** A route measured apart from the first three: its revision, the day, and what differs from the notes below. */
  later?: Readonly<{
    revision: string
    day: string
    notes: Partial<Record<keyof RecordProvenance, string>>
  }>
}>

function provenanceOf(route: Route): RecordProvenance {
  const evidence = 'packages/model/pi-ai-kimi/tests/fixtures/observations/' + route.model + '.json'
  const { later } = route
  const fact = (note: string) => ({ measuredAt: later?.day ?? '2026-11-23', evidence, note })
  const first: RecordProvenance = {
    engine: fact(
      'The pinned Chat Completions route answered a text prompt, identified the synthetic image, emitted read_ticket, and answered with the value supplied in its tool result.',
    ),
    efforts: fact(
      'The low, medium, high and max requests each returned a completion and reported usage. This verifies acceptance of the fields, not distinct upstream effort levels.',
    ),
    'reasoning-off': fact(route.reasoningOff),
    'forced-tool-choice': fact(
      'The tool-required and tool-named exchanges were measured separately. The tool exchange used ordinary automatic selection.',
    ),
    'ends-with-assistant': fact(
      'See the independent assistant-last input probe and its outcome where measured.',
    ),
    'replay-shape': fact(
      'The default SSE response carried indexed reasoning.text details. The tool-result request returned the complete detail plus the original call ID.',
    ),
    'replay-binding': fact(
      'Changing the system prefix and resending the detail allowed a reply. Upstream consumption of each detail is unobservable on this interface.',
    ),
    cache: fact(
      'The cache-1 prompt was extended twice. Both continuations reported 3584 cached input tokens.' +
        ' Retention, measured 2026-12-10 on kimi-k2.7-code through moonshotai (tests/fixtures/observations/cache-retention.json): a 4.6k-token prefix last used 20 seconds after it was written was read whole 1, 3 and 5 minutes later and not 10 minutes later. Another tag was not measured.',
    ),
    'system-placement': fact(
      'The initial system instructions and user message produced a tool call. Neither an explicit cache control block nor a provider-specific credential was required.',
    ),
    'usage-fields': fact(
      'The terminal stream reports prompt_tokens, completion_tokens, cost, cached_tokens, cache_write_tokens, and reasoning_tokens.' +
        (route.model === 'kimi-k2.7-code'
          ? ''
          : ' Cold input calibration compared the visible o200k representation with each recorded prompt: the largest non-reasoning residual was 115 tokens on this route’s tool-required input. This sample-bound allowance is omitted after an actual-usage prefix anchor hit.'),
    ),
    'output-schema': {
      measuredAt: later?.day ?? '2026-12-04',
      evidence: 'packages/model/pi-ai-kimi/tests/fixtures/observations/output-schema.json',
      note: 'One request with a three-property schema and a prompt that did not ask for JSON: the reply was a JSON object that fits the schema.',
    },
  }
  return {
    ...first,
    ...Object.fromEntries(
      Object.entries(later?.notes ?? {}).map(([name, note]) => [name, fact(note)]),
    ),
  }
}

function record(route: Route): KimiRecord {
  const name = 'moonshotai/' + route.model
  const { later } = route
  const limit = (amount: string) => ({
    provided: amount,
    upstream: { kind: 'finite' as const, amount },
  })
  return {
    name,
    revision: later?.revision ?? (route.model === 'kimi-k2.7-code' ? '4' : '5'),
    status: 'current',
    route: { provider: 'openrouter', model: name },
    serving: { order: [route.tag], reports: ['Moonshot AI'] },
    wire: {
      roles: { instruction: 'system', reminder: 'user' },
      content: 'compact',
      cache: { kind: 'automatic', lifetime: route.tag === 'moonshotai' ? '300' : null },
      image: { mediaTypes: ['image/png'], detail: 'auto' },
      fixed: [],
      usageTail: { maxFrames: 2 },
      toolNames: { rule: 'underscore/1', maxLength: 64 },
    },
    parameters: parameters(route.maxOutput, route.xhigh === true),
    extensions: [],
    replay: {
      declaration: {},
      formats: { produces: KIMI_REASONING_FORMAT, accepts: [KIMI_REASONING_FORMAT] },
    },
    accepts: { forcedToolChoice: route.required, namedToolChoice: route.named },
    profile: {
      input: ['text', 'image'],
      output: ['text'],
      context: { window: limit(route.window), input: null, output: limit(route.maxOutput) },
      limits: [
        { metric: 'image-bytes', provided: '4194304', upstream: { kind: 'unknown' } },
        {
          metric: 'request-bytes',
          provided: '31000000',
          upstream: { kind: 'finite', amount: '31457280' },
        },
      ],
      evidence:
        'Limits from the fixed endpoint directory. The PNG transport and image-token estimate were sampled independently at five image sizes. The 4 MiB limit is imposed by the adapter. Measured on 2026-12-07: a request whose images are 31286604 bytes of base64 was answered (body-31.3mb); one with 31588812 bytes answered 413 "Downloaded image content cannot exceed 30MB" (body-31.6mb). The edge is taken as 30 MiB of image content, and the adapter offers 31000000 bytes for the whole request.',
    },
    rules: {
      reasoning: 'kimi-reasoning-text/1',
      usage: 'kimi-usage/1',
      toolSchema: 'object-root/1',
      check: 'none/1',
    },
    meter: {
      representation: 'kimi-visible-json/1',
      text: 'o200k-proxy/1',
      ...(route.model === 'kimi-k2.7-code' ? {} : { coldRequestTokens: '115' }),
      tokenizer: O200K_PROXY_TOKENIZER,
    },
    provenance: provenanceOf(route),
  }
}

export const KIMI_RECORDS: readonly [KimiRecord, KimiRecord, KimiRecord, KimiRecord] = [
  record({
    model: 'kimi-k3.2-flash',
    tag: 'moonshotai',
    window: '1048576',
    maxOutput: '943718',
    required: true,
    named: false,
    xhigh: true,
    reasoningOff:
      'The gateway rejected reasoning.enabled=false and effort none with HTTP 400: reasoning is mandatory.',
    later: {
      revision: '1',
      day: '2026-12-30',
      notes: {
        engine:
          'The pinned Chat Completions route answered a text prompt, named the two colors of a synthetic image at four sizes, and called get_weather.',
        efforts:
          'One counting question, three requests at each effort. Mean reasoning tokens: low 314, medium 475, high 818, xhigh 921, max 1790. high and xhigh overlap in so few requests.',
        'forced-tool-choice':
          'tool_choice required was answered with a call. A named function was answered 404: the route has no endpoint that takes it.',
        'ends-with-assistant': 'A request that ends with an assistant message was answered.',
        'replay-shape':
          'The response carried reasoning_details of type reasoning.text with format unknown. The next request returned the detail whole and was answered.',
        'replay-binding': 'Not measured on this route.',
        cache:
          'One prefix extended twice: 0, 1280 and 1536 cached tokens of 1486, 1594 and 1683. How long an entry is kept was not measured on this route; the lifetime is the one measured on 2026-12-10 for kimi-k2.7-code at the same upstream.',
        'system-placement':
          'The captured request (tests/fixtures/records) places the instruction as a system message and was answered.',
        'usage-fields':
          'The usage reports prompt_tokens, completion_tokens, cost, cached_tokens, cache_write_tokens and reasoning_tokens. The short prompt that kimi-k3 counted as 97 tokens was counted as 97 here, so its cold allowance of 115 is kept.',
      },
    },
  }),
  record({
    model: 'kimi-k3.1-pro',
    tag: 'moonshotai/mxfp4',
    window: '1048576',
    maxOutput: '943718',
    required: true,
    named: false,
    reasoningOff:
      'With reasoning.enabled=false the gateway returned 200 and reported zero reasoning tokens.',
  }),
  record({
    model: 'kimi-k3',
    tag: 'moonshotai',
    window: '1048576',
    maxOutput: '943718',
    required: true,
    named: true,
    reasoningOff:
      'With reasoning.enabled=false the gateway returned 200 and reported zero reasoning tokens.',
  }),
  record({
    model: 'kimi-k2.7-code',
    tag: 'moonshotai',
    window: '262144',
    maxOutput: '235929',
    required: false,
    named: false,
    reasoningOff:
      'The gateway rejected reasoning.enabled=false with HTTP 400, indicating reasoning is mandatory.',
  }),
]

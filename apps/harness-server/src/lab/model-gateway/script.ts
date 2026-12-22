import { z } from 'zod'
import type { CacheUsage } from './cache.ts'
import type { ChatFrame } from './chat-frames.ts'
import type { GatewayAnswer, GatewayScript } from './gateway.ts'

const words = z.array(z.string().min(1)).default([])
const when = z.strictObject({ has: words, lacks: words, effort: z.string().min(1).optional() })
const call = z.strictObject({
  id: z.string().min(1),
  tool: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()),
})
const generated = z.strictObject({
  seed: z.number().int().min(0),
  bytes: z
    .number()
    .int()
    .min(1)
    .max(8 * 1024 * 1024),
})
const answer = {
  say: z.string().min(1).optional(),
  text: generated.optional(),
  call: z.array(call).min(1).optional(),
  reasoning: generated.optional(),
}
type Answer = Readonly<{
  say?: string | undefined
  text?: z.infer<typeof generated> | undefined
  call?: readonly z.infer<typeof call>[] | undefined
  reasoning?: z.infer<typeof generated> | undefined
}>
const ANSWERS =
  'a step says a sentence (say) or generated text (text), calls tools (call), or says and then calls; it does not both say and generate'
const answers = (given: Answer): boolean =>
  (given.say === undefined || given.text === undefined) &&
  (given.say !== undefined || given.text !== undefined || given.call !== undefined)
const REFUSES = 'a step that refuses answers nothing else'
const step = z
  .strictObject({
    when,
    ...answer,
    captures: z.record(z.string().regex(/^\w+$/u), z.string().min(1)).optional(),
    refuse: z.literal('reasoning').optional(),
    delayMs: z.number().int().min(0).max(60_000).optional(),
  })
  .refine(given => given.refuse !== undefined || answers(given), ANSWERS)
  .refine(
    given =>
      given.refuse === undefined ||
      [given.say, given.text, given.call, given.reasoning].every(each => each === undefined),
    REFUSES,
  )
const MARK = /^[A-Za-z0-9_]+$/u
const follow = z
  .strictObject({
    prefix: z.string().regex(MARK),
    after: z.record(z.string(), z.strictObject(answer).refine(answers, ANSWERS)),
  })
  .refine(
    given =>
      Object.keys(given.after).every(mark => mark.startsWith(given.prefix) && MARK.test(mark)),
    'every mark of follow begins with its prefix and holds letters, digits and underscores only',
  )
const judging = z.strictObject({
  when,
  criterion: z.string().min(1),
  rule: z.string().min(1).default('kept'),
  exit: z.number().min(0).max(1).default(0.01),
})
const script = z
  .strictObject({
    steps: z.array(step),
    follow: follow.optional(),
    judgings: z.array(judging).default([]),
    provider: z.array(when).default([]),
    reports: z.string().min(1).optional(),
    usage: z.boolean().default(false),
    cache: z.boolean().default(false),
  })
  .refine(given => given.usage || !given.cache, 'a script that simulates the cache reports usage')

/** What the agent answers at each step, and what the judge says of a goal: the first entry that fits a request answers it. */
export type ModelScript = z.infer<typeof script>
type When = z.infer<typeof when>
type Judging = z.infer<typeof judging>
type Follow = NonNullable<ModelScript['follow']>

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('model script: the file is not JSON')
  }
}

export function parseModelScript(text: string): ModelScript {
  const parsed = script.safeParse(jsonOf(text))
  if (parsed.success) return parsed.data
  throw new Error(`model script: ${z.prettifyError(parsed.error)}`)
}

type Arrived = Readonly<Pick<Parameters<GatewayScript>[0], 'asked' | 'posted' | 'rawBody'>>

const wordsOf = ({ asked, posted, rawBody }: Arrived): string =>
  posted === null ? asked.transcript : rawBody

function fits(rule: When, request: Arrived): boolean {
  const words = wordsOf(request)
  return (
    (rule.effort === undefined || rule.effort === request.asked.effort) &&
    rule.has.every(word => words.includes(word)) &&
    !rule.lacks.some(word => words.includes(word))
  )
}

const NO_STEP = 'model script: no step fits this request'
const SURE = 0.97

function stream(frames: readonly object[]): GatewayAnswer {
  const body = frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('')
  return { status: 200, contentType: 'text/event-stream', body: `${body}data: [DONE]\n\n` }
}

const WORDS = [
  'amber',
  'basin',
  'cedar',
  'delta',
  'ember',
  'fjord',
  'grove',
  'haven',
  'inlet',
  'jetty',
  'knoll',
  'ledge',
  'marsh',
  'north',
  'oasis',
  'plain',
  'quay',
  'ridge',
  'shore',
  'tarn',
  'upland',
  'vale',
  'weir',
  'yard',
]

export function generatedText(seed: number, bytes: number): string {
  let state = (seed * 2654435761 + 1) >>> 0
  let text = ''
  while (text.length < bytes) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    text += `${WORDS[state % WORDS.length] ?? 'plain'} `
  }
  return `${text.slice(0, bytes - 1)}.`
}

const reasoningOf = (found: Answer | undefined): object[] =>
  found?.reasoning === undefined
    ? []
    : [
        {
          reasoning_details: [
            {
              type: 'reasoning.encrypted',
              id: `rs_lab_${String(found.reasoning.seed)}`,
              index: 0,
              format: 'openai-responses-v1',
              data: generatedText(found.reasoning.seed, found.reasoning.bytes),
            },
          ],
        },
      ]

const tokens = (text: string): number => Math.ceil(Buffer.byteLength(text) / 4)

const NOTHING_CACHED = { cached_tokens: 0, cache_write_tokens: 0 }

// What an upstream sends last: how much it read and wrote. The script counts four bytes to a token.
function usageFrame(counted: Counted, said: string, found: Answer | undefined): ChatFrame {
  const reasoning =
    found?.reasoning === undefined
      ? 0
      : tokens(generatedText(found.reasoning.seed, found.reasoning.bytes))
  const { cached } = counted
  return {
    choices: [],
    usage: {
      prompt_tokens: cached?.prompt ?? tokens(counted.sent),
      prompt_tokens_details:
        cached === undefined
          ? NOTHING_CACHED
          : { cached_tokens: cached.read, cache_write_tokens: cached.written },
      completion_tokens: tokens(said) + reasoning,
      completion_tokens_details: { reasoning_tokens: reasoning },
      cost: 0,
    },
  }
}

function spokenBy(found: Answer | undefined): string | undefined {
  if (found === undefined) return NO_STEP
  return found.text === undefined ? found.say : generatedText(found.text.seed, found.text.bytes)
}

type Counted = Readonly<{ sent: string; cached?: CacheUsage | undefined }>

function chatAnswer(
  found: Answer | undefined,
  model: string,
  counted: Counted | null,
  reports: string | undefined,
): GatewayAnswer {
  const provider = reports ?? (model.startsWith('anthropic/') ? 'Anthropic' : 'OpenAI')
  const serving = { model, provider }
  const framed = (delta: object) => ({ ...serving, choices: [{ delta }] })
  const content = spokenBy(found)
  const calls = (found?.call ?? []).map((made, index) => ({
    index,
    id: made.id,
    type: 'function',
    function: { name: made.tool, arguments: JSON.stringify(made.arguments) },
  }))
  const said = `${content ?? ''}${calls.map(made => made.function.arguments).join('')}`
  return stream([
    ...reasoningOf(found).map(framed),
    ...(content === undefined ? [] : [framed({ content })]),
    ...(calls.length === 0 ? [] : [framed({ tool_calls: calls })]),
    { choices: [{ delta: {}, finish_reason: calls.length === 0 ? 'stop' : 'tool_calls' }] },
    ...(counted === null ? [] : [usageFrame(counted, said, found)]),
  ])
}

type Question = Readonly<{ type?: string; criteria?: Readonly<Record<string, unknown>> }>
type Decision = Readonly<{ model?: string; questions: Readonly<Record<string, Question>> }>

/** A criterion can be asked as a yes or no ("is this pass to be trusted"): the script's word for criteria answers it. */
function judged(name: string, question: Question, said: Judging): object {
  const trusted = said.criterion === 'holds' ? SURE : 1 - SURE
  if (question.type !== 'choice')
    return { type: 'noul', noul: name.startsWith('A') ? trusted : said.exit }
  const options = question.criteria ?? {}
  const choice = 'holds' in options ? said.criterion : 'kept' in options ? said.rule : 'none'
  return { type: 'choice', choice, probabilities: { [choice]: SURE } }
}

function decisionAnswer(found: Judging | undefined, asked: Decision): GatewayAnswer {
  const answers =
    found === undefined
      ? {}
      : Object.fromEntries(
          Object.entries(asked.questions).map(([name, question]) => [
            name,
            judged(name, question, found),
          ]),
        )
  const usage = { input_tokens: 120, output_tokens: 8, cost: 0 }
  const body = { model: asked.model ?? 'm', provider: 'OpenAI', answers, usage }
  return { status: 200, contentType: 'application/json', body: JSON.stringify(body) }
}

const decisionOf = ({ posted }: Arrived): Decision | null =>
  posted !== null && 'questions' in posted ? (posted as Decision) : null

export const PROVIDER_ORIGIN = 'https://openrouter.ai'
const DECISIONS_PATH = '/api/alpha/decisions'

/** Where the provider takes a request the script leaves to it (`provider`: the first rule that fits); null when the script answers it. */
export function providerUrlOf(
  given: ModelScript,
  request: Parameters<GatewayScript>[0],
  origin = PROVIDER_ORIGIN,
): string | null {
  if (!given.provider.some(rule => fits(rule, request))) return null
  const path = decisionOf(request) === null ? request.spoken : DECISIONS_PATH
  return `${origin}${path}`
}

/** What a step of the script says beyond an answer: only a step of `steps` refuses or answers late. */
type Said = Answer &
  Readonly<{
    refuse?: 'reasoning' | undefined
    delayMs?: number | undefined
    captures?: Readonly<Record<string, string>> | undefined
  }>
type Fitting = Readonly<{ index: number; answer: Said }>
const tables = new WeakMap<Follow, ReadonlyMap<string, Fitting>>()

function tableOf(given: Follow): ReadonlyMap<string, Fitting> {
  const known = tables.get(given)
  if (known !== undefined) return known
  const table = new Map(
    Object.entries(given.after).map(([mark, entry], index) => [mark, { index, answer: entry }]),
  )
  tables.set(given, table)
  return table
}

const inMark = (code: number): boolean =>
  (code >= 48 && code <= 57) ||
  (code >= 65 && code <= 90) ||
  (code >= 97 && code <= 122) ||
  code === 95

function followed(given: Follow, transcript: string): Fitting | undefined {
  const table = tableOf(given)
  let at = transcript.lastIndexOf(given.prefix)
  while (at >= 0) {
    let end = at + given.prefix.length
    while (end < transcript.length && inMark(transcript.charCodeAt(end))) end += 1
    const found = table.get(transcript.slice(at, end))
    if (found !== undefined) return found
    at = at === 0 ? -1 : transcript.lastIndexOf(given.prefix, at - 1)
  }
  return undefined
}

const REASONING_REFUSED: GatewayAnswer = {
  status: 400,
  contentType: 'application/json',
  body: JSON.stringify({
    type: 'error',
    error: {
      type: 'invalid_request_error',
      message: 'messages.1.content.0: Invalid `signature` in `thinking` block',
    },
  }),
}

function captured(said: Said, transcript: string): Said {
  if (said.captures === undefined || said.call === undefined) return said
  const values = new Map(
    Object.entries(said.captures).map(([name, source]) => [
      name,
      [...transcript.matchAll(new RegExp(source, 'gu'))].at(-1)?.[1],
    ]),
  )
  const fill = (value: unknown): unknown => {
    if (typeof value === 'string')
      return value.replace(/\{\{(\w+)\}\}/gu, (mark, name: string) => values.get(name) ?? mark)
    if (Array.isArray(value)) return value.map(fill)
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, fill(each)]))
  }
  return {
    ...said,
    call: said.call.map(each => ({
      ...each,
      arguments: fill(each.arguments) as typeof each.arguments,
    })),
  }
}

function fitting(given: ModelScript, request: Arrived): Fitting | undefined {
  const carries = request.asked.said.some(each => each.carried.length > 0)
  const at = given.steps.findIndex(
    rule => fits(rule.when, request) && (rule.refuse === undefined || carries),
  )
  const rule = given.steps[at]
  if (rule !== undefined) return { index: at, answer: rule }
  const found =
    given.follow === undefined ? undefined : followed(given.follow, request.asked.transcript)
  return found === undefined
    ? undefined
    : { index: given.steps.length + found.index, answer: found.answer }
}

export function answeredBy(
  given: ModelScript,
  request: Parameters<GatewayScript>[0],
  cached?: (delayMs: number) => CacheUsage | undefined,
): Readonly<{ step: number | null; answer: GatewayAnswer; delayMs: number }> {
  const decision = decisionOf(request)
  if (decision !== null) {
    const judged = given.judgings.find(rule => fits(rule.when, request))
    return { step: null, answer: decisionAnswer(judged, decision), delayMs: 0 }
  }
  const found = fitting(given, request)
  if (found?.answer.refuse !== undefined)
    return { step: found.index, answer: REASONING_REFUSED, delayMs: 0 }
  const said = found === undefined ? undefined : captured(found.answer, request.asked.transcript)
  const delayMs = said?.delayMs ?? 0
  const { model } = request.asked
  const counted = given.usage ? { sent: request.rawBody, cached: cached?.(delayMs) } : null
  return {
    step: found?.index ?? null,
    answer: chatAnswer(said, model, counted, given.reports),
    delayMs,
  }
}

export const fittingStep = (
  given: ModelScript,
  request: Parameters<GatewayScript>[0],
): number | null => answeredBy(given, request).step

export const scriptedAnswer = (
  given: ModelScript,
  request: Parameters<GatewayScript>[0],
): GatewayAnswer => answeredBy(given, request).answer

type Operation = Readonly<{
  kind: 'replace'
  id: string
  config: Readonly<Record<string, unknown>>
}>
type Layer = Readonly<{ ops: readonly Operation[] }>

const SENDING_ROW = 'model-records'

function sendingRow<L extends Layer>(layer: L, what: string) {
  const row = layer.ops.find(op => op.id === SENDING_ROW)
  const sendStage = row?.config['sendStage'] as Readonly<Record<string, unknown>> | undefined
  if (row === undefined || sendStage === undefined)
    throw new Error(`${what}: the operator layer has no send stage in ${SENDING_ROW}`)
  return { row, sendStage }
}

const withSendStage = <L extends Layer>(layer: L, row: Operation, sendStage: object): L => ({
  ...layer,
  ops: layer.ops.map(op => (op === row ? { ...op, config: { ...row.config, sendStage } } : op)),
})

/** The operator layer with every endpoint of the release provider pointed at the gateway. */
export function withModelRoute<L extends Layer>(
  layer: L,
  url: string,
  extraEndpoints: Readonly<Record<string, string>> = {},
): L {
  const { row, sendStage } = sendingRow(layer, 'model script')
  return withSendStage(layer, row, {
    ...sendStage,
    endpoints: { ...extraEndpoints, openrouter: url },
  })
}

export function withRequestBytes<L extends Layer>(layer: L, bytes: string): L {
  if (!/^[1-9][0-9]*$/u.test(bytes))
    throw new Error(`request bytes: ${bytes} is not a whole number of bytes above 0`)
  const { row, sendStage } = sendingRow(layer, 'request bytes')
  const limits = sendStage['transportLimits'] as Readonly<Record<string, unknown>> | undefined
  return withSendStage(layer, row, {
    ...sendStage,
    transportLimits: { ...limits, maxRequestBytes: Number(bytes) },
  })
}

export function withWarmFirstWait<L extends Layer>(layer: L, ms: string): L {
  if (!/^(0|[1-9][0-9]*)$/u.test(ms))
    throw new Error(`warm first wait: ${ms} is not a whole number of milliseconds`)
  const { row, sendStage } = sendingRow(layer, 'warm first wait')
  const { warmFirst: _taken, ...rest } = sendStage
  return withSendStage(
    layer,
    row,
    ms === '0' ? rest : { ...rest, warmFirst: { waitMs: Number(ms) } },
  )
}

const CONTEXT_ROW = 'request-context'

export function withReloadShare<L extends Layer>(layer: L, percent: string): L {
  if (!/^(100|[1-9]?[0-9])$/u.test(percent))
    throw new Error(`compaction before reload: ${percent} is not a whole percent from 0 to 100`)
  if (!layer.ops.some(op => op.id === CONTEXT_ROW))
    throw new Error(`compaction before reload: the operator layer has no ${CONTEXT_ROW} row`)
  return {
    ...layer,
    ops: layer.ops.map(op =>
      op.id === CONTEXT_ROW
        ? { ...op, config: { ...op.config, compactionReloadPercent: percent } }
        : op,
    ),
  }
}

const PROFILES_ROW = 'model-profiles'
const HOST_ROW = 'model-host'

export function withKeepAlive<L extends Layer>(
  layer: L,
  patch: Readonly<{ marginMs?: number; most?: number }>,
): L {
  for (const [name, value] of Object.entries(patch))
    if (!Number.isSafeInteger(value) || value < 0)
      throw new Error(`keep-alive: ${name} ${String(value)} is no whole count`)
  const row = layer.ops.find(op => op.id === HOST_ROW)
  const runtime = row?.config['runtime'] as Readonly<Record<string, unknown>> | undefined
  if (row === undefined || runtime === undefined)
    throw new Error(`keep-alive: the operator layer has no runtime in ${HOST_ROW}`)
  const kept = runtime['keepAlive'] as Readonly<Record<string, unknown>> | undefined
  if (kept === undefined) throw new Error(`keep-alive: ${HOST_ROW} keeps no chain warm`)
  return {
    ...layer,
    ops: layer.ops.map(op =>
      op === row
        ? {
            ...op,
            config: { ...row.config, runtime: { ...runtime, keepAlive: { ...kept, ...patch } } },
          }
        : op,
    ),
  }
}

export function withCompactionTrigger<L extends Layer>(layer: L, percent: string): L {
  if (!/^(100|[1-9][0-9]?)$/u.test(percent))
    throw new Error(`compaction trigger: ${percent} is not a whole percent from 1 to 100`)
  const { row, sendStage } = sendingRow(layer, 'compaction trigger')
  const profiles = sendStage['profiles'] as Readonly<Record<string, unknown>> | undefined
  const sending = withSendStage(layer, row, {
    ...sendStage,
    profiles: { ...profiles, compactionTriggerPercent: percent },
  })
  if (!sending.ops.some(op => op.id === PROFILES_ROW))
    throw new Error(`compaction trigger: the operator layer has no ${PROFILES_ROW} row`)
  return {
    ...sending,
    ops: sending.ops.map(op =>
      op.id === PROFILES_ROW
        ? { ...op, config: { ...op.config, compactionTriggerPercent: percent } }
        : op,
    ),
  }
}

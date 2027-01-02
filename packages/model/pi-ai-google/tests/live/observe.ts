// Sends the fact cases of one Gemini route through a local forwarder that adds the credential and
// writes tests/fixtures/observations/<model>.json; bodies are kept in --out. Run from this package:
//   node --experimental-strip-types tests/live/observe.ts <origin> <model> <upstream> --out <dir>
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

type Json = Record<string, unknown>
type Sample = Json & { status: number }

const [origin, model, upstream, ...rest] = process.argv.slice(2)
if (origin === undefined || model === undefined || upstream === undefined)
  throw new Error('usage: observe.ts <origin> <model> <upstream> --out <dir> [--only <prefix>]...')
const out = rest[rest.indexOf('--out') + 1] ?? `observe-${Date.now()}`
const only = rest.flatMap((flag, index) => (flag === '--only' ? [rest[index + 1] ?? ''] : []))
mkdirSync(out, { recursive: true })

const ASK = 'Reply with the single word: ok'
const WEATHER = 'What is the weather in Oslo? Use the tool.'
const THINK = 'Which of Oslo and Lima is further north? Answer in one sentence.'
const HARD =
  'How many positive integers below 1000 are divisible by 3 or by 7 but not by both? Answer with the number only.'
const SYSTEM = 'Answer briefly. Call tools one at a time.'
const SENTENCE = 'The quick brown fox jumps over the lazy dog near the quiet river bank at dawn. '
const PARAMETERS = {
  type: 'object',
  properties: { city: { type: 'string' } },
  required: ['city'],
  additionalProperties: false,
}
const tool = (name: string, description: string) => ({
  type: 'function',
  function: { name, description, parameters: PARAMETERS },
})
const WEATHER_TOOL = tool('get_weather', 'Read the current weather of one city.')
const TIME_TOOL = tool('get_time', 'Read the current local time of one city.')
const user = (content: unknown) => ({ role: 'user', content })

const samples: Record<string, Sample> = {}
let spent = 0

function base(requireParameters: boolean, messages: unknown[] = [user(ASK)]): Json {
  const provider: Json = { order: [upstream], allow_fallbacks: false }
  if (requireParameters) provider.require_parameters = true
  return { model, provider, max_tokens: 1500, messages }
}

function digest(bytes: string | Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function summary(json: Json): Json {
  const choice = (json.choices as Json[] | undefined)?.[0] ?? {}
  const message = (choice.message ?? {}) as Json
  const details = (message.reasoning_details ?? []) as Json[]
  const calls = (message.tool_calls ?? []) as { function?: { name?: string } }[]
  return {
    requestId: json.id,
    provider: json.provider,
    upstreamModel: json.model,
    finish: choice.finish_reason,
    reasoningDetails: details.map(item => `${String(item.type)}/${String(item.format)}`),
    toolCalls: calls.map(call => call.function?.name ?? ''),
    content: typeof message.content === 'string' ? message.content.slice(0, 400) : message.content,
    usage: json.usage,
  }
}

function costOf(json: Json): number {
  const cost = Number((json.usage as Json | undefined)?.cost ?? 0)
  return Number.isFinite(cost) ? cost : 0
}

async function send(name: string, body: Json): Promise<Json | null> {
  if (only.length > 0 && !only.some(prefix => name.startsWith(prefix))) return null
  const text = JSON.stringify(body)
  const response = await fetch(new URL('/api/v1/chat/completions', origin), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: text,
  })
  const answer = await response.text()
  writeFileSync(join(out, `${name}.request.json`), text.length > 1e6 ? text.slice(0, 4096) : text)
  writeFileSync(join(out, `${name}.response.json`), answer)
  let json: Json | null = null
  try {
    json = JSON.parse(answer) as Json
  } catch {}
  const provider = body.provider as Json
  const kept: Sample = {
    requireParameters: provider.require_parameters === true,
    requestSha256: digest(text),
    responseSha256: digest(answer),
    status: response.status,
  }
  if (response.status !== 200 || json === null || json.error !== undefined) {
    const error = (json?.error ?? {}) as Json
    samples[name] = {
      ...kept,
      error: String(error.message ?? answer).slice(0, 400),
      ...(error.metadata === undefined ? {} : { metadata: error.metadata }),
    }
    console.log(name, response.status, samples[name].error)
    return null
  }
  spent += costOf(json)
  samples[name] = { ...kept, ...summary(json) }
  console.log(name, response.status, JSON.stringify(samples[name].usage ?? {}).slice(0, 160))
  return json
}

async function stream(name: string, body: Json) {
  if (only.length > 0 && !only.some(prefix => name.startsWith(prefix))) return
  const text = JSON.stringify({ ...body, stream: true })
  const response = await fetch(new URL('/api/v1/chat/completions', origin), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: text,
  })
  const answer = await response.text()
  writeFileSync(join(out, `${name}.request.json`), text)
  writeFileSync(join(out, `${name}.stream.sse`), answer)
  const frames = answer
    .split('\n')
    .filter(line => line.startsWith('data: {'))
    .map(line => JSON.parse(line.slice(6)) as Json)
  const order = frames.map(frame => {
    const choice = (frame.choices as Json[] | undefined)?.[0] ?? {}
    const delta = (choice.delta ?? {}) as Json
    return [
      ...(delta.reasoning_details ? ['reasoning'] : []),
      ...(delta.content ? ['content'] : []),
      ...(delta.tool_calls ? ['tool'] : []),
      ...(choice.finish_reason ? [`finish:${String(choice.finish_reason)}`] : []),
      ...(frame.usage ? ['usage'] : []),
    ].join('+')
  })
  const usage = frames.findLast(frame => frame.usage !== undefined)?.usage as Json | undefined
  spent += Number(usage?.cost ?? 0)
  samples[name] = {
    requireParameters: true,
    requestSha256: digest(text),
    responseSha256: digest(answer),
    status: response.status,
    frames: order,
    usage,
  }
  console.log(name, response.status, order.join(' '))
}

function messageOf(json: Json): Json {
  return ((json.choices as Json[])[0]?.message ?? {}) as Json
}

function carried(message: Json, keep: (item: Json) => boolean): Json {
  const details = ((message.reasoning_details ?? []) as Json[]).filter(keep)
  const { reasoning: _reasoning, reasoning_details: _details, refusal: _refusal, ...rest } = message
  return details.length === 0 ? rest : { ...rest, reasoning_details: details }
}

const all = () => true
const encrypted = (item: Json) => item.type === 'reasoning.encrypted'
const summaries = (item: Json) => item.type === 'reasoning.text'
const none = () => false

function corrupt(message: Json): Json {
  const details = ((message.reasoning_details ?? []) as Json[]).filter(encrypted).map(item => {
    const data = String(item.data)
    const middle = Math.floor(data.length / 2)
    const swapped = data[middle] === 'A' ? 'B' : 'A'
    return { ...item, data: `${data.slice(0, middle)}${swapped}${data.slice(middle + 1)}` }
  })
  return { ...carried(message, none), reasoning_details: details }
}

function crc32(bytes: Uint8Array): number {
  let crc = ~0
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return ~crc >>> 0
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'ascii')
  const tail = Buffer.alloc(4)
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, tail])
}

function png(width: number, height: number, noise: boolean): string {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const raw = Buffer.alloc((width * 3 + 1) * height)
  let seed = width * 7919 + height
  for (let index = 0; index < raw.length; index += 1)
    if (index % (width * 3 + 1) !== 0)
      raw[index] = noise
        ? ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) & 255
        : (index * 37) & 255
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const idat = deflateSync(raw, { level: noise ? 0 : 6 })
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', idat),
    chunk('IEND', new Uint8Array()),
  ]).toString('base64')
}

const image = (data: string, detail?: string) => ({
  type: 'image_url',
  image_url: { url: `data:image/png;base64,${data}`, ...(detail ? { detail } : {}) },
})
const DESCRIBE = 'Name the main colour of this image in one word.'

await send('default', base(false))
for (const effort of ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
  await send(`effort-${effort}`, { ...base(false), reasoning: { effort } })
for (const run of ['', '-2', '-3', '-4']) {
  await send(`effort-hard-default${run}`, base(true, [user(HARD)]))
  for (const effort of ['low', 'medium', 'high', 'xhigh', 'max'])
    await send(`effort-hard-${effort}${run}`, {
      ...base(true, [user(HARD)]),
      reasoning: { effort },
    })
}
await send('reasoning-off', { ...base(false), reasoning: { enabled: false } })
for (const [name, value] of [
  ['temperature', 0.5],
  ['top_p', 0.9],
  ['top_k', 40],
  ['seed', 7],
] as const)
  await send(`sampling-${name}`, { ...base(false), [name]: value })
for (const [name, value] of [
  ['temperature', 0.5],
  ['top_p', 0.9],
  ['stop', ['zzz']],
  ['seed', 7],
  ['frequency_penalty', 0.1],
  ['presence_penalty', 0.1],
] as const)
  await send(`strict-${name}`, { ...base(true), [name]: value })

const weather = (strict: boolean) => ({ ...base(strict, [user(WEATHER)]), tools: [WEATHER_TOOL] })
await send('tool-auto', { ...weather(false), tool_choice: 'auto' })
await send('tool-auto-strict', { ...weather(true), tool_choice: 'auto' })
await send('tool-none', { ...weather(false), tool_choice: 'none' })
await send('tool-none-strict', { ...weather(true), tool_choice: 'none' })
await send('tool-forced', { ...weather(false), tool_choice: 'required' })
const named = (name: string) => ({ type: 'function', function: { name } })
await send('tool-named', { ...weather(false), tool_choice: named('get_weather') })
await send('tool-required-plain', {
  ...base(true),
  tools: [WEATHER_TOOL],
  tool_choice: 'required',
})
const twoTools = { ...base(true, [user(WEATHER)]), tools: [WEATHER_TOOL, TIME_TOOL] }
await send('tools-two', { ...twoTools, tool_choice: 'auto' })
await send('tool-named-other', { ...twoTools, tool_choice: named('get_time') })
const longName = `get_weather_${'x'.repeat(64 - 'get_weather_'.length)}`
await send('tool-name-64', {
  ...base(true, [user(WEATHER)]),
  tools: [tool(longName, 'Read the current weather of one city.')],
})

const firstTurn = [{ role: 'system', content: SYSTEM }, user(WEATHER)]
const toolFirst = { ...base(true, firstTurn), tools: [WEATHER_TOOL] }
const called = await send('tool-first', toolFirst)
await stream('stream-tool', toolFirst)
if (called !== null) {
  const message = messageOf(called)
  const id = ((message.tool_calls as Json[] | undefined)?.[0]?.id ?? 'call_0') as string
  const result = { role: 'tool', tool_call_id: id, content: '{"temp_c":4,"sky":"cloudy"}' }
  const continued = (assistant: Json) => ({
    ...toolFirst,
    messages: [...firstTurn, assistant, result],
  })
  await send('tool-continuation', continued(carried(message, all)))
  await send('tool-continuation-encrypted', continued(carried(message, encrypted)))
  await send('tool-continuation-textonly', continued(carried(message, summaries)))
  await send('tool-continuation-bare', continued(carried(message, none)))
}

await send('ends-with-assistant', base(false, [user(ASK), { role: 'assistant', content: 'o' }]))
await send('consecutive-user', base(false, [user('Hello.'), user(ASK)]))
await send('empty-user', base(false, [user('')]))
for (const role of ['system', 'developer'])
  await send(
    `reminder-${role}`,
    base(true, [
      user(ASK),
      { role: 'assistant', content: 'ok' },
      { role, content: 'From now on reply in capital letters only.' },
      user(ASK),
    ]),
  )
const LAST_WORDS = 'From now on reply in capital letters only. Say that word again.'
for (const [name, role, content] of [
  ['system', 'system', LAST_WORDS],
  ['user', 'user', `<system-reminder>\n${LAST_WORDS}\n</system-reminder>`],
] as const)
  await send(
    `reminder-tail-${name}`,
    base(true, [user(ASK), { role: 'assistant', content: 'ok' }, { role, content }]),
  )
await send('system-none', base(true))
await send('system-short', base(true, [{ role: 'system', content: SYSTEM }, user(ASK)]))

const thinking = { ...base(true, [user(THINK)]), reasoning: { effort: 'high' } }
const replied = await send('replay-1', thinking)
if (replied !== null) {
  const message = messageOf(replied)
  const next = (assistant: Json, front: Json[] = []) => ({
    ...thinking,
    messages: [...front, user(THINK), assistant, user(ASK)],
  })
  await send('replay-2', next(message))
  await send('replay-details', next(carried(message, all)))
  await send('replay-encrypted', next(carried(message, encrypted)))
  await send('replay-bare', next(carried(message, none)))
  await send('replay-corrupt', next(corrupt(message)))
  const front = [{ role: 'system', content: 'You are a geography assistant.' }]
  await send('changed-prefix', next(carried(message, all), front))
  await send('changed-prefix-bare', next(carried(message, none), front))
}

await send('length', { ...base(true, [user(HARD)]), max_tokens: 16, reasoning: { effort: 'high' } })
for (const [name, text] of [
  ['calib-plain', SENTENCE.repeat(6)],
  [
    'calib-code',
    'Explain this code:\n```ts\nexport const add = (a: number, b: number) => a + b\n```',
  ],
  ['calib-zh', '请用一句话说明为什么天空是蓝色的，并给出一个日常例子。'],
] as const)
  await send(name, base(true, [user(text)]))

async function chain(prefix: string, sentences: number, breakpoint: boolean) {
  const system = `Session ${Date.now()}-${Math.random()}. ${SENTENCE.repeat(sentences)}`
  const content = breakpoint
    ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
    : system
  let messages: unknown[] = [{ role: 'system', content }, user(ASK)]
  for (const turn of [1, 2, 3]) {
    const answer = await send(`${prefix}-${turn}`, base(true, messages))
    if (answer === null) return
    messages = [...messages, carried(messageOf(answer), all), user(`${ASK} (${turn})`)]
  }
}
await chain('cache', 80, false)
await chain('cachenobp', 240, false)
await chain('cachebp', 240, true)

await send('image-base', base(true, [user(DESCRIBE)]))
for (const [width, height] of [
  [28, 28],
  [56, 56],
  [112, 112],
  [140, 28],
  [168, 168],
  [192, 192],
  [196, 196],
  [384, 384],
  [768, 768],
  [1024, 512],
  [1024, 1024],
  [2048, 2048],
] as const)
  await send(
    `image-${width}x${height}`,
    base(true, [user([{ type: 'text', text: DESCRIBE }, image(png(width, height, false))])]),
  )
await send(
  'image-detail-auto-1024x1024',
  base(true, [user([{ type: 'text', text: DESCRIBE }, image(png(1024, 1024, false), 'auto')])]),
)

const ANSWER = {
  type: 'object',
  properties: {
    city: { type: 'string' },
    country: { type: 'string' },
    population_millions: { type: 'number' },
  },
  required: ['city', 'country', 'population_millions'],
  additionalProperties: false,
}
await send('output-schema', {
  ...base(true, [
    user('What is the capital of France, and roughly how many people live in the city proper?'),
  ]),
  reasoning: { effort: 'high' },
  max_tokens: 4096,
  response_format: {
    type: 'json_schema',
    json_schema: { name: 'answer', strict: true, schema: ANSWER },
  },
})

const object = (properties: Json) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
const NESTED = object({
  verdict: { type: 'string', enum: ['pass', 'fail'], description: 'whether the claim holds' },
  checks: {
    type: 'array',
    items: object({
      name: { type: 'string' },
      ok: { type: 'boolean' },
      weight: { type: 'integer' },
    }),
  },
  source: object({ title: { type: 'string' }, missing: { type: 'null' } }),
})
await send('output-schema-nested', {
  ...base(true, [
    user(
      'Is it true that water boils at 100 degrees Celsius at sea level? Give two checks you would make.',
    ),
  ]),
  reasoning: { effort: 'high' },
  max_tokens: 4096,
  response_format: {
    type: 'json_schema',
    json_schema: { name: 'answer', strict: true, schema: NESTED },
  },
})

async function body(name: string, rawBytes: number) {
  if (only.length > 0 && !only.some(prefix => name.startsWith(prefix))) return
  const width = 1000
  const height = Math.ceil(rawBytes / (width * 3 + 1))
  const images = Array.from({ length: 9 }, (_, index) => png(width, height + index, true))
  const request = base(true, [
    user([
      { type: 'text', text: 'How many images are there? Answer with a number.' },
      ...images.map(data => image(data)),
    ]),
  ])
  await send(name, request)
  const sample = samples[name]
  if (sample !== undefined) {
    sample.requestBytes = JSON.stringify(request).length
    sample.images = images.length
    sample.imageBase64Bytes = images.reduce((sum, data) => sum + data.length + 22, 0)
  }
}
await body('body-31.3mb', 2_605_000)
await body('body-31.6mb', 2_630_000)

const file = {
  observedOn: new Date().toISOString().slice(0, 10),
  model,
  providerOrder: [upstream],
  allowFallbacks: false,
  note: 'Hashes are of the request and response bodies kept with the probe output; requireParameters says whether the request asked the gateway to refuse parameters the endpoint does not take.',
  samples,
}
writeFileSync(join(out, 'observations.json'), `${JSON.stringify(file, null, 2)}\n`)
console.log(`${Object.keys(samples).length} samples, ${spent.toFixed(6)} USD reported`)

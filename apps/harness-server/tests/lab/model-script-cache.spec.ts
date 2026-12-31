import { readJsonText } from '@omne-harness/json-text'
import { wireBlocks } from '@omne-harness/pi-ai-transport'
import { describe, expect, it } from 'vitest'
import { askedIn } from '../../src/lab/model-gateway/asked.ts'
import { createGatewayCache, shapeOf, usageOf } from '../../src/lab/model-gateway/cache.ts'
import { answeredBy, parseModelScript } from '../../src/lab/model-gateway/script.ts'
import { interfacePath, renderReply } from '../../src/lab/model-gateway/wire.ts'

const MESSAGES = '/api/v1/messages'
const RESPONSES = '/api/v1/responses'
const HOUR = 3_600_000
const mark = { cache_control: { type: 'ephemeral', ttl: '1h' } }
const text = (value: string, marked = false) => ({
  type: 'text',
  text: value,
  ...(marked ? mark : {}),
})

// A Messages request as the engine sends it: one tool, one system block, and one block for each turn.
// It carries the marks the engine places: the end of the request, the system, the tools.
function messages(turns: readonly string[], model = 'anthropic/m'): string {
  return JSON.stringify({
    model,
    thinking: { type: 'disabled' },
    tools: [{ name: 'lookup', input_schema: { type: 'object' }, ...mark }],
    system: [text('you are careful '.repeat(40), true)],
    messages: turns.map((said, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      content: [text(said, index === turns.length - 1)],
    })),
  })
}

const responses = (turns: readonly string[], model = 'openai/m'): string =>
  JSON.stringify({
    model,
    instructions: 'you are careful '.repeat(40),
    tools: [{ type: 'function', name: 'lookup', parameters: { type: 'object' } }],
    input: turns.map((said, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      content: [{ type: 'input_text', text: said }],
    })),
  })

/** The tokens up to a block position, by the cut of Model itself and four bytes to a token. */
function tokensAt(body: string, position: number): number {
  const read = readJsonText(body, {
    maxBytes: 1 << 24,
    maxDepth: 64,
    maxItems: 1 << 20,
    maxMembers: 1 << 20,
    maxStringLength: 1 << 24,
    maxNumberLength: 64,
  })
  if (read.kind !== 'ok') throw new Error('the body is not JSON')
  return Math.floor(Number(wireBlocks(read.value, 0)?.bytesAt(position)) / 4)
}

const LONG = 'a long turn of the conversation '.repeat(30)

describe('the prefix cache the scripted gateway simulates', () => {
  it.each([
    ['chat', { messages: [{ role: 'system' }, { role: 'system' }, { role: 'user' }] }, 1],
    ['a developer prompt', { input: [{ role: 'developer' }, { role: 'developer' }] }, 1],
    ['a prompt stated apart', { instructions: 'be brief', input: [{ role: 'developer' }] }, 1],
    ['no prompt', { messages: [{ role: 'user' }, { role: 'assistant' }] }, 0],
  ])(
    'counts the first message alone as the system prompt, and only where the body states none: %s',
    (_name, body, system) => {
      const taken = createGatewayCache().take(
        { path: '/api/v1/chat/completions', rawBody: JSON.stringify(body) },
        0,
      )
      expect(taken?.wire.summary.system.blocks).toBe(system)
    },
  )

  it('reads nothing of a first request, and writes it up to its last mark', () => {
    const cache = createGatewayCache()
    const first = messages([LONG])
    const taken = cache.take({ path: MESSAGES, rawBody: first }, 0)
    // Tool, system, one turn: three blocks, the last of them marked.
    expect(taken === null ? null : usageOf(taken)).toEqual({
      prompt: tokensAt(first, 3),
      read: 0,
      written: tokensAt(first, 3),
    })
  })

  it('reads of the next request what the one before wrote, and writes what was added', () => {
    const cache = createGatewayCache()
    const first = messages([LONG])
    const next = messages([LONG, 'an answer', `${LONG} again`])
    cache.take({ path: MESSAGES, rawBody: first }, 0)
    const taken = cache.take({ path: MESSAGES, rawBody: next }, 1_000)
    expect(taken === null ? null : usageOf(taken)).toEqual({
      prompt: tokensAt(next, 5),
      read: tokensAt(first, 3),
      written: tokensAt(next, 5) - tokensAt(first, 3),
    })
  })

  it('reads only the tools and the system of a request whose history is another', () => {
    const cache = createGatewayCache()
    cache.take({ path: MESSAGES, rawBody: messages([LONG]) }, 0)
    const other = messages([`another ${LONG}`])
    const taken = cache.take({ path: MESSAGES, rawBody: other }, 1_000)
    expect(taken === null ? null : usageOf(taken)).toEqual({
      prompt: tokensAt(other, 3),
      read: tokensAt(other, 2),
      written: tokensAt(other, 3) - tokensAt(other, 2),
    })
  })

  it('reads nothing once the lifetime of the marks has run out on the clock it is given', () => {
    const still = createGatewayCache()
    still.take({ path: MESSAGES, rawBody: messages([LONG]) }, 0)
    const within = still.take({ path: MESSAGES, rawBody: messages([LONG]) }, HOUR - 1)
    expect(within === null ? null : usageOf(within).read).toBe(tokensAt(messages([LONG]), 3))
    const gone = createGatewayCache()
    gone.take({ path: MESSAGES, rawBody: messages([LONG]) }, 0)
    const past = gone.take({ path: MESSAGES, rawBody: messages([LONG]) }, HOUR)
    expect(past === null ? null : usageOf(past).read).toBe(0)
  })

  it('lets a request that came while another was not yet answered read nothing of what that one writes', () => {
    const cache = createGatewayCache()
    const cold = messages([LONG])
    const readAt = (now: number, answeredAt?: number) => {
      const taken = cache.take({ path: MESSAGES, rawBody: cold }, now, answeredAt)
      return taken === null ? null : usageOf(taken).read
    }
    expect(readAt(0, 2_000)).toBe(0)
    expect(readAt(500, 2_500)).toBe(0)
    expect(readAt(1_999)).toBe(0)
    expect(readAt(2_000)).toBe(tokensAt(cold, 3))
  })

  it('keeps the cache of one model apart from that of another', () => {
    const cache = createGatewayCache()
    cache.take({ path: MESSAGES, rawBody: messages([LONG], 'anthropic/one') }, 0)
    const other = cache.take({ path: MESSAGES, rawBody: messages([LONG], 'anthropic/other') }, 1)
    expect(other === null ? null : usageOf(other).read).toBe(0)
  })

  it('keeps none of the turns of a request for one that differs only in the effort it asks for', () => {
    const cache = createGatewayCache()
    const at = (effort: string, now: number) => {
      const rawBody = JSON.stringify({
        ...JSON.parse(messages([LONG])),
        output_config: { effort },
      })
      const taken = cache.take({ path: MESSAGES, rawBody }, now)
      return taken === null ? 0 : usageOf(taken).read
    }
    at('high', 0)
    const same = at('high', 1)
    expect(same).toBeGreaterThan(0)
    expect(at('low', 2)).toBeLessThan(same)
  })

  it('finds the model wherever the body names it, and keeps one cache for the requests that name none', () => {
    const reordered = (model: string | null): string => {
      const { model: _model, ...rest } = JSON.parse(messages([LONG])) as Record<string, unknown>
      return JSON.stringify(model === null ? rest : { ...rest, model })
    }
    const readOf = (cache: ReturnType<typeof createGatewayCache>, rawBody: string, now: number) => {
      const taken = cache.take({ path: MESSAGES, rawBody }, now)
      return taken === null ? null : usageOf(taken).read
    }
    const cache = createGatewayCache()
    expect(readOf(cache, reordered('anthropic/one'), 0)).toBe(0)
    expect(readOf(cache, reordered('anthropic/other'), 1)).toBe(0)
    expect(readOf(cache, reordered('anthropic/one'), 2)).toBe(tokensAt(messages([LONG]), 3))
    const unnamed = createGatewayCache()
    expect(readOf(unnamed, reordered(null), 0)).toBe(0)
    expect(readOf(unnamed, reordered(null), 1)).toBe(tokensAt(messages([LONG]), 3))
    // A model that is no text is no name either.
    const numbered = JSON.stringify({ ...(JSON.parse(reordered(null)) as object), model: 7 })
    expect(readOf(unnamed, numbered, 2)).toBe(tokensAt(messages([LONG]), 3))
  })

  it('reads nothing of a Messages request that carries no mark: that upstream caches by marks only', () => {
    const cache = createGatewayCache()
    cache.take({ path: MESSAGES, rawBody: messages([LONG]) }, 0)
    const bare = JSON.stringify({
      model: 'anthropic/m',
      thinking: { type: 'disabled' },
      system: [text('you are careful '.repeat(40))],
      messages: [{ role: 'user', content: [text(LONG)] }],
    })
    const taken = cache.take({ path: MESSAGES, rawBody: bare }, 1_000)
    expect(taken === null ? null : usageOf(taken)).toEqual({
      prompt: tokensAt(bare, 2),
      read: 0,
      written: 0,
    })
  })

  it('reads the longest prefix an earlier request began with on an interface without marks, and reports a write of nothing, as the recorded upstreams of that kind do', () => {
    const cache = createGatewayCache()
    const first = responses([LONG])
    const next = responses([LONG, 'an answer', 'more'])
    const begun = cache.take({ path: RESPONSES, rawBody: first }, 0)
    expect(begun === null ? null : usageOf(begun)).toEqual({
      prompt: tokensAt(first, 3),
      read: 0,
      written: 0,
    })
    const taken = cache.take({ path: RESPONSES, rawBody: next }, 1_000)
    expect(taken === null ? null : usageOf(taken)).toEqual({
      prompt: tokensAt(next, 5),
      read: tokensAt(first, 3),
      written: 0,
    })
  })

  it('tells the shape of a request on the wire: its whole, its tools, its tools and system, what its last mark leaves, and the longest live entry it began with', () => {
    const cache = createGatewayCache()
    const first = messages([LONG])
    const marked = cache.take({ path: MESSAGES, rawBody: first }, 0)
    expect(marked === null ? null : shapeOf(marked)).toEqual({
      tokens: tokensAt(first, 3),
      tools: tokensAt(first, 1),
      fixed: tokensAt(first, 2),
      marked: tokensAt(first, 3),
      best: 0,
    })
    // A request with no follow-up marks no end of its own: it leaves what its last mark stands on.
    const body = JSON.parse(messages([LONG, 'an answer', 'summarize'])) as {
      messages: { content: { cache_control?: unknown }[] }[]
    }
    delete body.messages[2]!.content[0]!.cache_control
    body.messages[0]!.content[0]!.cache_control = mark.cache_control
    const closing = JSON.stringify(body)
    const taken = cache.take({ path: MESSAGES, rawBody: closing }, 1_000)
    expect(taken === null ? null : shapeOf(taken)).toEqual({
      tokens: tokensAt(closing, 5),
      tools: tokensAt(closing, 1),
      fixed: tokensAt(closing, 2),
      marked: tokensAt(closing, 3),
      best: tokensAt(first, 3),
    })
    // An upstream that caches by itself keeps the whole of every request.
    const whole = responses([LONG])
    const kept = cache.take({ path: RESPONSES, rawBody: whole }, 0)
    expect(kept === null ? null : shapeOf(kept)).toEqual({
      tokens: tokensAt(whole, 3),
      tools: tokensAt(whole, 1),
      fixed: tokensAt(whole, 2),
      marked: tokensAt(whole, 3),
      best: 0,
    })
  })

  it('takes nothing of a body that is no conversation', () => {
    const cache = createGatewayCache()
    expect(cache.take({ path: MESSAGES, rawBody: 'not json' }, 0)).toBeNull()
    expect(cache.take({ path: MESSAGES, rawBody: '{"questions":{}}' }, 0)).toBeNull()
    expect(cache.take({ path: MESSAGES, rawBody: '[]' }, 0)).toBeNull()
  })
})

describe('a script that turns the cache simulation on', () => {
  const steps = [{ when: {}, say: 'done' }]
  const asked = (path: string, rawBody: string) => ({
    index: 0,
    method: 'POST',
    origin: 'https://openrouter.ai',
    rawBody,
    path,
    spoken: interfacePath(path, rawBody),
    ...askedIn(path, rawBody),
  })
  const usageOfReply = (body: string): unknown[] =>
    body
      .split('\n')
      .filter(line => line.startsWith('data: {'))
      .map(line => JSON.parse(line.slice(6)) as { usage?: unknown; response?: { usage?: unknown } })
      .flatMap(frame => [frame.usage ?? frame.response?.usage].filter(each => each !== undefined))

  it('is off unless the script says so, and stands only where the script reports usage', () => {
    expect(parseModelScript(JSON.stringify({ steps })).cache).toBe(false)
    expect(parseModelScript(JSON.stringify({ steps, usage: true, cache: true })).cache).toBe(true)
    expect(() => parseModelScript(JSON.stringify({ steps, cache: true }))).toThrow(
      'a script that simulates the cache reports usage',
    )
  })

  it('reports what the simulation read and wrote in place of zeros', () => {
    const script = parseModelScript(JSON.stringify({ steps, usage: true, cache: true }))
    const usage = { prompt: 900, read: 600, written: 250 }
    const { answer } = answeredBy(script, asked(MESSAGES, messages([LONG])), () => usage)
    expect(usageOfReply(answer.body)).toEqual([
      {
        prompt_tokens: 900,
        prompt_tokens_details: { cached_tokens: 600, cache_write_tokens: 250 },
        completion_tokens: 1,
        completion_tokens_details: { reasoning_tokens: 0 },
        cost: 0,
      },
    ])
    // On the Messages interface the input is what was neither read nor written.
    const said = renderReply(MESSAGES, answer).body
    expect(said).toContain('"input_tokens":50,"cache_read_input_tokens":600')
    expect(said).toContain('"cache_creation_input_tokens":250')
  })

  it('reports a write of nothing where the upstream caches by itself: the product then knows the input of the request', () => {
    const script = parseModelScript(JSON.stringify({ steps, usage: true, cache: true }))
    const usage = { prompt: 900, read: 600, written: 0 }
    const { answer } = answeredBy(script, asked(RESPONSES, responses([LONG])), () => usage)
    expect(usageOfReply(renderReply(RESPONSES, answer).body)).toEqual([
      {
        input_tokens: 900,
        input_tokens_details: { cached_tokens: 600, cache_write_tokens: 0 },
        output_tokens: 1,
        output_tokens_details: { reasoning_tokens: 0 },
        cost: 0,
      },
    ])
  })

  it('reports zeros as before when it is given nothing the simulation took', () => {
    const script = parseModelScript(JSON.stringify({ steps, usage: true }))
    const request = asked(MESSAGES, messages([LONG]))
    const { answer } = answeredBy(script, request)
    expect(usageOfReply(answer.body)).toEqual([
      {
        prompt_tokens: Math.ceil(Buffer.byteLength(request.rawBody) / 4),
        prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
        completion_tokens: 1,
        completion_tokens_details: { reasoning_tokens: 0 },
        cost: 0,
      },
    ])
  })
})

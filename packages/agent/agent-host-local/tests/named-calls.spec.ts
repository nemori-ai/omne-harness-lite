import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { LoopNamedCall } from '@omne-harness/agent-contract'
import {
  decisionAnswersBlock,
  embeddingsBlock,
  packVector,
  rankingBlock,
  type NamedCallPorts,
} from '@omne-harness/model-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { createLoopNamedCalls } from '../src/named-calls.ts'

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
const OWNER = '@omne-harness/agent-host-local/named-call'
const at = { principal: 'p', tenant: 't', execution: 'exe_1', action: 'loop-call-3' } as never
const profile = { definition: { kind: 'llm', input: ['text'], representation: 'rep' } }
const resolved = succeed({ kind: 'resolved', profile, selectable: true, reasons: [] })

function world(over: Partial<Record<keyof NamedCallPorts<unknown>, unknown>> = {}) {
  const prepared: Record<string, unknown>[] = []
  const preparing = (kind: string) => () => ({
    prepare: async (input: Record<string, unknown>) => {
      prepared.push(input)
      return succeed({ kind })
    },
  })
  const ports = {
    profiles: () => ({ resolve: async () => resolved }),
    requests: preparing('llm'),
    decisions: preparing('decisions'),
    generations: preparing('generation'),
    lives: preparing('live'),
    embeddings: preparing('embedding'),
    reranks: preparing('rerank'),
    ...over,
  } as unknown as NamedCallPorts<unknown>
  const gated: unknown[] = []
  const calls = createLoopNamedCalls({
    ports,
    gate: (command, params) => {
      gated.push({ command, params })
      return { name: 'Gate', arguments: { command } }
    },
  })
  return { calls, prepared, gated }
}

const chat: LoopNamedCall = {
  command: 'chat',
  fields: {
    model: 'm-1',
    prompt: 'say hi',
    system: 'be brief',
    maxOutputTokens: 64,
    opening: { text: 'shared words' },
  },
}
const decide: LoopNamedCall = {
  command: 'decide',
  fields: {
    model: 'd-1',
    state: { line: 1 },
    instructions: 'Keep the line?',
    options: { keep: 'worth it', drop: null },
  },
}
const generate: LoopNamedCall = {
  command: 'generate',
  fields: { model: 'g-1', parameters: { prompt: 'a cat' } },
}
const embed: LoopNamedCall = {
  command: 'embed',
  fields: { model: 'e-1', items: ['a', 'b', 'c'], purpose: 'document' },
}
const rerank: LoopNamedCall = {
  command: 'rerank',
  fields: { model: 'r-1', query: 'q', documents: ['a', 'b'], top: 2 },
}
const live: LoopNamedCall = {
  command: 'live',
  fields: {
    model: 'v-1',
    instructions: 'be brief',
    history: [{ role: 'user', text: 'hi' }],
    voice: 'alloy',
  },
}
const ASK = {
  state: { line: 1 },
  questions: {
    choice: {
      type: 'choice',
      instructions: 'Keep the line?',
      criteria: { keep: 'worth it', drop: null },
    },
  },
}

describe('the gate a named call of a loop is judged by', () => {
  it('is what the assembly names for the command and the very parameters the call is formed from', () => {
    const { calls, gated } = world()
    expect(calls.gate(chat)).toEqual({ name: 'Gate', arguments: { command: 'chat' } })
    calls.gate(decide)
    calls.gate(generate)
    calls.gate({ command: 'chat', fields: { model: 'm-1', prompt: 'hi' } })
    calls.gate({
      command: 'chat',
      fields: { model: 'm-1', prompt: 'hi', output: { type: 'object' } },
    })
    expect(gated).toStrictEqual([
      {
        command: 'chat',
        params: {
          model: 'm-1',
          prompt: 'say hi',
          system: 'be brief',
          maxOutputTokens: 64,
          opening: { text: 'shared words' },
        },
      },
      { command: 'decide', params: { model: 'd-1', ask: ASK } },
      { command: 'generate', params: { model: 'g-1', parameters: { prompt: 'a cat' } } },
      { command: 'chat', params: { model: 'm-1', prompt: 'hi' } },
      { command: 'chat', params: { model: 'm-1', prompt: 'hi', output: { type: 'object' } } },
    ])
  })
})

describe('a named call that reads items', () => {
  const formed = async (call: LoopNamedCall, over = {}) => {
    const { calls, prepared, gated } = world(over)
    calls.gate(call)
    return { answer: await calls.form({ ...(at as object), call } as never), prepared, gated }
  }

  it('is gated and formed by the fields of its node, whole', async () => {
    const placing = await formed(embed)
    expect(placing.gated).toEqual([{ command: 'embed', params: embed.fields }])
    expect(placing.answer).toMatchObject({ ok: { kind: 'formed', request: { kind: 'embedding' } } })
    expect(placing.prepared).toMatchObject([
      {
        principal: 'p',
        tenant: 't',
        model: 'e-1',
        ask: { purpose: 'document', items: ['a', 'b', 'c'].map(text => [{ kind: 'text', text }]) },
      },
    ])
    const ranking = await formed(rerank)
    expect(ranking.gated).toEqual([{ command: 'rerank', params: rerank.fields }])
    expect(ranking.prepared).toMatchObject([
      { model: 'r-1', ask: { query: [{ kind: 'text', text: 'q' }], top: '2' } },
    ])
  })

  it('is refused in words where its fields are none of the call, and waits where Model is away', async () => {
    const odd = { ...embed, fields: { ...embed.fields, items: [7] } }
    const refused = await formed(odd)
    expect(refused.answer).toMatchObject({
      ok: { kind: 'refused', text: expect.stringMatching(/^items\.0/u) },
    })
    expect(refused.prepared).toEqual([])
    const away = await formed(rerank, { reranks: () => undefined })
    expect(away.answer).toMatchObject({ failure: { kind: 'unavailable' } })
  })

  it('answers what a reader is told, and never a vector (MD-100)', () => {
    const { calls } = world()
    const done = { kind: 'completed', reason: 'stop' }
    const vectors = [
      [1, 0],
      [0, 1],
      [1, 0.1],
    ].map(numbers => packVector(numbers)!)
    const read = (call: LoopNamedCall, block: unknown) =>
      calls.read({
        call,
        termination: done,
        parts: [{ kind: 'sealed', block, trims: [] }],
      } as never)
    const block = embeddingsBlock({
      space: { name: 'one', dimensions: '2' },
      form: 'single',
      vectors,
    })
    const placed = read(embed, block)
    expect(placed).toEqual({
      ok: true,
      space: 'one',
      dimensions: 2,
      items: 3,
      closest: [
        { items: [0, 2], similarity: 0.995 },
        { items: [1, 2], similarity: 0.0995 },
        { items: [0, 1], similarity: 0 },
      ],
    })
    for (const vector of vectors) expect(JSON.stringify(placed)).not.toContain(vector)
    const ranking = [
      { document: 1, score: 0.9 },
      { document: 0, score: 0.1 },
    ]
    expect(read(rerank, rankingBlock(ranking))).toEqual({ ok: true, ranking })
    expect(read(rerank, block)).toEqual({
      ok: false,
      failed: true,
      text: 'what r-1 gave cannot be read.',
    })
  })
})

describe('forming the request of a named call of a loop', () => {
  it('goes through the named call of Model, for this execution and this action and nothing else', async () => {
    const { calls, prepared } = world()
    const record = 'exe_1/loop-call-3'
    const fixed = { owner: OWNER, record, revision: '1', digest: sha256(`${OWNER}:${record}`) }
    expect(await calls.form({ ...(at as object), call: chat } as never)).toEqual(
      succeed({ kind: 'formed', request: { kind: 'llm' }, fixed }),
    )
    expect(prepared).toMatchObject([
      {
        principal: 'p',
        tenant: 't',
        required: { source: fixed },
        assembled: {
          system: [{ text: 'be brief' }],
          messages: [
            { blocks: [{ text: 'shared words' }] },
            {
              id: `msg_loop_${sha256(`${record}/message`).slice(0, 40)}`,
              blocks: [{ text: 'say hi' }],
            },
          ],
          parameters: [{ kind: 'max-output-tokens', value: '64' }],
          source: {
            owner: OWNER,
            name: 'request',
            revision: '1',
            digest: sha256(`${OWNER}:request/1`),
          },
        },
      },
    ])
  })

  it('thinks as hard as the node says, where the model has that effort, and is refused where it has none', async () => {
    const thinking = { ...profile.definition, reasoningEfforts: ['low', 'high'] }
    const able = world({
      profiles: () => ({
        resolve: async () =>
          succeed({
            kind: 'resolved',
            profile: { definition: thinking },
            selectable: true,
            reasons: [],
          }),
      }),
    })
    const call = { command: 'chat', fields: { model: 'm-1', prompt: 'hi', reasoningEffort: 'low' } }
    await able.calls.form({ ...(at as object), call } as never)
    expect(able.prepared).toMatchObject([
      { assembled: { parameters: [{ kind: 'reasoning-effort', value: 'low' }] } },
    ])
    expect(await world().calls.form({ ...(at as object), call } as never)).toEqual(
      succeed({ kind: 'refused', text: 'm-1 takes no reasoning effort: leave it out.' }),
    )
  })

  it('asks a decision one question: which of the options the node writes, each with its criterion', async () => {
    const { calls, prepared } = world()
    expect(await calls.form({ ...(at as object), call: decide } as never)).toMatchObject(
      succeed({ kind: 'formed', request: { kind: 'decisions' } }),
    )
    expect(prepared).toMatchObject([{ model: 'd-1', ask: ASK }])
    const plain = { command: 'chat', fields: { model: 'm-1', prompt: 'hi' } }
    expect(await calls.form({ ...(at as object), call: plain } as never)).toMatchObject(
      succeed({ kind: 'formed', request: { kind: 'llm' } }),
    )
    prepared.pop()
    const made = await calls.form({ ...(at as object), call: generate } as never)
    expect(made).toMatchObject(succeed({ kind: 'formed', request: { kind: 'generation' } }))
    expect(prepared[1]).toMatchObject({ model: 'g-1', parameters: { prompt: 'a cat' } })
  })

  it('opens a live call with the instructions, and the voice and the turns before it when the node writes them (C216)', async () => {
    const { calls, prepared, gated } = world()
    calls.gate(live)
    calls.gate({ command: 'live', fields: { model: 'v-1', instructions: 'be brief' } })
    expect(gated).toStrictEqual([
      {
        command: 'live',
        params: {
          model: 'v-1',
          instructions: 'be brief',
          history: [{ role: 'user', text: 'hi' }],
          voice: 'alloy',
        },
      },
      { command: 'live', params: { model: 'v-1', instructions: 'be brief' } },
    ])
    expect(await calls.form({ ...(at as object), call: live } as never)).toMatchObject(
      succeed({ kind: 'formed', request: { kind: 'live' } }),
    )
    expect(prepared).toMatchObject([
      {
        model: 'v-1',
        instructions: 'be brief',
        voice: 'alloy',
        history: [{ role: 'user', blocks: [{ text: 'hi' }] }],
      },
    ])
    const mute = { command: 'live', fields: { model: 'v-1', instructions: 'be brief', voice: 7 } }
    await calls.form({ ...(at as object), call: mute } as never)
    expect(prepared[1]).not.toHaveProperty('voice')
    expect(prepared[1]).not.toHaveProperty('history')
  })

  it('passes the questions a live call asks on to Model as the node wrote them (C503)', async () => {
    const { calls, prepared, gated } = world()
    const asks = [{ name: 'end_call', about: 'caller', instructions: 'True when: bye.', from: 0.9 }]
    const asking: LoopNamedCall = {
      command: 'live',
      fields: { model: 'v-1', instructions: 'be brief', asks },
    }
    calls.gate(asking)
    expect(gated).toStrictEqual([
      { command: 'live', params: { model: 'v-1', instructions: 'be brief', asks } },
    ])
    expect(await calls.form({ ...(at as object), call: asking } as never)).toMatchObject(
      succeed({ kind: 'formed', request: { kind: 'live' } }),
    )
    expect(prepared).toMatchObject([{ model: 'v-1', instructions: 'be brief', asks }])
    await calls.form({ ...(at as object), call: live } as never)
    expect(prepared[1]).not.toHaveProperty('asks')
  })

  it('answers a refusal with the sentence of Model, and waits when Model cannot be reached', async () => {
    const none = world({ profiles: () => ({ resolve: async () => succeed({ kind: 'unknown' }) }) })
    expect(await none.calls.form({ ...(at as object), call: chat } as never)).toEqual(
      succeed({ kind: 'refused', text: 'no chat model is named m-1.' }),
    )
    const down = world({ requests: () => undefined })
    expect(await down.calls.form({ ...(at as object), call: chat } as never)).toEqual(
      fail({
        kind: 'unavailable',
        owner: '@omne-harness/model',
        diagnostic: 'the models cannot be reached now.',
      }),
    )
  })

  it('refuses fields that are no parameters of the call, and prepares nothing', async () => {
    const { calls, prepared } = world()
    const bad = (fields: LoopNamedCall['fields']) =>
      calls.form({ ...(at as object), call: { command: 'chat', fields } } as never)
    const base = { model: 'm-1', prompt: 'hi' }
    const refusedAt = (field: string) =>
      succeed({ kind: 'refused', text: expect.stringMatching(new RegExp(`^${field}: `, 'u')) })
    expect(await bad({ ...base, maxOutputTokens: 1.5 })).toEqual(refusedAt('maxOutputTokens'))
    expect(await bad({ ...base, maxOutputTokens: 0 })).toEqual(refusedAt('maxOutputTokens'))
    expect(await bad({ ...base, maxOutputTokens: '5' })).toEqual(refusedAt('maxOutputTokens'))
    expect(await bad({ ...base, reasoningEffort: 'a lot' })).toEqual(refusedAt('reasoningEffort'))
    expect(await bad({ ...base, media: 'a picture' })).toEqual(refusedAt('media'))
    expect(await bad({ ...base, system: 7 })).toEqual(refusedAt('system'))
    expect(prepared).toEqual([])
  })
})

describe('what a node hears of a named call', () => {
  const text = (value: string) => ({
    kind: 'sealed',
    block: { kind: 'text', text: value },
    trims: [],
  })
  const done = { kind: 'completed', reason: 'stop' }
  const read = (call: LoopNamedCall, termination: unknown, parts: unknown[]) =>
    world().calls.read({ call, termination, parts } as never)
  const failed = (said: string) => ({ ok: false, failed: true, text: said })

  it('is the text of a chat and whether it stopped at its output limit', () => {
    expect(read(chat, done, [text('hello')])).toEqual({ ok: true, text: 'hello', limit: false })
    expect(
      read(chat, { kind: 'completed', reason: 'limit', truncation: 'output-budget' }, [
        text('hel'),
      ]),
    ).toEqual({
      ok: true,
      text: 'hel',
      limit: true,
    })
  })

  const SCHEMA = {
    type: 'object',
    properties: { city: { type: 'string' } },
    required: ['city'],
    additionalProperties: false,
  }
  const asking: LoopNamedCall = { command: 'chat', fields: { ...chat.fields, output: SCHEMA } }

  it('is the value of a chat that wrote an output schema, beside its text, when the reply fits', () => {
    expect(read(asking, done, [text('{"city": "Paris"}')])).toStrictEqual({
      ok: true,
      text: '{"city": "Paris"}',
      value: { city: 'Paris' },
      limit: false,
    })
    expect(read(chat, done, [text('{"city": "Paris"}')])).not.toHaveProperty('value')
  })

  it('is a failure marked unfit, saying where, when the reply is no value of the schema; cut at the output limit it says that too', () => {
    expect(read(asking, done, [text('[{"city": "Paris"}]')])).toStrictEqual({
      ok: false,
      failed: true,
      unfit: true,
      text: 'the reply does not fit its schema: the value is not an object.',
    })
    expect(
      read(asking, { kind: 'completed', reason: 'limit', truncation: 'output-budget' }, [
        text('{"city": "Par'),
      ]),
    ).toStrictEqual({
      ok: false,
      failed: true,
      unfit: true,
      text: 'the reply is not JSON; m-1 stopped at its output limit.',
    })
  })

  it('is a failure that says which when the call failed, was stopped, or gave no text', () => {
    const fault = { cause: 'provider', diagnostic: 'overloaded' }
    expect(read(chat, { kind: 'failed', fault }, [])).toEqual(
      failed('the call to m-1 failed: provider: overloaded'),
    )
    expect(read(chat, { kind: 'interrupted' }, [])).toEqual(
      failed('the call to m-1 was stopped before it finished.'),
    )
    expect(read(chat, done, [])).toEqual(failed('m-1 finished and gave no text.'))
  })

  const answered = (answer: unknown) => [
    { kind: 'sealed', block: decisionAnswersBlock({ choice: answer } as never), trims: [] },
  ]
  it('is the option a decision chose, with what the model said of its confidence', () => {
    expect(read(decide, done, answered({ type: 'choice', choice: 'keep' }))).toStrictEqual({
      ok: true,
      choice: 'keep',
    })
    const sure = { type: 'choice', choice: 'drop', confidence: 0.9, probabilities: { drop: 0.9 } }
    expect(read(decide, done, answered(sure))).toEqual({
      ok: true,
      choice: 'drop',
      confidence: 0.9,
      probabilities: { drop: 0.9 },
    })
  })

  it('is a refusal when the model refused to choose, and a failure when it chose no option or its answers cannot be read', () => {
    expect(read(decide, done, answered({ type: 'refusal' }))).toEqual({
      ok: false,
      refused: true,
      text: 'd-1 refused to choose.',
    })
    expect(read(decide, done, answered({ type: 'choice', choice: 'toString' }))).toEqual(
      failed('d-1 chose toString, which is none of the options.'),
    )
    expect(read(decide, done, answered({ type: 'noul', noul: 0.7 }))).toEqual(
      failed('what d-1 gave is no choice of an option.'),
    )
    expect(read(decide, done, [text('not answers')])).toEqual(
      failed('what d-1 gave cannot be read as the answer of a decision.'),
    )
  })

  it('asks and reads a named choice question alongside further questions in one decision call', async () => {
    const exchange: LoopNamedCall = {
      command: 'decide',
      fields: {
        model: 'd-1',
        name: 'exchange',
        state: { caller_latest: 'bye', assistant_reply: 'Bye.' },
        instructions: 'Closed?',
        options: { ongoing: 'still going', complete: 'finished' },
        questions: { hang_now: { type: 'noul', instructions: 'True when safe to hang up.' } },
      },
    }
    const { calls, prepared, gated } = world()
    calls.gate(exchange)
    expect(gated).toStrictEqual([
      {
        command: 'decide',
        params: {
          model: 'd-1',
          ask: {
            state: { caller_latest: 'bye', assistant_reply: 'Bye.' },
            questions: {
              exchange: {
                type: 'choice',
                instructions: 'Closed?',
                criteria: { ongoing: 'still going', complete: 'finished' },
              },
              hang_now: { type: 'noul', instructions: 'True when safe to hang up.' },
            },
          },
        },
      },
    ])
    expect(await calls.form({ ...(at as object), call: exchange } as never)).toMatchObject(
      succeed({ kind: 'formed', request: { kind: 'decisions' } }),
    )
    expect(prepared[0]).toMatchObject({
      model: 'd-1',
      ask: {
        questions: {
          exchange: { type: 'choice' },
          hang_now: { type: 'noul', instructions: 'True when safe to hang up.' },
        },
      },
    })
    const block = (answers: Record<string, unknown>) => [
      { kind: 'sealed', block: decisionAnswersBlock(answers as never), trims: [] },
    ]
    expect(
      read(
        exchange,
        done,
        block({
          exchange: {
            type: 'choice',
            choice: 'complete',
            probabilities: { ongoing: 0.04, complete: 0.96 },
          },
          hang_now: { type: 'noul', noul: 0.94 },
        }),
      ),
    ).toEqual({
      ok: true,
      choice: 'complete',
      probabilities: { ongoing: 0.04, complete: 0.96 },
      answers: { hang_now: { type: 'noul', noul: 0.94 } },
    })
    expect(
      read(
        exchange,
        done,
        block({
          exchange: { type: 'choice', choice: 'complete' },
          hang_now: { type: 'refusal' },
        }),
      ),
    ).toEqual({
      ok: false,
      refused: true,
      text: 'd-1 refused to answer hang_now.',
    })
    expect(
      read(
        exchange,
        done,
        block({
          exchange: { type: 'choice', choice: 'complete' },
        }),
      ),
    ).toEqual(failed('what d-1 gave for hang_now is no answer to it.'))
    expect(
      read(
        exchange,
        done,
        block({
          exchange: { type: 'choice', choice: 'complete' },
          hang_now: { type: 'score', score: 3 },
        }),
      ),
    ).toEqual(failed('what d-1 gave for hang_now is no answer to it.'))
    expect(
      read(
        exchange,
        done,
        block({
          choice: { type: 'choice', choice: 'complete' },
        }),
      ),
    ).toEqual(failed('what d-1 gave cannot be read as the answer of a decision.'))
    const emptyNameAndNullQuestions: LoopNamedCall = {
      command: 'decide',
      fields: {
        model: '',
        name: '',
        state: { line: 1 },
        instructions: 'Keep?',
        options: { keep: 'worth it', drop: null },
        questions: null,
      },
    }
    calls.gate(emptyNameAndNullQuestions)
    expect(gated.at(-1)).toMatchObject({
      command: 'decide',
      params: { ask: { questions: { choice: { type: 'choice' } } } },
    })
    expect(read(emptyNameAndNullQuestions, done, answered({ type: 'refusal' }))).toEqual({
      ok: false,
      refused: true,
      text: 'the decisions model refused to choose.',
    })
    const unnamedChat: LoopNamedCall = { command: 'chat', fields: { model: '', prompt: 'hi' } }
    expect(read(unnamedChat, done, [])).toEqual(failed(' finished and gave no text.'))
    const unnamedModel: LoopNamedCall = {
      command: 'decide',
      fields: {
        state: { line: 1 },
        instructions: 'Keep?',
        options: { keep: 'worth it', drop: null },
      },
    }
    expect(read(unnamedModel, done, answered({ type: 'refusal' }))).toEqual({
      ok: false,
      refused: true,
      text: 'the decisions model refused to choose.',
    })
  })

  it('is the products of a generation, and a failure when it made none', () => {
    const ref = { storage: 's', key: 'k', mediaType: 'image/png', bytes: '1', digest: 'd' }
    const image = { kind: 'sealed', block: { kind: 'image', ref, facts: { width: 8 } }, trims: [] }
    const bare = { kind: 'sealed', block: { kind: 'file', ref }, trims: [] }
    expect(read(generate, done, [image, bare])).toEqual({
      ok: true,
      products: [
        { kind: 'image', ref, facts: { width: 8 } },
        { kind: 'file', ref },
      ],
    })
    expect(read(generate, done, [])).toEqual(failed('g-1 finished and made nothing.'))
  })
})

describe('the live model of a live call', () => {
  const LIMITS = {
    instructionsTokens: '16384',
    historyMessages: '128',
    historyTokens: '8192',
    commandTokens: '500',
  }
  const liveProfile = (route: string) => ({
    identity: { scope: { kind: 'official' }, kind: 'live', route },
    adoption: { owner: 'models', name: route, revision: '1', digest: `d-${route}` },
    revision: '1',
    updatedAt: '2026-12-07T00:00:00.000Z',
    availability: 'active',
    definition: { kind: 'live', limits: LIMITS },
  })
  const choice = (route: string, selectable = true) => ({
    kind: 'resolved',
    profile: liveProfile(route),
    selectable,
    reasons: selectable ? [] : ['not-enabled'],
  })
  const listing = (...choices: unknown[]) => {
    const asked: unknown[] = []
    const profiles = () => ({
      list: async (input: unknown) => {
        asked.push(input)
        return succeed({ choices, selected: null, source: {} })
      },
      resolve: async (input: { route: string }) => {
        asked.push(input)
        const found = choices.find(
          each => (each as ReturnType<typeof choice>).profile.identity.route === input.route,
        )
        return succeed(found ?? { kind: 'absent', reason: 'unknown-name' })
      },
    })
    return { ...world({ profiles }), asked }
  }
  const live = (route: string) => ({
    ok: {
      kind: 'live',
      route,
      profile: liveProfile(route).adoption,
      limits: LIMITS,
    },
  })

  it('takes the one live model the principal can choose now when the call names none', async () => {
    const { calls, asked } = listing(choice('lab/live'), choice('lab/other', false))
    expect(await calls.live({ principal: 'p', tenant: 't' as never, model: null })).toEqual(
      live('lab/live'),
    )
    expect(asked).toEqual([
      {
        principal: 'p',
        tenant: 't',
        selected: null,
        required: expect.objectContaining({ kind: 'live' }),
      },
    ])
  })

  it('takes the first by name of several, and refuses when there is none', async () => {
    const several = listing(choice('lab/zeta'), choice('lab/alpha'), choice('lab/mid'))
    expect(await several.calls.live({ principal: 'p', tenant: 't' as never, model: null })).toEqual(
      live('lab/alpha'),
    )
    const none = listing(choice('lab/off', false))
    expect(await none.calls.live({ principal: 'p', tenant: 't' as never, model: null })).toEqual({
      ok: { kind: 'refused', text: 'no live model can be chosen now: the call names none.' },
    })
  })

  it('takes the model the call names when the principal can choose it', async () => {
    const { calls } = listing(choice('lab/live'), choice('lab/off', false))
    expect(await calls.live({ principal: 'p', tenant: 't' as never, model: 'lab/live' })).toEqual(
      live('lab/live'),
    )
    expect(await calls.live({ principal: 'p', tenant: 't' as never, model: 'lab/off' })).toEqual({
      ok: { kind: 'refused', text: 'lab/off is no live model you can choose now.' },
    })
  })

  it('passes media on to Model as the handshake of a direct call, which goes into the fixed request (C301)', async () => {
    const direct = { kind: 'live', media: { via: 'direct', handshake: 'hs-1' } }
    const lives = () => ({
      prepare: async (input: Record<string, unknown>) =>
        input['handshake'] === 'hs-1' ? succeed(direct) : succeed({ kind: 'live' }),
    })
    const { calls } = world({ lives })
    const media: LoopNamedCall = {
      command: 'live',
      fields: { model: 'v-1', instructions: 'be brief', media: 'hs-1' },
    }
    const formed = await calls.form({ ...(at as object), call: media } as never)
    expect(formed).toMatchObject(succeed({ kind: 'formed', request: direct }))
    expect('ok' in formed && formed.ok.kind === 'formed' ? formed.ok.request : null).toEqual(direct)
    const seen = world()
    await seen.calls.form({ ...(at as object), call: media } as never)
    expect(seen.prepared).toMatchObject([
      { model: 'v-1', instructions: 'be brief', handshake: 'hs-1' },
    ])
  })
})

describe('the decisions model of an opportunistic decide node', () => {
  const decisionProfile = (route: string) => ({
    identity: { scope: { kind: 'official' }, kind: 'decisions', route },
    adoption: { owner: 'models', name: route, revision: '1', digest: `d-${route}` },
    revision: '1',
    updatedAt: '2026-12-10T00:00:00.000Z',
    availability: 'active',
    definition: { kind: 'decisions', input: ['text'] },
  })
  const choice = (route: string, selectable = true) => ({
    kind: 'resolved',
    profile: decisionProfile(route),
    selectable,
    reasons: selectable ? [] : ['not-enabled'],
  })
  const listing = (...choices: unknown[]) => {
    const asked: unknown[] = []
    const profiles = () => ({
      list: async (input: unknown) => {
        asked.push(input)
        return succeed({ choices, selected: null, source: {} })
      },
    })
    return { ...world({ profiles }), asked }
  }

  it('picks the first selectable decisions model by route name, refuses when none is selectable, and fails when profiles are unavailable', async () => {
    const several = listing(
      choice('typesafe/jev-1.14'),
      choice('gpt-6-luna', false),
      choice('openai/gpt-6-luna-decisions'),
    )
    expect(await several.calls.decisions?.({ principal: 'p', tenant: 't' as never })).toEqual({
      ok: { kind: 'decisions', route: 'openai/gpt-6-luna-decisions' },
    })
    expect(several.asked).toEqual([
      {
        principal: 'p',
        tenant: 't',
        selected: null,
        required: {
          kind: 'decisions',
          modalities: { input: ['text'] },
          source: {
            owner: '@omne-harness/agent-host-local/named-call',
            record: 'decisions-model',
            revision: '1',
            digest: '7f0175186d5863abf31880abd1afab56acce28d6cd7d10377bbfacd271935400',
          },
        },
      },
    ])
    const middleLowest = listing(
      choice('typesafe/jev-1.14'),
      choice('gpt-6-luna'),
      choice('openai/gpt-6-luna-decisions'),
    )
    expect(await middleLowest.calls.decisions?.({ principal: 'p', tenant: 't' as never })).toEqual({
      ok: { kind: 'decisions', route: 'gpt-6-luna' },
    })
    const listFailed = world({
      profiles: () => ({
        list: async () => fail({ kind: 'unavailable', owner: 'm', diagnostic: 'down' }),
      }),
    })
    expect(await listFailed.calls.decisions?.({ principal: 'p', tenant: 't' as never })).toEqual(
      fail({
        kind: 'unavailable',
        owner: '@omne-harness/model',
        diagnostic: 'unavailable',
      }),
    )
    const none = listing(choice('gpt-6-luna', false))
    expect(await none.calls.decisions?.({ principal: 'p', tenant: 't' as never })).toEqual({
      ok: { kind: 'refused', text: 'no decisions model can be chosen now: the call names none.' },
    })
    const down = world({ profiles: () => undefined })
    expect(await down.calls.decisions?.({ principal: 'p', tenant: 't' as never })).toEqual(
      fail({
        kind: 'unavailable',
        owner: '@omne-harness/model',
        diagnostic: 'the model profiles cannot be reached now',
      }),
    )
  })
})

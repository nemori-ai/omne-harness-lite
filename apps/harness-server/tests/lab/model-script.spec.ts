import { requestContextRowConfig, selectionOf } from '../../src/rows/request-context/index.ts'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { askedIn } from '../../src/lab/model-gateway/asked.ts'
import { interfacePath } from '../../src/lab/model-gateway/wire.ts'
import { resolveLocations } from '../../src/local/locations.ts'
import { localOperatorLayer } from '../../src/local/operator-defaults.ts'
import { captureShellEnvironment } from '../../src/local/settings.ts'
import {
  answeredBy,
  fittingStep,
  generatedText,
  parseModelScript,
  scriptedAnswer,
  withCompactionTrigger,
  withKeepAlive,
  withReloadShare,
  withRequestBytes,
  withWarmFirstWait,
  withModelRoute,
  type ModelScript,
} from '../../src/lab/model-gateway/script.ts'
import { distributionPath } from '../r9/support.ts'

const CHAT = '/api/v1/chat/completions'
const chat = (...texts: string[]) =>
  JSON.stringify({ model: 'openai/m', messages: texts.map(content => ({ role: 'user', content })) })
const asked = (body: string) => ({
  index: 0,
  method: 'POST',
  origin: 'https://openrouter.ai',
  rawBody: body,
  path: CHAT,
  spoken: interfacePath(CHAT, body),
  ...askedIn(CHAT, body),
})
const frames = (body: string): unknown[] =>
  body
    .split('\n\n')
    .filter(part => part.startsWith('data: ') && part !== 'data: [DONE]')
    .map(part => JSON.parse(part.slice(6)) as unknown)

const SCRIPT: ModelScript = parseModelScript(
  JSON.stringify({
    steps: [
      {
        when: { has: ['整理待办'], lacks: ['call_list'] },
        call: [{ id: 'call_list', tool: 'Files', arguments: { command: 'list', params: {} } }],
      },
      { when: { has: ['整理待办', 'call_list'] }, say: '整理好了。' },
      { when: {}, say: '我在。' },
    ],
    judgings: [
      { when: { has: ['还没做完'] }, criterion: 'no-evidence' },
      { when: {}, criterion: 'holds', rule: 'kept', exit: 0.02 },
    ],
  }),
)

describe('the text a script generates', () => {
  it('has exactly the bytes asked for, whatever the size, and is the same for the same seed', () => {
    for (const bytes of [1, 2, 7, 256, 4096, 65_537])
      expect(Buffer.byteLength(generatedText(3, bytes))).toBe(bytes)
    expect(generatedText(3, 4096)).toBe(generatedText(3, 4096))
    expect(generatedText(3, 4096)).not.toBe(generatedText(4, 4096))
  })

  it('is plain words: it holds no digit and no mark a script could find its steps by', () => {
    expect(generatedText(1, 8192)).toMatch(/^[a-z ]+\.$/u)
  })

  it('is whole words of a small vocabulary with one space between them, cut where the bytes end', () => {
    const words = generatedText(1, 8192).slice(0, -1).split(' ')
    const whole = words.slice(0, -1)
    expect(whole.every(word => /^[a-z]{4,6}$/u.test(word))).toBe(true)
    expect(new Set(whole).size).toBe(24)
    expect(generatedText(2, 1)).toBe('.')
  })

  it('answers a step with generated text of the size it names, after the reasoning it names', () => {
    const script = parseModelScript(
      JSON.stringify({
        steps: [
          {
            when: { has: ['long'] },
            text: { seed: 5, bytes: 2000 },
            reasoning: { seed: 6, bytes: 3000 },
          },
          {
            when: { has: ['think'] },
            call: [{ id: 'call_a', tool: 'Files', arguments: {} }],
            reasoning: { seed: 7, bytes: 100 },
          },
        ],
      }),
    )
    const said = frames(scriptedAnswer(script, asked(chat('long'))).body) as {
      choices: {
        delta: { content?: string; reasoning_details?: { data: string; type: string }[] }
      }[]
    }[]
    expect(said[0]?.choices[0]?.delta.reasoning_details).toEqual([
      {
        type: 'reasoning.encrypted',
        id: 'rs_lab_6',
        index: 0,
        format: 'openai-responses-v1',
        data: generatedText(6, 3000),
      },
    ])
    expect(said[1]?.choices[0]?.delta.content).toBe(generatedText(5, 2000))
    const called = frames(scriptedAnswer(script, asked(chat('think'))).body) as {
      choices: { delta: Record<string, unknown>; finish_reason?: string }[]
    }[]
    expect(Object.keys(called[0]?.choices[0]?.delta ?? {})).toEqual(['reasoning_details'])
    expect(Object.keys(called[1]?.choices[0]?.delta ?? {})).toEqual(['tool_calls'])
    expect(called[2]?.choices[0]?.finish_reason).toBe('tool_calls')
  })

  it('counts what it read and wrote when the script asks for it, four bytes to a token, in a last frame as an upstream does', () => {
    const steps = [
      {
        when: { has: ['long'] },
        text: { seed: 5, bytes: 2000 },
        reasoning: { seed: 6, bytes: 3000 },
      },
      { when: { has: ['think'] }, call: [{ id: 'call_a', tool: 'Files', arguments: {} }] },
    ]
    const counting = parseModelScript(JSON.stringify({ steps, usage: true }))
    const usageOf = (script: ModelScript, body: string) =>
      (frames(scriptedAnswer(script, asked(body)).body) as { usage?: object }[]).flatMap(frame =>
        frame.usage === undefined ? [] : [frame.usage],
      )
    const long = chat('long')
    const said = frames(scriptedAnswer(counting, asked(long)).body) as { usage?: object }[]
    expect(said.at(-1)).toEqual({
      choices: [],
      usage: {
        prompt_tokens: Math.ceil(Buffer.byteLength(long) / 4),
        prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
        completion_tokens: 1250,
        completion_tokens_details: { reasoning_tokens: 750 },
        cost: 0,
      },
    })
    const think = chat('think', '你好')
    const called = JSON.stringify(steps[1]?.call?.[0]?.arguments)
    expect(usageOf(counting, think)).toEqual([
      {
        prompt_tokens: Math.ceil(Buffer.byteLength(think) / 4),
        prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
        completion_tokens: Math.ceil(Buffer.byteLength(called) / 4),
        completion_tokens_details: { reasoning_tokens: 0 },
        cost: 0,
      },
    ])
    const silent = parseModelScript(JSON.stringify({ steps }))
    expect(silent.usage).toBe(false)
    expect(usageOf(silent, long)).toEqual([])
  })

  it('says which step answers a request: the first that fits, none for a judging or when nothing fits', () => {
    expect(fittingStep(SCRIPT, asked(chat('请整理待办')))).toBe(0)
    expect(fittingStep(SCRIPT, asked(chat('请整理待办', 'call_list')))).toBe(1)
    expect(fittingStep(SCRIPT, asked(chat('别的')))).toBe(2)
    const none = parseModelScript('{"steps":[{"when":{"has":["x"]},"say":"a"}]}')
    expect(fittingStep(none, asked(chat('别的')))).toBeNull()
    expect(fittingStep(SCRIPT, asked(JSON.stringify({ questions: {} })))).toBeNull()
  })

  it('refuses the reasoning state a request carries, as the upstream does, where a step says so; a request that carries none is answered by the next step that fits', () => {
    const refusing = parseModelScript(
      JSON.stringify({
        steps: [
          { when: { has: ['别的'] }, refuse: 'reasoning' },
          { when: {}, say: '好' },
        ],
        usage: true,
      }),
    )
    const carried = JSON.stringify({
      model: 'm',
      messages: [
        { role: 'user', content: '别的' },
        {
          role: 'assistant',
          content: '好',
          reasoning_details: [{ type: 'reasoning.encrypted', id: 'rs_1', index: 0, data: 'x' }],
        },
        { role: 'user', content: '再来' },
      ],
    })
    let counted = 0
    const refused = answeredBy(refusing, asked(carried), () => {
      counted += 1
      return undefined
    })
    expect(refused.step).toBe(0)
    expect(refused.answer).toEqual({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({
        type: 'error',
        error: {
          type: 'invalid_request_error',
          message: 'messages.1.content.0: Invalid `signature` in `thinking` block',
        },
      }),
    })
    // A refused request leaves nothing upstream: the simulation is not asked what it read or wrote.
    expect(counted).toBe(0)
    const bare = answeredBy(refusing, asked(chat('别的')), () => {
      counted += 1
      return undefined
    })
    expect(bare.step).toBe(1)
    expect(bare.answer.status).toBe(200)
    expect(counted).toBe(1)
    expect(fittingStep(refusing, asked(chat('没有这个词')))).toBe(1)
    const step = (given: object) => JSON.stringify({ steps: [{ when: {}, ...given }] })
    expect(() => parseModelScript(step({ refuse: 'reasoning', say: 'a' }))).toThrow(
      /a step that refuses answers nothing else/u,
    )
    expect(() => parseModelScript(step({ refuse: 'everything' }))).toThrow(/model script/u)
  })

  it('says how long the upstream takes to answer a step that names it, and tells the simulation before it answers', () => {
    const slow = parseModelScript(
      JSON.stringify({
        steps: [
          { when: { has: ['慢'] }, say: '好', delayMs: 1500 },
          { when: {}, say: '好' },
        ],
        usage: true,
      }),
    )
    const told: number[] = []
    const tell = (delayMs: number) => {
      told.push(delayMs)
      return undefined
    }
    expect(answeredBy(slow, asked(chat('慢')), tell).delayMs).toBe(1500)
    expect(answeredBy(slow, asked(chat('快')), tell).delayMs).toBe(0)
    expect(told).toEqual([1500, 0])
    const step = (given: object) => JSON.stringify({ steps: [{ when: {}, say: 'a', ...given }] })
    for (const delayMs of [-1, 1.5, 60_001])
      expect(() => parseModelScript(step({ delayMs }))).toThrow(/model script/u)
    expect(parseModelScript(step({ delayMs: 60_000 })).steps).toHaveLength(1)
  })

  it('refuses a step that both says and generates, that only reasons, or names text of no size', () => {
    const step = (given: object) => JSON.stringify({ steps: [{ when: {}, ...given }] })
    expect(() => parseModelScript(step({ say: 'a', text: { seed: 1, bytes: 10 } }))).toThrow(
      /does not both say and generate/u,
    )
    expect(() => parseModelScript(step({ text: { seed: 1, bytes: 0 } }))).toThrow(/model script/u)
    expect(() => parseModelScript(step({ call: [] }))).toThrow(/model script/u)
    expect(() => parseModelScript(step({ reasoning: { seed: 1, bytes: 10 } }))).toThrow(
      /does not both say and generate/u,
    )
    const both = { say: 'a', call: [{ id: 'call_a', tool: 'Files', arguments: {} }] }
    expect(parseModelScript(step(both)).steps).toHaveLength(1)
  })
})

describe('a model script of the lab assembly', () => {
  it('names the provider the model of the request is served by: a model record refuses an answer of another provider', () => {
    const haiku = JSON.stringify({
      model: 'anthropic/claude-haiku-5.5',
      messages: [{ role: 'user', content: '你好' }],
    })
    expect(frames(scriptedAnswer(SCRIPT, asked(haiku)).body)[0]).toMatchObject({
      model: 'anthropic/claude-haiku-5.5',
      provider: 'Anthropic',
    })
  })

  it('reports the provider the script names, for a model record that pins another provider than the default', () => {
    const pinned = parseModelScript(
      JSON.stringify({ steps: [{ when: {}, say: '好了。' }], reports: 'DeepInfra' }),
    )
    const flash = JSON.stringify({
      model: 'deepseek/deepseek-v4.1-flash',
      messages: [{ role: 'user', content: '你好' }],
    })
    expect(frames(scriptedAnswer(pinned, asked(flash)).body)[0]).toEqual({
      model: 'deepseek/deepseek-v4.1-flash',
      provider: 'DeepInfra',
      choices: [{ delta: { content: '好了。' } }],
    })
    expect(frames(scriptedAnswer(SCRIPT, asked(flash)).body)[0]).toMatchObject({
      provider: 'OpenAI',
    })
  })

  it('answers a request with the first step whose words are all in it and whose barred words are not', () => {
    const first = scriptedAnswer(SCRIPT, asked(chat('请整理待办')))
    expect(first).toMatchObject({ status: 200, contentType: 'text/event-stream' })
    expect(frames(first.body)).toEqual([
      {
        model: 'openai/m',
        provider: 'OpenAI',
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'call_list',
                  type: 'function',
                  function: { name: 'Files', arguments: '{"command":"list","params":{}}' },
                },
              ],
            },
          },
        ],
      },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ])
    const second = scriptedAnswer(SCRIPT, asked(chat('请整理待办', 'call_list 的结果')))
    expect(frames(second.body)).toEqual([
      { model: 'openai/m', provider: 'OpenAI', choices: [{ delta: { content: '整理好了。' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ])
    expect(second.body.endsWith('data: [DONE]\n\n')).toBe(true)
    expect(frames(scriptedAnswer(SCRIPT, asked(chat('你好'))).body)[0]).toMatchObject({
      choices: [{ delta: { content: '我在。' } }],
    })
  })

  it('fills a call with what the step captures from the request: the last match, or the mark where none', () => {
    const script = parseModelScript(
      JSON.stringify({
        steps: [
          {
            when: { has: ['call_open'] },
            captures: { tab: 'tab=([0-9a-z]+[.][0-9]+[.][0-9]+)' },
            call: [
              {
                id: 'call_read',
                tool: 'Browser',
                arguments: { command: 'read', params: { tab: '{{tab}}', what: 'text' } },
              },
            ],
          },
        ],
      }),
    )
    const argumentsOf = (body: string) =>
      (
        frames(scriptedAnswer(script, asked(body)).body)[0] as {
          choices: [{ delta: { tool_calls: [{ function: { arguments: string } }] } }]
        }
      ).choices[0].delta.tool_calls[0].function.arguments
    expect(argumentsOf(chat('call_open done Browser open tab=a1.1.1', 'tab=b2.1.3 later'))).toBe(
      '{"command":"read","params":{"tab":"b2.1.3","what":"text"}}',
    )
    expect(argumentsOf(chat('call_open refused'))).toBe(
      '{"command":"read","params":{"tab":"{{tab}}","what":"text"}}',
    )
  })

  it('says so in the reply when no step fits, so a journey reads why the agent did nothing', () => {
    const none = parseModelScript(JSON.stringify({ steps: [{ when: { has: ['x'] }, say: 'y' }] }))
    expect(frames(scriptedAnswer(none, asked(chat('你好'))).body)[0]).toMatchObject({
      choices: [{ delta: { content: 'model script: no step fits this request' } }],
    })
  })

  it('answers a judging by its first fitting rule: every criterion, every rule and every exit of the request', () => {
    const judging = (state: string) =>
      JSON.stringify({
        model: 'openai/judge',
        state,
        questions: {
          A1: { type: 'choice', criteria: { holds: '', fails: '', 'no-evidence': '' } },
          N1: { type: 'choice', criteria: { kept: '', broken: '', unclear: '' } },
          A2: { type: 'noul' },
          X1: { type: 'noul' },
          U1: { type: 'choice', criteria: { none: '', blocked: '' } },
        },
      })
    const settled = scriptedAnswer(SCRIPT, asked(judging('做完了')))
    expect(settled).toMatchObject({ status: 200, contentType: 'application/json' })
    expect(JSON.parse(settled.body)).toEqual({
      model: 'openai/judge',
      provider: 'OpenAI',
      answers: {
        A1: { type: 'choice', choice: 'holds', probabilities: { holds: 0.97 } },
        A2: { type: 'noul', noul: 0.97 },
        N1: { type: 'choice', choice: 'kept', probabilities: { kept: 0.97 } },
        X1: { type: 'noul', noul: 0.02 },
        U1: { type: 'choice', choice: 'none', probabilities: { none: 0.97 } },
      },
      usage: { input_tokens: 120, output_tokens: 8, cost: 0 },
    })
    const open = JSON.parse(scriptedAnswer(SCRIPT, asked(judging('还没做完'))).body) as {
      answers: Record<string, { choice?: string; noul?: number }>
    }
    expect([
      open.answers['A1']?.choice,
      open.answers['A2']?.noul,
      open.answers['N1']?.choice,
      open.answers['X1']?.noul,
    ]).toEqual(['no-evidence', 0.030000000000000027, 'kept', 0.01])
  })

  it('answers nothing to a judging no rule fits: the judge is then unavailable, not wrong', () => {
    const bare = parseModelScript(JSON.stringify({ steps: [] }))
    const body = JSON.stringify({ model: 'm', state: {}, questions: { A1: { type: 'noul' } } })
    expect(
      (JSON.parse(scriptedAnswer(bare, asked(body)).body) as { answers: unknown }).answers,
    ).toEqual({})
  })

  it.each([
    ['not JSON', '{'],
    ['no steps', '{}'],
    ['a step that neither says nor calls', '{"steps":[{"when":{}}]}'],
    ['a step that both says and calls', '{"steps":[{"when":{},"say":"a","call":[]}]}'],
    ['a member it does not know', '{"steps":[],"extra":1}'],
  ])('refuses a script that is %s, naming what is wrong', (_, text) => {
    expect(() => parseModelScript(text)).toThrow(/model script/u)
  })

  it('says where a script is wrong and what a step may be', () => {
    expect(() => parseModelScript('{"steps":[{"when":{},"say":"a"},{"when":{}}]}')).toThrow(
      /a step says a sentence \(say\) or generated text \(text\), calls tools \(call\), or says and then calls[\s\S]*steps\[1\]/u,
    )
  })
})

const pad = (value: number): string => String(value).padStart(4, '0')
const roundMark = (round: number): string => `lm_r${pad(round)}`
const callMark = (round: number, step: number, call: number): string =>
  `${roundMark(round)}_s${pad(step)}_c${pad(call)}`
const callsOf = (round: number, step: number, count: number) =>
  Array.from({ length: count }, (_, at) => ({
    id: callMark(round, step, at + 1),
    tool: 'Files',
    arguments: { command: 'list', params: {} },
  }))
type Shape = readonly (readonly number[])[]
const closing = (round: number) => ({ say: `finished round ${String(round)}` })

function byRules(shape: Shape): ModelScript {
  const steps: object[] = []
  shape.forEach((counts, at) => {
    const round = at + 1
    counts.forEach((count, index) => {
      const step = index + 1
      const before = step === 1 ? roundMark(round) : callMark(round, step - 1, 1)
      steps.push({
        when: { has: [before], lacks: [callMark(round, step, 1)] },
        call: callsOf(round, step, count),
      })
    })
    const last = counts.length === 0 ? roundMark(round) : callMark(round, counts.length, 1)
    steps.push({ when: { has: [last], lacks: [roundMark(round + 1)] }, ...closing(round) })
  })
  return parseModelScript(JSON.stringify({ steps: steps.reverse() }))
}

function byFollow(shape: Shape): ModelScript {
  const after: Record<string, object> = {}
  shape.forEach((counts, at) => {
    const round = at + 1
    const answerOf = (step: number) =>
      step > counts.length ? closing(round) : { call: callsOf(round, step, counts[step - 1] ?? 1) }
    after[roundMark(round)] = answerOf(1)
    counts.forEach((count, index) => {
      for (let call = 1; call <= count; call += 1)
        after[callMark(round, index + 1, call)] = answerOf(index + 2)
    })
  })
  return parseModelScript(JSON.stringify({ steps: [], follow: { prefix: 'lm_', after } }))
}

function seeded(seed: number): (below: number) => number {
  let state = (seed * 2654435761 + 1) >>> 0
  return below => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state % below
  }
}

describe('a script that answers by the last mark of a request (follow)', () => {
  const FOLLOW = parseModelScript(
    JSON.stringify({
      steps: [{ when: { has: ['Summarize'] }, text: { seed: 9, bytes: 40 } }],
      follow: {
        prefix: 'lm_',
        after: {
          lm_r0001: { call: callsOf(1, 1, 2) },
          lm_r0001_s0001_c0001: { say: 'done' },
          lm_r0001_s0001_c0002: { say: 'done' },
        },
      },
    }),
  )
  const contentOf = (script: ModelScript, body: string): unknown =>
    (
      frames(scriptedAnswer(script, asked(body)).body) as {
        choices: { delta: Record<string, unknown> }[]
      }[]
    )[0]?.choices[0]?.delta

  it('answers with the entry of the mark that comes last in the request, whichever call of the step it is', () => {
    expect(Object.keys(contentOf(FOLLOW, chat('please work lm_r0001')) ?? {})).toEqual([
      'tool_calls',
    ])
    for (const last of ['lm_r0001_s0001_c0001', 'lm_r0001_s0001_c0002'])
      expect(contentOf(FOLLOW, chat('please work lm_r0001', 'lm_r0001_s0001_c0002', last))).toEqual(
        { content: 'done' },
      )
  })

  it('passes over a word that begins like a mark and is not in the table', () => {
    expect(contentOf(FOLLOW, chat('lm_r0001_s0001_c0001', 'see lm_other and lm_r0001x'))).toEqual({
      content: 'done',
    })
    expect(contentOf(FOLLOW, chat('lm_other only'))).toEqual({
      content: 'model script: no step fits this request',
    })
  })

  it('lets a rule of steps answer first, and numbers its own entries after the rules', () => {
    const summary = chat('lm_r0001', 'Summarize the conversation')
    expect(contentOf(FOLLOW, summary)).toEqual({ content: generatedText(9, 40) })
    expect(fittingStep(FOLLOW, asked(summary))).toBe(0)
    expect(fittingStep(FOLLOW, asked(chat('lm_r0001')))).toBe(1)
    expect(fittingStep(FOLLOW, asked(chat('lm_r0001', 'lm_r0001_s0001_c0002')))).toBe(3)
    expect(fittingStep(FOLLOW, asked(chat('nothing')))).toBeNull()
  })

  it('refuses a table with a mark that does not begin with the prefix or holds a character a mark cannot', () => {
    const table = (after: object) => JSON.stringify({ steps: [], follow: { prefix: 'lm_', after } })
    expect(() => parseModelScript(table({ mk_1: { say: 'a' } }))).toThrow(
      /every mark of follow begins with its prefix/u,
    )
    expect(() => parseModelScript(table({ 'lm_a-b': { say: 'a' } }))).toThrow(
      /every mark of follow begins with its prefix/u,
    )
    expect(() => parseModelScript(table({ lm_1: { when: {}, say: 'a' } }))).toThrow(/model script/u)
  })

  it('answers every request of a random session as the rules of the same session do, also when only the tail of the history is left', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const next = seeded(seed)
      const shape = Array.from({ length: 1 + next(4) }, () =>
        Array.from({ length: next(6) }, () => 1 + next(3)),
      )
      const rules = byRules(shape)
      const follow = byFollow(shape)
      let history: string[] = []
      const same = (): void => {
        const kept = next(3) === 0 ? history.slice(-1) : history
        const body = chat(...kept)
        expect(scriptedAnswer(follow, asked(body)).body, `seed ${String(seed)}`).toBe(
          scriptedAnswer(rules, asked(body)).body,
        )
      }
      shape.forEach((counts, at) => {
        const round = at + 1
        history = [...history, `please work ${roundMark(round)}`]
        counts.forEach((count, index) => {
          same()
          const marks = callsOf(round, index + 1, count).map(call => call.id)
          const turned = next(2) === 0 ? marks : [...marks].reverse()
          history = [...history, turned.map(mark => `result of ${mark}`).join('\n')]
        })
        same()
        history = [...history, closing(round).say]
      })
    }
  })

  it('says text and calls tools in one step: the text first, then the calls, and counts both', () => {
    const steps = [
      {
        when: { has: ['both'] },
        text: { seed: 2, bytes: 400 },
        call: [{ id: 'call_b', tool: 'Files', arguments: { command: 'list' } }],
      },
    ]
    const script = parseModelScript(JSON.stringify({ steps, usage: true }))
    const sent = frames(scriptedAnswer(script, asked(chat('both'))).body) as {
      choices: { delta: Record<string, unknown>; finish_reason?: string }[]
      usage?: { completion_tokens: number }
    }[]
    expect(sent[0]?.choices[0]?.delta).toEqual({ content: generatedText(2, 400) })
    expect(Object.keys(sent[1]?.choices[0]?.delta ?? {})).toEqual(['tool_calls'])
    expect(sent[2]?.choices[0]?.finish_reason).toBe('tool_calls')
    const called = JSON.stringify(steps[0]?.call[0]?.arguments)
    expect(sent.at(-1)?.usage?.completion_tokens).toBe(100 + Math.ceil(called.length / 4))
  })
})

describe('the operator layer with the model route of the lab gateway', () => {
  const located = resolveLocations({
    platform: 'linux',
    env: { OMNE_SERVER_HOME: '/h' },
    home: '/u',
  })
  if (located.kind !== 'located') throw new Error('fixture')
  const local = localOperatorLayer({
    platform: 'linux',
    distribution: JSON.parse(readFileSync(distributionPath, 'utf8')) as unknown,
    shutdownDeadlineMs: 5000,
    locations: located.locations,
    settings: {
      version: 1,
      port: 8965,
      workspace: '/work',
      shell: '/bin/bash',
      shellEnvironment: captureShellEnvironment('linux', { PATH: '/usr/bin', HOME: '/u' }),
    },
  })
  const sendingOf = (layer: typeof local) =>
    layer.ops.find(op => op.id === 'model-records')?.config as {
      sendStage: { endpoints: unknown; network: unknown }
    }

  it('points every endpoint of the release provider at the gateway, in the layer the local server really builds, and leaves the rest as it was', () => {
    const url = 'https://127.0.0.1:9/api/v1/chat/completions'
    const routed = withModelRoute(local, url)
    expect(sendingOf(local).sendStage.endpoints).toEqual({})
    expect(sendingOf(routed).sendStage.endpoints).toEqual({ openrouter: url })
    expect(sendingOf(routed).sendStage.network).toEqual(sendingOf(local).sendStage.network)
    const others = (layer: typeof local) => layer.ops.filter(op => op.id !== 'model-records')
    expect(others(routed)).toEqual(others(local))
    const { sendStage: _was, ...rest } = sendingOf(local) as Record<string, unknown>
    const { sendStage: _now, ...kept } = sendingOf(routed) as Record<string, unknown>
    expect(kept).toEqual(rest)
  })

  it('sets the share before a reload on the request-context row, and nothing else of the layer', () => {
    const rowOf = (layer: typeof local) =>
      layer.ops.find(op => op.id === 'request-context')?.config as Record<string, unknown>
    const set = withReloadShare(local, '25')
    expect(rowOf(local)).not.toHaveProperty('compactionReloadPercent')
    expect(rowOf(set)).toEqual({ ...rowOf(local), compactionReloadPercent: '25' })
    const others = (layer: typeof local) => layer.ops.filter(op => op.id !== 'request-context')
    expect(others(set)).toEqual(others(local))
    for (const percent of ['101', '2.5', 'half', '', '05', '1000', ' 5', '5 ', '5x', 'x5'])
      expect(() => withReloadShare(local, percent)).toThrow(
        `compaction before reload: ${percent} is not a whole percent from 0 to 100`,
      )
    for (const percent of ['0', '1', '9', '10', '99', '100'])
      expect(rowOf(withReloadShare(local, percent))['compactionReloadPercent']).toBe(percent)
    const bare = { ops: local.ops.filter(op => op.id !== 'request-context') }
    expect(() => withReloadShare(bare, '25')).toThrow(
      'the operator layer has no request-context row',
    )
  })

  it('the request-context row turns that share into the default strategies with it, and takes no selection beside it', () => {
    expect(selectionOf({})).toBeUndefined()
    const given = { compaction: 'x' }
    expect(selectionOf({ selection: given })).toBe(given)
    const made = selectionOf({ compactionReloadPercent: '25' }) as {
      compaction: { implementation: string; config: Record<string, unknown> }
      representation: { implementation: string }
    }
    expect(made.compaction).toEqual({
      implementation: 'default',
      config: { triggerPercent: null, headroomTokens: null, reloadPercent: '25' },
    })
    expect(made.representation.implementation).toBe('default')
    expect(() => selectionOf({ selection: given, compactionReloadPercent: '25' })).toThrow(
      'exclude each other',
    )
    const parsed = (value: string) =>
      requestContextRowConfig.safeParse({ compactionReloadPercent: value }).success
    expect(['0', '40', '100'].map(parsed)).toEqual([true, true, true])
    expect(['101', '4.5', '', '040'].map(parsed)).toEqual([false, false, false, false])
  })

  it('replaces the margin a chain is kept warm by, and nothing else of the layer', () => {
    const hostOf = (layer: typeof local) =>
      (layer.ops.find(op => op.id === 'model-host')?.config ?? {}) as Record<string, unknown>
    const runtimeOf = (layer: typeof local) => hostOf(layer)['runtime'] as Record<string, unknown>
    const near = withKeepAlive(local, { marginMs: 3_570_000, most: 1 })
    expect(runtimeOf(local)['keepAlive']).toEqual({
      marginMs: 120_000,
      spareMs: 15_000,
      most: 19,
    })
    expect(runtimeOf(near)['keepAlive']).toEqual({ marginMs: 3_570_000, spareMs: 15_000, most: 1 })
    expect({ ...runtimeOf(near), keepAlive: null }).toEqual({
      ...runtimeOf(local),
      keepAlive: null,
    })
    expect(near.ops.filter(op => op.id !== 'model-host')).toEqual(
      local.ops.filter(op => op.id !== 'model-host'),
    )
    // Only the runtime of that row changes: everything else it is configured with stays.
    expect({ ...hostOf(near), runtime: null }).toEqual({ ...hostOf(local), runtime: null })
    for (const margin of [-1, 1.5, Number.NaN])
      expect(() => withKeepAlive(local, { marginMs: margin })).toThrow('keep-alive: marginMs')
    expect(() => withKeepAlive({ ops: [] }, { most: 1 })).toThrow(
      'keep-alive: the operator layer has no runtime in model-host',
    )
  })

  it('replaces the share of the window at which a compaction is due in the two rows that hold it, and nothing else of the layer', () => {
    const profilesOf = (layer: typeof local) =>
      (sendingOf(layer).sendStage as unknown as { profiles: Record<string, unknown> }).profiles
    const rowOf = (layer: typeof local) =>
      layer.ops.find(op => op.id === 'model-profiles')?.config as Record<string, unknown>
    const lowered = withCompactionTrigger(local, '3')
    expect(profilesOf(local)['compactionTriggerPercent']).toBe('95')
    expect(profilesOf(lowered)).toEqual({ ...profilesOf(local), compactionTriggerPercent: '3' })
    expect(rowOf(lowered)).toEqual({ ...rowOf(local), compactionTriggerPercent: '3' })
    expect(sendingOf(lowered).sendStage.network).toEqual(sendingOf(local).sendStage.network)
    const others = (layer: typeof local) =>
      layer.ops.filter(op => op.id !== 'model-records' && op.id !== 'model-profiles')
    expect(others(lowered)).toEqual(others(local))
    for (const percent of ['0', '101', '2.5', 'half', '', '05', '1000', ' 5', '5 ', '5x', 'x5'])
      expect(() => withCompactionTrigger(local, percent)).toThrow(
        `compaction trigger: ${percent} is not a whole percent from 1 to 100`,
      )
    for (const percent of ['1', '9', '10', '99', '100'])
      expect(profilesOf(withCompactionTrigger(local, percent))['compactionTriggerPercent']).toBe(
        percent,
      )
    expect(() => withCompactionTrigger({ ops: [] }, '3')).toThrow(
      'compaction trigger: the operator layer has no send stage in model-records',
    )
    const lone = { ops: local.ops.filter(op => op.id !== 'model-profiles') }
    expect(() => withCompactionTrigger(lone, '3')).toThrow(/model-profiles/u)
  })

  it('replaces the most bytes a model request may be in the row that sends, and nothing else of the layer', () => {
    const limitsOf = (layer: typeof local) =>
      (sendingOf(layer).sendStage as unknown as { transportLimits: Record<string, unknown> })
        .transportLimits
    const lowered = withRequestBytes(local, '262144')
    expect(limitsOf(local)['maxRequestBytes']).toBe(33_554_432)
    expect(limitsOf(lowered)).toEqual({ ...limitsOf(local), maxRequestBytes: 262_144 })
    const others = (layer: typeof local) => layer.ops.filter(op => op.id !== 'model-records')
    expect(others(lowered)).toEqual(others(local))
    const { transportLimits: _was, ...rest } = sendingOf(local).sendStage as Record<string, unknown>
    const { transportLimits: _now, ...kept } = sendingOf(lowered).sendStage as Record<
      string,
      unknown
    >
    expect(kept).toEqual(rest)
    for (const bytes of ['0', '-1', '2.5', 'many', '', '05', ' 5', '5 ', '5x', '1e3'])
      expect(() => withRequestBytes(local, bytes)).toThrow(
        `request bytes: ${bytes} is not a whole number of bytes above 0`,
      )
    expect(limitsOf(withRequestBytes(local, '1'))['maxRequestBytes']).toBe(1)
    expect(() => withRequestBytes({ ops: [] }, '3')).toThrow(
      'request bytes: the operator layer has no send stage in model-records',
    )
  })

  it('sets how long a first request waits for another that writes the same beginning, takes the wait away at 0, and nothing else of the layer', () => {
    const waitOf = (layer: typeof local) =>
      (sendingOf(layer).sendStage as unknown as { warmFirst?: unknown }).warmFirst
    expect(waitOf(local)).toEqual({ waitMs: 5000 })
    expect(waitOf(withWarmFirstWait(local, '30000'))).toEqual({ waitMs: 30_000 })
    const off = withWarmFirstWait(local, '0')
    expect('warmFirst' in (sendingOf(off).sendStage as object)).toBe(false)
    const others = (layer: typeof local) => layer.ops.filter(op => op.id !== 'model-records')
    expect(others(off)).toEqual(others(local))
    const { warmFirst: _was, ...rest } = sendingOf(local).sendStage as Record<string, unknown>
    expect(sendingOf(off).sendStage).toEqual(rest)
    for (const ms of ['-1', '2.5', 'long', '', '05', ' 5', '1e3'])
      expect(() => withWarmFirstWait(local, ms)).toThrow(
        `warm first wait: ${ms} is not a whole number of milliseconds`,
      )
    expect(() => withWarmFirstWait({ ops: [] }, '3')).toThrow(
      'warm first wait: the operator layer has no send stage in model-records',
    )
  })

  it('refuses a layer without the row that sends, or without its send stage: the script would never be asked', () => {
    const without = { ops: local.ops.filter(op => op.id !== 'model-records') }
    expect(() => withModelRoute(without, 'https://x')).toThrow(
      'model script: the operator layer has no send stage in model-records',
    )
    const bare = {
      ops: [{ kind: 'replace' as const, id: 'model-records', config: { owners: [] } }],
    }
    expect(() => withModelRoute(bare, 'https://x')).toThrow(/send stage/u)
  })
})

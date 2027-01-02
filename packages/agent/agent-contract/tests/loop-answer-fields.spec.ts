import { describe, expect, it } from 'vitest'
import { LOOP_DEFINITION_CATALOG, parseLoopGraph } from '@omne-harness/agent-contract'

const SHAPE = {
  type: 'object',
  properties: {
    pass: { type: 'boolean' },
    notes: {
      type: 'array',
      items: {
        type: 'object',
        properties: { line: { type: 'integer' } },
        required: ['line'],
        additionalProperties: false,
      },
    },
  },
  required: ['pass', 'notes'],
  additionalProperties: false,
}
const ends = (good: string, others: readonly string[], when: string) => ({
  [good]: [{ when, to: 'end' }, { to: 'end' }],
  ...Object.fromEntries(others.map(name => [name, { to: 'end' }])),
})
const agent = (when: string, more: Record<string, unknown> = { shape: SHAPE }) => ({
  kind: 'agent',
  agent: "'reviewer'",
  instruction: "'review it'",
  ...more,
  exits: ends('report', ['failed', 'withdrawn', 'blocked'], when),
})
const workflow = (when: string) => ({
  kind: 'workflow',
  name: "'triage'",
  input: "'go'",
  exits: ends('result', ['failed', 'withdrawn', 'blocked'], when),
})
const chat = (when: string, more: Record<string, unknown> = { output: SHAPE }) => ({
  kind: 'chat',
  model: "'openai/gpt-6.2-sol'",
  prompt: "'judge it'",
  ...more,
  exits: ends('reply', ['failed', 'blocked'], when),
})

function problemsOf(ask: Record<string, unknown>): readonly string[] {
  const graph = {
    start: 'take',
    vars: { round: 0, xs: [] },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'ask' } } },
      ask,
      end: { kind: 'finish', exits: { vetoed: { to: 'end', back: 'budget' } } },
    },
  }
  const parsed = parseLoopGraph(graph, LOOP_DEFINITION_CATALOG)
  return 'ok' in parsed ? [] : parsed.failure.map(({ code, reason }) => `${code}: ${reason}`)
}

describe('a field an answer is known not to have', () => {
  it('is refused before the graph runs, with the fields there are', () => {
    expect(problemsOf(agent('answer.data.pass || round >= 3'))).toEqual([
      'invalid-expression: answer.data.pass || round >= 3: answer.data has no field pass; it has dispatch, session, state, report, reportIs, truncated, value, changes, without, expectation; the pass of shape is answer.data.value.pass',
    ])
    expect(problemsOf(workflow('answer.data.total > 1'))).toEqual([
      expect.stringContaining('answer.data has no field total'),
    ])
  })

  it('is refused below a text, which has none', () => {
    expect(problemsOf(agent('answer.data.report.pass'))).toEqual([
      expect.stringContaining('answer.data.report has no field pass; it is no object'),
    ])
  })

  it.each([
    ['whose name every object inherits', agent('answer.data.value.constructor')],
    ['in the value read by the shape', agent('answer.data.value.passed')],
    ['below the report, which is text', agent('answer.data.report.pass')],
    ['written as a key', agent("answer.data['pass']")],
    ['of an item of a list', agent('answer.data.value.notes[0].row > 1')],
    ['inside a macro', agent('xs.exists(x, x == answer.data.value.row)')],
    ['behind a test for it', agent('has(answer.data.pass) && answer.data.pass')],
    ['in the value of a chat with an output', chat('answer.value.passed')],
  ])('is refused %s', (_where, ask) => {
    expect(problemsOf(ask)).toHaveLength(1)
  })

  it.each([
    ['the shaped value', agent('answer.data.value.pass && answer.data.value.notes[0].line > 1')],
    ['the text of the report', agent("answer.data.report.matches('ok')")],
    ['a comparison with null', agent('answer.data != null && answer.data.value.pass != null')],
    [
      'a name read of a list, which the shape does not speak of',
      agent('answer.data.value.notes.row.x'),
    ],
    ['the output of a chat', chat('has(answer.value) && answer.value.pass')],
    ['a value of no written shape', agent('answer.data.value.anything', {})],
    ['a chat without an output', chat('has(answer.value)', {})],
    ['a name a macro binds', agent('xs.exists(answer, answer.data.pass)')],
    ['a key worked out at the run', agent("answer.data[round == 0 ? 'state' : 'report'] != null")],
  ])('leaves %s alone', (_what, ask) => {
    expect(problemsOf(ask)).toEqual([])
  })

  it('says nothing of the other exits, whose answer may hold no data', () => {
    const ask = agent('true')
    const exits = { ...ask.exits, failed: [{ when: 'answer.data.pass', to: 'end' }, { to: 'end' }] }
    expect(problemsOf({ ...ask, exits })).toEqual([])
  })
})

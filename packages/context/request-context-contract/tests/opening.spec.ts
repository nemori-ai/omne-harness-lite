import { describe, expect, it } from 'vitest'
import { estimateLiveTokens } from '@omne-harness/model-contract'
import { judgeMessage, type Message } from '@omne-harness/message'
import { OPENING_PLACEHOLDERS, openingInstructions } from '@omne-harness/request-context-contract'
import { createScriptedRepresentationPolicy } from '@omne-harness/request-context-contract/testing'
import { request } from './opening-request.js'
import {
  adoption,
  entry,
  epoch,
  fixture,
  operationsFor,
  policiesFixture,
  rowWith,
  upper,
} from './fixtures.js'

const visibility = { toHuman: true, toModel: true }
const said = (id: string, text: string) => ({ kind: 'text', id, visibility, text })
const ID = 'msg_0123456789abcdefghjkmnpqr'
function message(n: number, role: string, blocks: unknown[]): Message {
  const judged = judgeMessage({ id: `${ID}${String(n)}`, role, blocks })
  if (!('ok' in judged)) throw new Error(`the fixture is no message: ${judged.rejected}`)
  return judged.ok
}
const picture = (id: string, transcript: string | null) => ({
  kind: 'image',
  id,
  visibility,
  ref: {
    storage: 'local',
    key: `k-${id}`,
    mediaType: 'image/png',
    bytes: '11',
    digest: 'sha256:x',
  },
  transcript,
})

const HISTORY: readonly Message[] = [
  message(1, 'user', [said('b1', 'what is the weather in Oslo')]),
  message(2, 'assistant', [
    said('b2', 'Let me look it up.'),
    {
      kind: 'tool_call',
      id: 'b3',
      visibility,
      callId: 'c1',
      name: 'Weather',
      arguments: { kind: 'object', entries: [] },
    },
  ]),
  message(3, 'tool', [
    { kind: 'tool_result', id: 'b4', visibility, callId: 'c1' },
    said('b5', 'rain, 4 degrees'),
  ]),
  message(4, 'assistant', [said('b6', 'It rains, 4 degrees.')]),
  message(5, 'user', [picture('b7', 'a wet street'), picture('b8', null)]),
  message(6, 'system_reminder', [said('b9', 'The person shares their screen.')]),
]

async function opened(history: readonly Message[], given = request()) {
  const f = fixture()
  const rows = history.map((each, index) => rowWith(index, each))
  const ports = {
    ...f.ports,
    history: {
      ...f.ports.history,
      read: async () => ({ kind: 'page' as const, page: { rows, next: null } }),
    },
  }
  const input = { ...f.input, history: { ...f.input.history, upper: upper(rows.length - 1) } }
  const policies = { ...policiesFixture(), representation: createScriptedRepresentationPolicy() }
  return operationsFor(input, ports, policies).open(input.identity, given)
}

const TURNS = [
  { role: 'user', text: 'what is the weather in Oslo', from: entry('entry:0') },
  { role: 'assistant', text: 'Let me look it up.', from: entry('entry:1') },
  { role: 'assistant', text: 'It rains, 4 degrees.', from: entry('entry:3') },
  { role: 'user', text: `a wet street\n\n${OPENING_PLACEHOLDERS.image}`, from: entry('entry:4') },
  { role: 'developer', text: 'The person shares their screen.', from: entry('entry:5') },
]
const coverageOf = (kept: number, tokens: number) => ({
  recipient: { route: 'lab/live', profile: adoption },
  history: { epoch, upper: upper(5), read: 5, dropped: 5 - kept, delivered: kept, tokens },
  measurement: 'estimate',
  instructions: { tokens: estimateLiveTokens('be brief'), cut: 0 },
  placeholders: 1,
  prompt: { sections: [], digest: expect.any(String) },
})

describe('the opening of a live call (CX-50)', () => {
  it('takes the words of the history: no tool call or result, a placeholder for a picture without text', async () => {
    expect(await opened(HISTORY)).toEqual({
      instructions: '',
      history: TURNS,
      coverage: coverageOf(5, 40),
    })
  })

  it('keeps the most recent turns that fit when the history is past a limit, and says how many it dropped', async () => {
    const byCount = await opened(HISTORY, request({ historyMessages: '3' }))
    expect(byCount).toEqual({
      instructions: '',
      history: TURNS.slice(2),
      coverage: coverageOf(3, 25),
    })
    const byTokens = await opened(HISTORY, request({ historyTokens: '24' }))
    expect(byTokens).toEqual({
      instructions: '',
      history: TURNS.slice(3),
      coverage: coverageOf(2, 18),
    })
    const atBoth = await opened(HISTORY, request({ historyMessages: '5', historyTokens: '40' }))
    expect('history' in atBoth ? atBoth.history : null).toEqual(TURNS)
  })

  it('gives no history when the last turn alone is past the token limit', async () => {
    expect(await opened(HISTORY, request({ historyTokens: '10' }))).toEqual({
      instructions: '',
      history: [],
      coverage: coverageOf(0, 0),
    })
  })
})

describe('the instructions of an opening', () => {
  it('cuts the system prompt from its end and keeps the words of the node whole', () => {
    const own = 'Speak for the person; be brief.'
    const system = 'You help a person. '.repeat(20)
    const given = request({ instructionsTokens: '40' }, own)
    const made = openingInstructions(system, given)
    expect(system.startsWith(made.text)).toBe(true)
    expect(made.cut).toBe(system.length - made.text.length)
    expect(made.cut).toBeGreaterThan(0)
    expect(made.tokens).toBe(estimateLiveTokens(`${made.text}\n\n${own}`))
    expect(made.tokens).toBeLessThanOrEqual(40)
    const one = system.slice(0, made.text.length + 1)
    expect(estimateLiveTokens(`${one}\n\n${own}`)).toBeGreaterThan(40)
  })

  it('cuts nothing when the system prompt fits', () => {
    expect(openingInstructions('You help.', request())).toEqual({
      text: 'You help.',
      tokens: estimateLiveTokens('You help.\n\nbe brief'),
      cut: 0,
    })
  })
})

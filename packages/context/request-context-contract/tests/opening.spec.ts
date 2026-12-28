import { describe, expect, it } from 'vitest'
import { judgeMessage, type Message } from '@omne-harness/message'
import {
  fitOpening,
  OPENING_PLACEHOLDERS,
  type OpeningHandover,
  type OpeningView,
} from '@omne-harness/request-context-contract'
import { createScriptedRepresentationPolicy } from '@omne-harness/request-context-contract/testing'
import { costOf, counting, PER_MESSAGE, request, told, words } from './opening-request.js'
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

async function read(history: readonly Message[], delivered: readonly number[] = []) {
  const f = fixture()
  const rows = history.map((each, index) => ({
    ...rowWith(index, each),
    ...(delivered.includes(index) ? { delivered: true as const } : {}),
  }))
  const ports = {
    ...f.ports,
    history: {
      ...f.ports.history,
      read: async () => ({ kind: 'page' as const, page: { rows, next: null } }),
    },
  }
  const input = { ...f.input, history: { ...f.input.history, upper: upper(rows.length - 1) } }
  const policies = { ...policiesFixture(), representation: createScriptedRepresentationPolicy() }
  const view = await operationsFor(input, ports, policies).open(input.identity)
  if ('kind' in view) throw new Error(JSON.stringify(view))
  return view
}

async function fitted(view: OpeningView, given = request(), handover: OpeningHandover = told()) {
  const made = await fitOpening(view, given, counting(), handover)
  if (!('ok' in made)) throw new Error('the count of this test never fails')
  return made.ok
}

const TURNS = [
  { role: 'user', text: 'what is the weather in Oslo' },
  { role: 'assistant', text: 'Let me look it up.' },
  { role: 'assistant', text: 'It rains, 4 degrees.' },
  { role: 'user', text: `a wet street\n\n${OPENING_PLACEHOLDERS.image}` },
]

describe('the opening of a live call (CX-50)', () => {
  it('takes the words of the history as they were when they fit: no call, no result, no standing reminder', async () => {
    const made = await fitted(await read(HISTORY))
    expect(made).toEqual({
      instructions: '',
      history: TURNS,
      shorter: [0],
      coverage: {
        recipient: { route: 'lab/live', profile: adoption },
        history: {
          epoch,
          upper: upper(5),
          read: 4,
          dropped: 0,
          delivered: 4,
          tokens: costOf(TURNS),
        },
        measurement: 'counted',
        instructions: { tokens: words('be brief'), cut: 0 },
        placeholders: 1,
        prompt: { sections: [], digest: expect.any(String) },
      },
    })
  })

  it('takes a reminder that was sent to the session, as the words of the developer', async () => {
    const made = await fitted(await read(HISTORY, [5]))
    expect(made.history.at(-1)).toEqual({
      role: 'developer',
      text: 'The person shares their screen.',
    })
  })

  it('tells what came before in short and then the latest words when the history is past a limit', async () => {
    const talk = Array.from({ length: 30 }, (_, at) =>
      message(at, at % 2 === 0 ? 'user' : 'assistant', [
        said(`b${String(at)}`, `This is the turn with the number ${String(at)}.`),
      ]),
    )
    const asked: number[] = []
    const handover = told({
      doing: 'It reads a file.',
      earlier(tokens) {
        asked.push(tokens)
        return 'They counted.'
      },
    })
    const made = await fitted(await read(talk), request({ historyTokens: '200' }), handover)
    const texts = made.history.map(turn => turn.text)
    expect(texts[0]).toBe('They counted.')
    expect(texts.at(-1)).toBe('It reads a file.')
    const near = texts.slice(1, -1)
    expect(near.length).toBeGreaterThan(5)
    expect(near).toEqual(
      near.map((_, at) => `This is the turn with the number ${String(30 - near.length + at)}.`),
    )
    expect(asked).toEqual([80])
    expect(made.shorter).toEqual([1, 0])
  })

  it('tells a fold in its own form though all of the history would fit', async () => {
    const view = await read(HISTORY)
    const folds = new Set([entry('entry:0')])
    const made = await fitted(view, request(), told({ folds, earlier: () => 'Told short.' }))
    expect(made.history.map(turn => turn.text)).toEqual([
      'Told short.',
      ...TURNS.slice(1).map(turn => turn.text),
    ])
  })

  it('shows the two ends of a turn that is much too long and says how much it left out', async () => {
    const long = `start ${'word '.repeat(4000)}end`
    const view = await read([
      message(1, 'user', [said('b1', long)]),
      message(2, 'assistant', [said('b2', 'Read.')]),
    ])
    const made = await fitted(view, request({ historyTokens: '400' }))
    expect(made.history).toHaveLength(2)
    expect(made.history[0]?.text).toMatch(/^start .*\n\[\d+ characters left out\]\n.*end$/su)
    expect(costOf(made.history)).toBeLessThanOrEqual(400)
    expect(costOf(made.history)).toBeGreaterThan(PER_MESSAGE * 2 + 50)
  })

  it('leaves the opening unmade when the texts cannot be counted', async () => {
    const view = await read(HISTORY)
    const away = { failure: 'no tokenizer' }
    expect(await fitOpening(view, request(), async () => away, told())).toEqual(away)
  })
})

describe('the instructions of an opening', () => {
  const system = 'You help a person. '.repeat(20)
  it('cuts the system prompt from its end and keeps the words of the node whole', async () => {
    const own = 'Speak for the person; be brief.'
    const view = { ...(await read(HISTORY)), instructions: system }
    const made = await fitted(view, request({ instructionsTokens: '40' }, own))
    expect(system.startsWith(made.instructions)).toBe(true)
    expect(made.instructions.length).toBeGreaterThan(20)
    const { tokens, cut } = made.coverage.instructions
    expect(cut).toBe(system.length - made.instructions.length)
    expect(tokens).toBe(words(`${made.instructions}\n\n${own}`))
    expect(tokens).toBeLessThanOrEqual(40)
  })

  it('cuts nothing when the system prompt fits', async () => {
    const view = { ...(await read(HISTORY)), instructions: 'You help.' }
    const made = await fitted(view)
    expect(made.instructions).toBe('You help.')
    expect(made.coverage.instructions).toEqual({ tokens: words('You help.\n\nbe brief'), cut: 0 })
  })
})

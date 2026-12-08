import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  checkLoopGraph,
  evaluateLoopExpression,
  isLiveLoopGraph,
  LOOP_DEFINITION_CATALOG,
  loopGraphNeeds,
  parseLoopGraph,
  type LoopData,
} from '@omne-harness/agent-contract'
import { canonical } from '../src/canonical.ts'
import { LIVE_LOOP, OFFICIAL_LOOP, OFFICIAL_LOOPS } from '../src/official-loop/index.ts'
import {
  BACK_INSTRUCTIONS,
  END_CALL,
  END_CALL_FROM,
  FAREWELL,
  FAREWELL_FROM,
  FRONT_INSTRUCTIONS,
} from '../src/official-loop/prompts.ts'

const kindsOf = (graph: LoopData) => {
  expect(parseLoopGraph(graph, LOOP_DEFINITION_CATALOG)).toHaveProperty('ok')
  const { nodes } = graph as { nodes: Readonly<Record<string, { kind: string }>> }
  return Object.values(nodes).map(node => node.kind)
}

describe('the official live loop (C204)', () => {
  it('passes the check with its points, and its version is the digest of its graph and its points', () => {
    const { graph, points } = LIVE_LOOP.definition
    expect(checkLoopGraph(graph, points)).toHaveProperty('ok')
    const digest = createHash('sha256').update(canonical({ graph, points })).digest('hex')
    expect(LIVE_LOOP.version).toBe(`sha256:${digest}`)
    expect(LIVE_LOOP.name).toBe('live')
    expect(OFFICIAL_LOOPS.map(loop => loop.name)).toEqual(['default', 'live'])
  })

  it('asks the tools Agents and Loops and a live model, nothing else', () => {
    expect(loopGraphNeeds(LIVE_LOOP.definition.graph, LOOP_DEFINITION_CATALOG)).toEqual({
      tools: ['Agents', 'Loops'],
      definitions: [],
      modelKinds: ['live'],
      workflows: [],
    })
  })

  it('CallOnlyUnderLive: only this graph opens a call, and it never asks the model of the session nor runs a tool for the work', () => {
    expect(isLiveLoopGraph(LIVE_LOOP.definition.graph)).toBe(true)
    expect(isLiveLoopGraph(OFFICIAL_LOOP.definition.graph)).toBe(false)
    const kinds = new Set(kindsOf(LIVE_LOOP.definition.graph))
    expect(kinds.has('live_open')).toBe(true)
    for (const kind of ['model', 'act', 'chat', 'decide', 'generate', 'code', 'workflow'])
      expect(kinds.has(kind)).toBe(false)
  })

  it('declares a point before the call opens that may rewrite its own instructions or veto, and one after it ends that may not veto', () => {
    expect(
      LIVE_LOOP.definition.points.map(({ name, side, allows, rewritable }) => ({
        name,
        side,
        allows,
        rewritable,
      })),
    ).toEqual([
      {
        name: 'before_open',
        side: 'before',
        allows: ['rewrite', 'veto'],
        rewritable: [['instructions']],
      },
      { name: 'after_hangup', side: 'after', allows: ['inject', 'ask'], rewritable: [] },
    ])
  })

  it('keeps each of its two instructions within 1200 characters', () => {
    expect(FRONT_INSTRUCTIONS.length).toBeLessThanOrEqual(1200)
    expect(BACK_INSTRUCTIONS.length).toBeLessThanOrEqual(1200)
  })
})

type Exit = Readonly<{ to?: string; when?: string; set?: Readonly<Record<string, string>> }>
type Node = Readonly<
  Record<string, unknown> & {
    kind: string
    exits?: Readonly<Record<string, Exit | readonly Exit[]>>
  }
>
const NODES = (LIVE_LOOP.definition.graph as { nodes: Readonly<Record<string, Node>> }).nodes
const routesInto = (target: string) =>
  Object.entries(NODES).flatMap(([name, node]) =>
    Object.entries(node.exits ?? {}).flatMap(([outcome, exit]) =>
      (Array.isArray(exit) ? exit : [exit]).flatMap(route =>
        route.to === target ? [`${name}.${outcome}`] : [],
      ),
    ),
  )

describe('the official live loop, by the shape of its graph (C205)', () => {
  it('OneBack: a session is spawned only on the way out of an opened call, so once for each call, whatever drive folds the record', () => {
    expect(routesInto('spawn_loop')).toEqual(['open.opened', 'open_media.opened'])
    expect(routesInto('spawn_plain')).toEqual(['open.opened', 'open_media.opened'])
    expect(routesInto('open')).toEqual(['before_open.passed'])
    expect(routesInto('open_media')).toEqual(['before_open.passed'])
  })

  it('HandedOnce: the errand is handed with an identity its number gives, the same each time the same record is folded', () => {
    const args = String(NODES['hand']?.['arguments'])
    const data = { back: 's-1', deleg: 'd1', fresh: 'by train', handed: true, count: 1 }
    const handed = {
      command: 'message',
      params: { to: 's-1', text: 'd1\nby train', id: 'live-d1' },
    }
    expect(evaluateLoopExpression(args, data)).toEqual({ ok: handed })
    expect(evaluateLoopExpression(args, data)).toEqual({ ok: handed })
    expect(evaluateLoopExpression(args, { ...data, deleg: 'call id/7' })).toEqual({
      ok: { command: 'message', params: { to: 's-1', text: 'call id/7\nby train', id: 'live-n1' } },
    })
    expect(evaluateLoopExpression(args, { ...data, handed: false })).toEqual({
      ok: { command: 'message', params: { to: 's-1', text: 'd1\nby train' } },
    })
  })

  it('IntakeBothSides: an entry goes to the session with the references it carries', () => {
    const args = String(NODES['pass']?.['arguments'])
    const ref = {
      storage: 'local',
      key: 'k-1',
      mediaType: 'image/png',
      bytes: '12',
      digest: 'sha256:aa',
    }
    const entry = { id: 'in-1', source: 'live.intake', text: 'a map', media: [ref] }
    expect(evaluateLoopExpression(args, { batch: [entry], i: 0, back: 's-1' })).toEqual({
      ok: { command: 'message', params: { to: 's-1', text: 'a map', media: [ref] } },
    })
    const typed = { id: 'in-2', source: 'session.member', text: 'hello', media: [] }
    expect(evaluateLoopExpression(args, { batch: [typed], i: 0, back: 's-1' })).toEqual({
      ok: { command: 'message', params: { to: 's-1', text: 'hello' } },
    })
  })
})

describe('the official live loop: the person says goodbye (C503)', () => {
  it('asks two questions when it opens a call, end_call of the caller and farewell of the model, each with its own line', () => {
    const asked = [
      { name: 'end_call', about: 'caller', instructions: END_CALL, from: END_CALL_FROM },
      { name: 'farewell', about: 'model', instructions: FAREWELL, from: FAREWELL_FROM },
    ]
    for (const node of ['open', 'open_media'])
      expect(evaluateLoopExpression(String(NODES[node]?.['asks']), {})).toEqual({ ok: asked })
    expect([END_CALL_FROM, FAREWELL_FROM]).toEqual([0.5, 0.95])
    expect(END_CALL.split('\n')).toEqual([
      'True when: with these words the caller ends the call: says goodbye, or asks to hang up, stop or end the call.',
      'False when: the caller asks for anything to be done, or the words only close a topic and the call goes on.',
    ])
    expect(FAREWELL.split('\n')).toEqual([
      'True when: the assistant has just said goodbye to the caller to end the call.',
      'False when: the assistant is doing or promising work, asking something, or the call goes on.',
    ])
  })

  it('asks the call to end only from the route, and goes on as before whatever the end answers', () => {
    expect(NODES['hang']?.kind).toBe('live_end')
    expect(routesInto('hang')).toEqual(['route.evaluated', 'route.evaluated'])
    const exits = NODES['hang']?.exits ?? {}
    expect(Object.keys(exits).toSorted()).toEqual(['requested', 'settled', 'unavailable'])
    for (const exit of Object.values(exits)) expect(exit).toEqual({ to: 'next' })
  })

  it('opens each call with no mark and no end asked', () => {
    for (const node of ['open', 'open_media']) {
      const opened = (NODES[node]?.exits?.['opened'] ?? []) as readonly Exit[]
      for (const exit of opened)
        expect(exit.set).toMatchObject({
          bye: 'false',
          ending: 'false',
          lastAt: 'null',
          farewellTo: 'null',
        })
    }
  })
})

type Vars = Readonly<Record<string, unknown>>
type Row = Exit & Readonly<{ when?: string }>
const ROUTES = (NODES['route']?.exits?.['evaluated'] ?? []) as readonly Row[]
const valueOf = (source: string, data: Vars) => {
  const value = evaluateLoopExpression(source, data as never)
  if (!('ok' in value)) throw new Error(`${source}: ${JSON.stringify(value)}`)
  return value.ok
}
// One input through the route of the shipped graph: the first row whose condition holds, its values set.
function decide(vars: Vars, input: Vars): Readonly<{ to: string | undefined; vars: Vars }> {
  const data = { ...vars, batch: [input], i: 0 }
  const row = ROUTES.find(each => each.when === undefined || valueOf(each.when, data) === true)
  if (row === undefined) throw new Error('no route')
  const set = Object.entries(row.set ?? {}).map(([name, source]) => [name, valueOf(source, data)])
  return { to: row.to, vars: { ...vars, ...Object.fromEntries(set) } }
}
const START: Vars = {
  ...(LIVE_LOOP.definition.graph as { vars: Vars }).vars,
  call: 'c-1',
  back: 's-1',
  known: true,
}
// The inputs in order through the route: where each went, and the values at the end.
function walk(inputs: readonly Vars[], from: Vars = START) {
  let vars = from
  const went: (string | undefined)[] = []
  for (const input of inputs) {
    const next = decide(vars, input)
    went.push(next.to)
    vars = next.vars
  }
  return { went, vars, ends: went.filter(to => to === 'hang').length }
}
const live = (source: string, event: Vars) => ({ id: 'x', source, live: { call: 'c-1', event } })
const person = (text: string, startMs: number, endMs: number) =>
  live('session.live-trace', { t: 'transcript', who: 'caller', text, startMs, endMs })
const model = (text: string, startMs: number, endMs: number) =>
  live('session.live-trace', { t: 'transcript', who: 'model', text, startMs, endMs })
const answer = (name: string, who: string, startMs: number, endMs: number, probability = 1) =>
  live('session.live-call', { t: 'answer', name, who, probability, startMs, endMs })
const endCall = (startMs: number, endMs: number) => answer('end_call', 'caller', startMs, endMs)
const farewell = (startMs: number, endMs: number) => answer('farewell', 'model', startMs, endMs)
const errand = (id: string) => live('session.live-call', { t: 'delegation', id, offsetMs: 0 })

describe('the official live loop: a goodbye of both sides, matched by when the two were said (C503)', () => {
  it.each([
    [
      'the model said goodbye over the end of the person, its answer first (call A of 503)',
      [
        person('好的,就这样,挂了吧,再见。', 20600, 23000),
        model('好,再见。', 21600, 22800),
        farewell(21600, 22800),
        endCall(20600, 23000),
      ],
      [undefined, 'next', 'next', 'hang'],
    ],
    [
      'the model began its goodbye before the person (call C of 503)',
      [
        model('嗯,再见。', 3600, 4600),
        farewell(3600, 4600),
        person('再见', 3800, 4000),
        endCall(3800, 4000),
      ],
      ['next', 'next', 'next', 'hang'],
    ],
    [
      'the person said goodbye, then the model after it',
      [person('bye.', 0, 300), endCall(0, 300), model('Bye.', 300, 600), farewell(300, 600)],
      ['next', 'next', 'next', 'hang'],
    ],
    [
      'the two overlap, the answer of the person first',
      [
        person('bye.', 1000, 2000),
        endCall(1000, 2000),
        model('Bye.', 1500, 2500),
        farewell(1500, 2500),
      ],
      ['next', 'next', 'next', 'hang'],
    ],
  ])('asks the call to end once when %s', (_case, inputs, went) => {
    const walked = walk(inputs)
    expect(walked.went.map(to => to ?? 'next')).toEqual(went.map(to => to ?? 'next'))
    expect(walked.ends).toBe(1)
    expect(walk([...inputs, model('Bye!', 5000, 5300), farewell(5000, 5300)], START).ends).toBe(1)
  })

  it.each([
    ['only the person said goodbye', [person('bye.', 0, 300), endCall(0, 300)]],
    ['only the model said goodbye', [model('Bye.', 0, 300), farewell(0, 300)]],
    [
      'the model had finished its goodbye before the person began',
      [model('Bye.', 0, 300), farewell(0, 300), person('bye.', 1000, 1300), endCall(1000, 1300)],
    ],
    [
      'a goodbye of the model came after the person had begun a later sentence, said before it',
      [person('wait', 2000, 2300), farewell(1000, 1500), endCall(2000, 2300)],
    ],
    [
      'the answer to a goodbye the model had finished before the person began came after the person was marked',
      [person('bye.', 2000, 2300), endCall(2000, 2300), farewell(1000, 1500)],
    ],
    [
      'the model said goodbye, then the person said a sentence that does not overlap it',
      [
        person('read it', 0, 500),
        model('Bye.', 400, 800),
        farewell(400, 800),
        person('bye.', 2000, 2300),
        endCall(2000, 2300),
      ],
    ],
    [
      'the person said something else after the goodbye',
      [
        person('bye.', 0, 300),
        endCall(0, 300),
        person('wait, one more thing', 1000, 1500),
        model('Sure.', 1200, 1600),
        farewell(1200, 1600),
      ],
    ],
    [
      'a delegation came between the goodbye of the person and that of the model',
      [
        person('bye.', 0, 300),
        endCall(0, 300),
        errand('d1'),
        model('Bye.', 300, 600),
        farewell(300, 600),
      ],
    ],
    [
      'a delegation came between the goodbye of the model and the answer of the person',
      [
        person('bye.', 0, 300),
        model('Bye.', 300, 600),
        farewell(300, 600),
        errand('d1'),
        endCall(0, 300),
      ],
    ],
    [
      'the answer of the person was not to the latest sentence',
      [
        person('bye.', 0, 300),
        person('and one more', 1000, 1300),
        endCall(0, 300),
        model('Bye.', 1100, 1500),
        farewell(1100, 1500),
      ],
    ],
    [
      'the questions were not asked of these sides, or not asked at all',
      [
        person('bye.', 0, 300),
        answer('end_call', 'model', 0, 300),
        answer('farewell', 'caller', 0, 300),
        answer('weather', 'caller', 0, 300),
      ],
    ],
  ])('does not end the call when %s', (_case, inputs) => {
    expect(walk(inputs).ends).toBe(0)
  })

  it('does nothing with an answer when no call is open', () => {
    const closed = { ...START, call: null }
    expect(walk([person('bye.', 0, 300), endCall(0, 300), farewell(0, 600)], closed).ends).toBe(0)
  })

  it('keeps the goodbye out of the words that go to the session, and puts it back before a later sentence', () => {
    const read = walk([person('read it', 0, 500)]).vars
    expect([read['fresh'], read['before'], read['lastAt']]).toEqual(['read it', '', 0])
    const marked = walk([person('bye.', 900, 1200), endCall(900, 1200)], read).vars
    expect([marked['bye'], marked['kept'], marked['fresh']]).toEqual([true, 'bye.', 'read it'])
    const again = walk([person('wait.', 2000, 2300)], marked).vars
    expect([again['bye'], again['kept'], again['fresh'], again['before']]).toEqual([
      false,
      '',
      'read it\nbye.\nwait.',
      'read it\nbye.',
    ])
    const ended = walk([model('Bye.', 1000, 1300), farewell(1000, 1300)], marked).vars
    expect([ended['ending'], ended['kept'], ended['fresh']]).toEqual([true, 'bye.', 'read it'])
    const voided = walk([errand('d1')], marked).vars
    expect([voided['bye'], voided['kept'], voided['fresh'], voided['farewellTo']]).toEqual([
      false,
      '',
      'read it\nbye.',
      null,
    ])
  })

  it('keeps the goodbye of the model only while it overlaps or follows the sentence of the person', () => {
    const said = walk([model('Bye.', 400, 800), farewell(400, 800)]).vars
    expect(said['farewellTo']).toBe(800)
    expect(walk([person('bye', 600, 900)], said).vars['farewellTo']).toBe(800)
    expect(walk([person('bye', 800, 900)], said).vars['farewellTo']).toBe(800)
    expect(walk([person('bye', 801, 900)], said).vars['farewellTo']).toBe(null)
  })
})

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  checkLoopGraph,
  evaluateLoopExpression,
  isLiveLoopGraph,
  LOOP_DEFINITION_CATALOG,
  loopGraphNeeds,
  parseLoopGraph,
  type LoopData,
  type LoopGraph,
} from '@omne-harness/agent-contract'
import { canonical } from '../src/canonical.ts'
import { start, step, type LoopEngineCall } from '../src/graph-engine/index.ts'
import { LIVE_LOOP, OFFICIAL_LOOP, OFFICIAL_LOOPS } from '../src/official-loop/index.ts'
import { HAND_MEDIA_CEILING, LIVE_SOURCES } from '../src/official-loop/live-graph.ts'
import {
  CALLER_CLOSES_TRIGGER_FROM,
  CALLER_DONE_TRIGGER_FROM,
  CLOSES,
  CLOSES_FROM,
  DONE,
  DONE_FROM,
  DONE_LETS_GO_FROM,
  EXCHANGE_INSTRUCTIONS,
  EXCHANGE_OPTIONS,
  FRONT_INSTRUCTIONS,
  GUARD_FROM,
  GUARDS,
  BALKED,
  BALKED_FROM,
  HANDED,
  HANDED_FROM,
  HANG_NOW_INSTRUCTIONS,
  LETS_GO,
  LETS_GO_FROM,
  RESCUE_GUARD_CEIL,
  VETO_OPENING_TASK_PROB_FROM,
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

  it('asks a live model and no tool, so every definition that may run it can', () => {
    expect(loopGraphNeeds(LIVE_LOOP.definition.graph, LOOP_DEFINITION_CATALOG)).toEqual({
      tools: [],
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
    expect(kinds.has('decide')).toBe(true)
    for (const kind of ['model', 'act', 'chat', 'generate', 'code', 'workflow', 'tool', 'agent'])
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

  it('tells the model of the call how a call closes, in the words the recorded calls were told', () => {
    expect(FRONT_INSTRUCTIONS.split('\n').at(-1)).toBe(
      'When the person is done with the call (they say goodbye, or they need nothing more from you), say one short goodbye and nothing after it: the call is then hung up. Until the person is done, do not say goodbye or other parting words.',
    )
    const digest = createHash('sha256').update(FRONT_INSTRUCTIONS).digest('hex')
    expect(digest.slice(0, 16)).toBe('9d6351efaadfe1db')
  })

  it('keeps front instructions within 4000 characters', () => {
    expect(FRONT_INSTRUCTIONS.length).toBeLessThanOrEqual(4000)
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
  it('opens a call once, after the point before it, and hears of it before anything else is weighed', () => {
    expect(routesInto('open')).toEqual(['before_open.passed'])
    expect(routesInto('open_media')).toEqual(['before_open.passed'])
    expect(routesInto('route')).toEqual([
      'forward.evaluated',
      'relay.given',
      'relay.refused',
      'next.evaluated',
    ])
    expect(routesInto('forward')).toEqual(['scan.evaluated', 'open.opened', 'open_media.opened'])
  })

  it('waits for what the call says and what the session it was opened for says, and for nobody else', () => {
    expect(NODES['listen']?.['wait']).toEqual([
      LIVE_SOURCES.call,
      LIVE_SOURCES.trace,
      LIVE_SOURCES.intake,
      LIVE_SOURCES.line,
      LIVE_SOURCES.leg,
    ])
  })

  const ref = (key: string) => ({
    storage: 'local',
    key,
    mediaType: 'image/png',
    bytes: '12',
    digest: `sha256:${key}`,
  })
  const entry = (said: Readonly<Record<string, LoopData>>, media: readonly LoopData[] = []) => ({
    id: 'in-1',
    source: 'live.intake',
    text: 'a map',
    media,
    said: { source: 'screen', text: 'a map', carry: 1, ...said },
  })
  const routes = (node: string) => [NODES[node]?.exits?.['evaluated']].flat() as readonly Exit[]
  const at = (batch: LoopData, more: Readonly<Record<string, LoopData>> = {}) => ({
    batch: [batch],
    i: 0,
    ...more,
  })

  it('IntakeKeptForBack (AG-67): an ordinary entry stays with the front, its words and each original a part', () => {
    const keeps = routes('told')[1]
    const held = [{ source: 'screen', seq: 3, text: 'older', ref: null }]
    const data = at(entry({}, [ref('k-1')]), { held, seq: 4 })
    expect(keeps?.when).toBeUndefined()
    expect(evaluateLoopExpression(String(keeps?.set?.['held']), data)).toEqual({
      ok: [
        { source: 'screen', seq: 4, text: 'a map', ref: null },
        { source: 'screen', seq: 4, text: '', ref: ref('k-1') },
      ],
    })
    expect(keeps?.to).toBe('next')
  })

  it('IntakeOnlyWithHand (AG-67): an errand goes out in one place, and what is kept goes nowhere else', () => {
    const relays = Object.entries(NODES).flatMap(([name, node]) =>
      node.kind === 'live_relay' ? [[name, node['errand'] !== undefined]] : [],
    )
    expect(relays).toEqual([
      ['relay', false],
      ['hand', true],
    ])
    expect(new Set(routesInto('hand'))).toEqual(new Set(['handover.evaluated']))
  })

  it('the call that tells the person the work is with someone else hands it over, even with no delegation of its own', () => {
    const said = (probability: number) => ({
      id: 'x',
      source: 'session.live-call',
      live: {
        call: 'c-1',
        event: { t: 'answer', name: 'handed', who: 'model', probability, startMs: 0, endMs: 1 },
      },
    })
    const route = routes('route').find(one => one.set?.['count'] === 'count + 1')
    const whether = (vars: Readonly<Record<string, LoopData>>, probability = 1) =>
      evaluateLoopExpression(
        String(route?.when),
        at(said(probability), { call: 'c-1', open: [], ...vars }),
      )
    expect(whether({})).toEqual({ ok: true })
    expect(whether({}, 0.89)).toEqual({ ok: false })
    expect(whether({ open: [{ id: 'd-1', up: true }] })).toEqual({ ok: false })
    expect(route?.to).toBe('next')
  })

  it('the call balking at the screen hands the work over too: a worker can see what it cannot', () => {
    // It is true that the call sees no screen. Answering the caller that the thing cannot be done leaves them
    // with nothing, so the loop hands the work over instead, exactly as it does when the call says it has.
    const balked = (probability: number) => ({
      id: 'x',
      source: 'session.live-call',
      live: {
        call: 'c-1',
        event: { t: 'answer', name: 'balked', who: 'model', probability, startMs: 0, endMs: 1 },
      },
    })
    const route = routes('route').find(one => one.set?.['count'] === 'count + 1')
    const whether = (vars: Readonly<Record<string, LoopData>>, probability = 1) =>
      evaluateLoopExpression(
        String(route?.when),
        at(balked(probability), { call: 'c-1', open: [], ...vars }),
      )
    expect(whether({})).toEqual({ ok: true })
    expect(whether({}, 0.89)).toEqual({ ok: false })
    expect(whether({ open: [{ id: 'd-1', up: true }] })).toEqual({ ok: false })
  })

  it('a delegation the loop made itself is never named back to the call: the call knows no such delegation', () => {
    const line = routes('route').find(one => one.to === 'say')
    const open = [
      { id: 'said0', up: false },
      { id: 'd-1', up: true },
      { id: 'd-2', up: true },
    ]
    const told = (settles: readonly string[]) => {
      const data = { ...at({ said: { speak: true, settles } }), open }
      const of = (name: string) => evaluateLoopExpression(String(line?.set?.[name]), data)
      return [of('about'), of('open')]
    }
    const [own, up1, up2] = open
    expect(told(['said0'])).toEqual([{ ok: null }, { ok: [up1, up2] }])
    expect(told(['said0', 'd-1'])).toEqual([{ ok: 'd-1' }, { ok: [up2] }])
    expect(told(['d-1', 'd-2'])).toEqual([{ ok: 'd-2' }, { ok: [own] }])
    expect(told([])).toEqual([{ ok: null }, { ok: open }])
    expect(told(['shown3'])).toEqual([{ ok: null }, { ok: open }])
  })

  it('HeldHandedOnce (AG-67): what was kept is gone once it is taken for an errand, and at the end of the call', () => {
    expect(routes('handover')[1]?.set?.['held']).toBe('[]')
    expect(routes('told')[0]?.set?.['held']).toBe('[]')
    expect(routes('route').find(route => route.to === 'after_hangup')?.set).toEqual({ held: '[]' })
    const refs = Array.from({ length: 10 }, (_, k) => ref(`k-${String(k)}`))
    const due = [{ id: 'd1', seq: 7 }]
    const handed = (lines: readonly string[], given: readonly LoopData[]) =>
      evaluateLoopExpression(String(NODES['hand']?.['errand']), { due, lines, refs: given })
    expect(handed(['hello'], refs)).toEqual({
      ok: {
        id: 'd1',
        seq: 7,
        text: 'hello\n2 earlier originals are not attached.',
        media: refs.slice(2),
      },
    })
    expect(handed([], [])).toEqual({ ok: { id: 'd1', seq: 7, text: null, media: [] } })
    expect(HAND_MEDIA_CEILING).toBe(8)
  })

  it('UrgeAtOnce (AG-67): an entry that wakes goes to the session at once with what was kept, and is not kept', () => {
    const urges = routes('told')[0]
    const held = [
      { source: 'screen', seq: 3, text: 'older', ref: null },
      { source: 'screen', seq: 3, text: '', ref: ref('k-0') },
    ]
    const data = at(entry({ wake: true }, [ref('k-1')]), { held, due: [], count: 2 })
    expect(evaluateLoopExpression(String(urges?.when), data)).toEqual({ ok: true })
    expect(evaluateLoopExpression(String(urges?.when), at(entry({})))).toEqual({ ok: false })
    expect(urges?.to).toBe('next')
    expect(evaluateLoopExpression(String(urges?.set?.['due']), data)).toEqual({
      ok: [{ id: 'shown2', seq: null, lines: ['a map', 'older'], refs: [ref('k-0'), ref('k-1')] }],
    })
  })
})

describe('the official live loop: the person says goodbye (C503)', () => {
  it('asks the person three frugal guards, closes and done, asks the model lets_go, whether it handed the work over and whether it balked at the screen, and pairs them with the exchange decide node', () => {
    const guards = ['asks', 'other_end', 'later']
    const asked = [
      ...guards.map(name => ({
        name,
        about: 'caller',
        instructions: GUARDS[name as keyof typeof GUARDS],
        from: RESCUE_GUARD_CEIL,
      })),
      { name: 'closes', about: 'caller', instructions: CLOSES, from: CALLER_CLOSES_TRIGGER_FROM },
      { name: 'done', about: 'caller', instructions: DONE, from: CALLER_DONE_TRIGGER_FROM },
      { name: 'lets_go', about: 'model', instructions: LETS_GO, from: 0 },
      { name: 'handed', about: 'model', instructions: HANDED, from: HANDED_FROM },
      { name: 'balked', about: 'model', instructions: BALKED, from: BALKED_FROM },
    ]
    for (const node of ['open', 'open_media'])
      expect(evaluateLoopExpression(String(NODES[node]?.['asks']), {})).toEqual({ ok: asked })
    expect([
      CLOSES_FROM,
      DONE_FROM,
      GUARD_FROM,
      RESCUE_GUARD_CEIL,
      LETS_GO_FROM,
      DONE_LETS_GO_FROM,
      CALLER_CLOSES_TRIGGER_FROM,
      CALLER_DONE_TRIGGER_FROM,
      VETO_OPENING_TASK_PROB_FROM,
    ]).toEqual([0.21, 0.9, 0.9, 0.5, 0.9, 0.71, 0.02, 0.2, 0.7])
    expect(NODES['judge_exchange']).toMatchObject({
      kind: 'decide',
      name: 'exchange',
      options: EXCHANGE_OPTIONS,
      questions: { hang_now: { type: 'noul', instructions: HANG_NOW_INSTRUCTIONS } },
    })
    expect(NODES['judge_exchange']?.['model']).toBeUndefined()
    expect(EXCHANGE_INSTRUCTIONS).toContain('Judge whether the entire phone call')
    expect(evaluateLoopExpression(String(NODES['judge_exchange']?.['instructions']), {})).toEqual({
      ok: EXCHANGE_INSTRUCTIONS,
    })
    expect(LETS_GO).toBe(
      `Judge only the assistant's latest words.\n\nTrue when: with these words the assistant accepts that the call is ending: it says goodbye, or tells the caller to go ahead, take care or talk another time ("好的你先忙", "下次再聊", "talk soon").\nFalse when: it asks something, offers or starts work, or the call goes on.`,
    )
    const latest = `Judge only the caller's latest words, in the light of the call so far. The words come from speech recognition and may be wrong.`
    for (const text of [CLOSES, DONE, ...Object.values(GUARDS)])
      expect(text.split('\n\n')[0]).toBe(latest)
  })

  it('asks the call to end only from weigh or peek_after_judge, and goes to handover whatever the end answers', () => {
    expect(NODES['hang']?.kind).toBe('live_end')
    expect(routesInto('hang')).toEqual(['weigh.evaluated', 'peek_after_judge.taken'])
    const exits = NODES['hang']?.exits ?? {}
    expect(Object.keys(exits).toSorted()).toEqual(['requested', 'settled', 'unavailable'])
    for (const exit of Object.values(exits)) expect(exit).toEqual({ to: 'handover' })
  })

  it('opens each call with clean exchange state and no end asked', () => {
    for (const node of ['open', 'open_media']) {
      const opened = NODES[node]?.exits?.['opened'] as Exit
      expect(opened.set).toMatchObject({
        due: '[]',
        open: '[]',
        ending: 'false',
        lastAt: 'null',
        vetoAt: 'null',
        answeredCaller: 'false',
        closesP: '0.0',
        doneP: '0.0',
        strongEndMs: '-1',
        acceptEndMs: '-1',
        latestLetsGo: '0.0',
        replyEndMs: '-1',
        launchedTags: '[]',
        failedTags: '[]',
        judgedTag: "''",
      })
    }
  })
})

type Vars = Readonly<Record<string, LoopData>>
type JudgeReply =
  | Readonly<{ kind: 'failed' }>
  | Readonly<{
      kind: 'decided'
      choice: keyof typeof EXCHANGE_OPTIONS
      probabilities: Readonly<Record<keyof typeof EXCHANGE_OPTIONS, number>>
      hangNow: number
      queuedDuring?: readonly Vars[]
    }>

let cachedLiveGraph: LoopGraph | null = null
function parsedLiveGraph(): LoopGraph {
  if (cachedLiveGraph !== null) return cachedLiveGraph
  const parsed = parseLoopGraph(LIVE_LOOP.definition.graph, LOOP_DEFINITION_CATALOG)
  if (!('ok' in parsed)) throw new Error(JSON.stringify(parsed.failure))
  cachedLiveGraph = parsed.ok
  return cachedLiveGraph
}
const BUDGET = { transitions: 10_000 }

function walkEngine(
  inputs: readonly Vars[],
  onJudge: (request: Readonly<Record<string, LoopData>>, n: number) => JudgeReply = () => ({
    kind: 'failed',
  }),
) {
  const parsedLive = parsedLiveGraph()
  const queue: LoopEngineCall[] = []
  const begun = start(parsedLive, BUDGET)
  let state = begun.state
  queue.push(...begun.calls)
  const pending: Vars[] = [...inputs]
  let openedLeg = false
  let ends = 0
  const endedAt: number[] = []
  let judges = 0
  const judgeRequests: Readonly<Record<string, LoopData>>[] = []
  const heard: Vars[] = []
  const errands: string[] = []
  const woke: LoopData[] = []

  for (let guard = 0; queue.length > 0 && guard < 10_000; guard += 1) {
    const call = queue.shift()!
    if (call.ask.kind !== 'node') throw new Error('unexpected withdrawal')
    const kind = call.ask.entry
    let reply: readonly [string, LoopData]
    if (kind === 'live_relay') {
      const { request } = call.ask
      const list = (request['heard'] ?? []) as readonly Vars[]
      heard.push(...list)
      woke.push(...list.map(() => request['wake'] ?? null))
      if (request['errand'] !== undefined) errands.push(String((request['errand'] as Vars)['id']))
      reply = ['given', { given: 1 }]
    } else if (kind === 'extend') {
      reply = ['passed', { object: call.ask.request['object'] ?? null }]
    } else if (kind === 'live_open') {
      reply = ['opened', { call: 'c-1' }]
    } else if (kind === 'take') {
      if (!openedLeg) {
        openedLeg = true
        reply = [
          'taken',
          {
            inputs: [{ id: 'leg', source: 'live.leg', text: '', media: [] }],
            progression: 'continue',
          },
        ]
      } else if (call.ask.request['wait'] !== undefined) {
        const next = pending.shift()
        if (next === undefined) break
        reply = ['taken', { inputs: [next], progression: 'continue' }]
      } else {
        reply = ['taken', { inputs: [], progression: 'continue' }]
      }
    } else if (kind === 'decide') {
      judgeRequests.push(call.ask.request)
      const judged = onJudge(call.ask.request, judges)
      judges += 1
      if (judged.kind === 'failed') {
        reply = ['failed', { ok: false, failed: true, text: 'no decisions model' }]
      } else {
        const during = judged.queuedDuring ?? []
        reply = [
          judged.choice,
          {
            ok: true,
            choice: judged.choice,
            probabilities: judged.probabilities,
            answers: { hang_now: { type: 'noul', noul: judged.hangNow } },
          },
        ]
        if (during.length > 0) {
          const fed = step(
            parsedLive,
            state,
            { call: call.call, outcome: reply[0], data: reply[1] },
            BUDGET,
          )
          if (!('ok' in fed)) throw new Error(fed.failure.reason)
          state = fed.ok.state
          const peek = fed.ok.calls[0]!
          if (peek.ask.kind !== 'node' || peek.ask.entry !== 'take')
            throw new Error('expected peek_after_judge take')
          const peekFed = step(
            parsedLive,
            state,
            {
              call: peek.call,
              outcome: 'taken',
              data: { inputs: [...during], progression: 'continue' },
            },
            BUDGET,
          )
          if (!('ok' in peekFed)) throw new Error(peekFed.failure.reason)
          state = peekFed.ok.state
          queue.push(...peekFed.ok.calls)
          continue
        }
      }
    } else if (kind === 'live_end') {
      ends += 1
      endedAt.push(inputs.length - pending.length)
      reply = ['requested', {}]
    } else if (kind === 'live_say') {
      reply = ['taken', {}]
    } else if (kind === 'finish' || kind === 'fail') {
      break
    } else {
      throw new Error(`unhandled kind ${kind}`)
    }
    const fed = step(
      parsedLive,
      state,
      { call: call.call, outcome: reply[0], data: reply[1] },
      BUDGET,
    )
    if (!('ok' in fed)) throw new Error(`${call.place.node}: ${fed.failure.reason}`)
    if (fed.ok.state.fault !== null) throw new Error(`fault: ${fed.ok.state.fault.reason}`)
    state = fed.ok.state
    queue.push(...fed.ok.calls)
  }
  return { vars: state.root.vars, ends, endedAt, judges, judgeRequests, heard, woke, errands }
}

const live = (source: string, event: Vars) => ({
  id: 'x',
  source,
  live: { call: 'c-1', seq: 1, event },
})
const person = (text: string, startMs: number, endMs: number) =>
  live('session.live-trace', { t: 'transcript', who: 'caller', text, startMs, endMs })
const model = (text: string, startMs: number, endMs: number) =>
  live('session.live-trace', { t: 'transcript', who: 'model', text, startMs, endMs })
const answer = (name: string, who: string, startMs: number, endMs: number, probability = 1) =>
  live('session.live-call', { t: 'answer', name, who, probability, startMs, endMs })
const closes = (startMs: number, endMs: number, probability = 1) =>
  answer('closes', 'caller', startMs, endMs, probability)
const done = (startMs: number, endMs: number, probability = 1) =>
  answer('done', 'caller', startMs, endMs, probability)
const letsGo = (startMs: number, endMs: number, probability = 1) =>
  answer('lets_go', 'model', startMs, endMs, probability)
const errand = (id: string) => live('session.live-call', { t: 'delegation', id, offsetMs: 0 })

describe('the official live loop: the person closes and the model lets the person go (C503)', () => {
  it.each<readonly [string, readonly Vars[]]>([
    [
      'the model let go over the end of the person, its answer first (call A of 503)',
      [
        person('好的,就这样,挂了吧,再见。', 20600, 23000),
        model('好,再见。', 21600, 22800),
        letsGo(21600, 22800),
        closes(20600, 23000),
      ],
    ],
    [
      'the model began its goodbye before the person (call C of 503)',
      [
        model('嗯,再见。', 3600, 4600),
        letsGo(3600, 4600),
        person('再见', 3800, 4000),
        closes(3800, 4000),
      ],
    ],
    [
      'the person closed, then the model let go after it',
      [person('bye.', 0, 300), closes(0, 300), model('Bye.', 300, 600), letsGo(300, 600)],
    ],
    [
      'the two overlap, the answer of the person first',
      [
        person('bye.', 1000, 2000),
        closes(1000, 2000),
        model('Bye.', 1500, 2500),
        letsGo(1500, 2500),
      ],
    ],
    [
      'the person answered an offer to end with one word, at the line of closes',
      [
        model('没别的事的话我先挂了?', 0, 900),
        person('好', 1000, 1200),
        closes(1000, 1200, 0.21),
        model('好的,再见。', 1300, 1800),
        letsGo(1300, 1800, 0.9),
      ],
    ],
    [
      'Order 2: the person confirmed done after an offer and the model ratified at the 0.71 line',
      [
        model('还有别的需要帮忙吗?', 0, 900),
        person('没了', 1000, 1200),
        done(1000, 1200, 0.9),
        model('好,那就这样。', 1300, 1800),
        letsGo(1300, 1800, 0.71),
      ],
    ],
    [
      'Order 2: the model ratified at 0.75 overlapping the person before done arrived',
      [
        model('Anything else?', 0, 800),
        person('No', 1000, 1200),
        model('Alright.', 1100, 1400),
        letsGo(1100, 1400, 0.75),
        done(1000, 1200, 0.95),
      ],
    ],
    [
      'a guard passed for an earlier sentence, not for this one',
      [
        person('wait, one more thing', 0, 300),
        answer('later', 'caller', 0, 300),
        person('ok, bye.', 1000, 1300),
        closes(1000, 1300),
        model('Talk soon.', 1300, 1600),
        letsGo(1300, 1600),
      ],
    ],
  ])('asks the call to end once on fast-path fallback when %s', (_case, inputs) => {
    const walked = walkEngine(inputs)
    expect(walked.ends).toBe(1)
    expect(walked.endedAt).toEqual([inputs.length])
    expect(walkEngine([...inputs, model('Bye!', 5000, 5300), letsGo(5000, 5300)]).ends).toBe(1)
  })

  it.each<readonly [string, readonly Vars[]]>([
    ['only the person closed', [person('bye.', 0, 300), closes(0, 300)]],
    ['only the model let go', [model('Bye.', 0, 300), letsGo(0, 300)]],
    [
      'the model said a sentence that does not let the person go (the person picked an option)',
      [
        person('那就古镇吧就这样', 0, 300),
        closes(0, 300, 0.89),
        model('好啊。', 300, 500),
        model('那你从哪个城市出发?', 600, 1200),
      ],
    ],
    [
      'the model answered a question the loop did not ask',
      [person('bye.', 0, 300), closes(0, 300), answer('farewell', 'model', 300, 600)],
    ],
    [
      'the model had let go before the person began',
      [model('Bye.', 0, 300), letsGo(0, 300), person('bye.', 1000, 1300), closes(1000, 1300)],
    ],
    [
      'a let-go said before the latest sentence came after it had begun',
      [person('wait', 2000, 2300), letsGo(1000, 1500), closes(2000, 2300)],
    ],
    [
      'a let-go the model had finished before the person began came after the person was marked',
      [person('bye.', 2000, 2300), closes(2000, 2300), letsGo(1000, 1500)],
    ],
    [
      'the model let go, then the person said a sentence that does not overlap it',
      [
        person('read it', 0, 500),
        model('Bye.', 400, 800),
        letsGo(400, 800),
        person('bye.', 2000, 2300),
        closes(2000, 2300),
      ],
    ],
    [
      'the person said something else after closing',
      [
        person('bye.', 0, 300),
        closes(0, 300),
        person('wait, one more thing', 1000, 1500),
        model('Sure, bye.', 1200, 1600),
        letsGo(1200, 1600),
      ],
    ],
    [
      'a delegation came between the closing of the person and the let-go of the model',
      [
        person('bye.', 0, 300),
        closes(0, 300),
        errand('d1'),
        model('Bye.', 300, 600),
        letsGo(300, 600),
      ],
    ],
    [
      'a delegation came between the let-go of the model and the answer of the person',
      [
        person('bye.', 0, 300),
        model('Bye.', 300, 600),
        letsGo(300, 600),
        errand('d1'),
        closes(0, 300),
      ],
    ],
    [
      'the answer of the person was not to the latest sentence',
      [
        person('bye.', 0, 300),
        person('and one more', 1000, 1300),
        closes(0, 300),
        model('Bye.', 1100, 1500),
        letsGo(1100, 1500),
      ],
    ],
    [
      'the questions were not asked of these sides, or not asked at all',
      [
        person('bye.', 0, 300),
        answer('closes', 'model', 0, 300),
        answer('lets_go', 'caller', 0, 300),
        answer('weather', 'caller', 0, 300),
        answer('end_call', 'caller', 0, 300),
        model('Bye.', 300, 600),
        letsGo(300, 600),
      ],
    ],
    ...['asks', 'other_end', 'later'].map((guard): readonly [string, readonly Vars[]] => [
      `the guard ${guard} passed for the same sentence`,
      [
        person('bye, oh wait.', 0, 300),
        answer(guard, 'caller', 0, 300),
        closes(0, 300),
        model('Bye.', 300, 600),
        letsGo(300, 600),
      ],
    ]),
    [
      'Order 1 closes passed without done, lets_go stayed below 0.9, and no exchange judge ratified',
      [
        person('那就这样吧', 0, 300),
        closes(0, 300, 0.85),
        model('好嘞。', 300, 600),
        letsGo(300, 600, 0.88),
      ],
    ],
    [
      'a guard passed for the sentence after closes had passed for it',
      [
        person('bye.', 0, 300),
        closes(0, 300),
        answer('later', 'caller', 0, 300),
        model('Bye.', 300, 600),
        letsGo(300, 600),
      ],
    ],
  ])('does not end the call when %s', (_case, inputs) => {
    expect(walkEngine(inputs).ends).toBe(0)
  })

  it('vetoes a false preclose when judge_exchange classifies it as ongoing_task_or_substep or hold_quote_or_aside', () => {
    const preclose = [
      model('你想去古镇还是海边?', 0, 800),
      person('那就古镇吧就这样', 1000, 1400),
      closes(1000, 1400, 0.89),
      model('好。', 1500, 1700),
      letsGo(1500, 1700, 0.95),
    ]
    expect(walkEngine(preclose).ends).toBe(1)
    const vetoedTask = walkEngine(preclose, () => ({
      kind: 'decided',
      choice: 'ongoing_task_or_substep',
      probabilities: {
        ongoing_task_or_substep: 0.96,
        hold_quote_or_aside: 0.01,
        call_closing_complete: 0.03,
      },
      hangNow: 0.02,
    }))
    expect(vetoedTask.ends).toBe(0)
    expect(vetoedTask.judgeRequests[0]?.['state']).toEqual({
      had_delegation_earlier_in_call: false,
      prior_turns: [{ who: 'model', text: '你想去古镇还是海边?' }],
      caller_latest: '那就古镇吧就这样',
      assistant_reply: '好。',
    })

    const vetoedHold = walkEngine(preclose, () => ({
      kind: 'decided',
      choice: 'hold_quote_or_aside',
      probabilities: {
        ongoing_task_or_substep: 0.05,
        hold_quote_or_aside: 0.85,
        call_closing_complete: 0.1,
      },
      hangNow: 0.1,
    }))
    expect(vetoedHold.ends).toBe(0)
  })

  it('ratifies a closing exchange below fast-path thresholds when judge_exchange answers call_closing_complete, unless a guard reached 0.5 or new caller input arrived in flight', () => {
    const subtleClose = [
      model('好的,已经记下了。', 0, 800),
      person('好嘞,先这样', 1000, 1400),
      closes(1000, 1400, 0.35),
      model('嗯,祝你顺利。', 1500, 1900),
      letsGo(1500, 1900, 0.45),
    ]
    expect(walkEngine(subtleClose).ends).toBe(0)
    const ratified = walkEngine(subtleClose, () => ({
      kind: 'decided',
      choice: 'call_closing_complete',
      probabilities: {
        ongoing_task_or_substep: 0.02,
        hold_quote_or_aside: 0.02,
        call_closing_complete: 0.96,
      },
      hangNow: 0.94,
    }))
    expect(ratified.ends).toBe(1)

    const guardedSoft = [
      model('好的,已经记下了。', 0, 800),
      person('好嘞,先这样', 1000, 1400),
      answer('asks', 'caller', 1000, 1400, 0.55),
      closes(1000, 1400, 0.35),
      model('嗯,祝你顺利。', 1500, 1900),
      letsGo(1500, 1900, 0.45),
    ]
    expect(
      walkEngine(guardedSoft, () => ({
        kind: 'decided',
        choice: 'call_closing_complete',
        probabilities: {
          ongoing_task_or_substep: 0.02,
          hold_quote_or_aside: 0.02,
          call_closing_complete: 0.96,
        },
        hangNow: 0.94,
      })).ends,
    ).toBe(0)

    const interruptedInFlight = walkEngine(subtleClose, () => ({
      kind: 'decided',
      choice: 'call_closing_complete',
      probabilities: {
        ongoing_task_or_substep: 0.02,
        hold_quote_or_aside: 0.02,
        call_closing_complete: 0.96,
      },
      hangNow: 0.94,
      queuedDuring: [person('等一下还有一个问题', 2200, 2600)],
    }))
    expect(interruptedInFlight.ends).toBe(0)
  })

  it('preserves a turn veto when a follow-up model sentence arrives before its lets_go answer, and re-judges once lets_go arrives', () => {
    const beforeFollowupLetsGo = walkEngine(
      [
        model('你想去古镇还是海边?', 0, 800),
        person('那就古镇吧,就这样。', 1000, 1400),
        model('好。', 1500, 1700),
        letsGo(1500, 1700, 0.95),
      ],
      (_req, n) => ({
        kind: 'decided',
        choice: 'ongoing_task_or_substep',
        probabilities: {
          ongoing_task_or_substep: 0.96,
          hold_quote_or_aside: 0.01,
          call_closing_complete: 0.03,
        },
        hangNow: 0.02,
        ...(n === 0
          ? { queuedDuring: [closes(1000, 1400, 0.89), model('那你从哪个城市出发?', 1800, 2300)] }
          : {}),
      }),
    )
    expect(beforeFollowupLetsGo.ends).toBe(0)
    expect(beforeFollowupLetsGo.judgeRequests).toHaveLength(1)

    const afterFollowupLetsGo = walkEngine(
      [
        model('你想去古镇还是海边?', 0, 800),
        person('那就古镇吧,就这样。', 1000, 1400),
        model('好。', 1500, 1700),
        letsGo(1500, 1700, 0.95),
        letsGo(1800, 2300, 0.0),
      ],
      (_req, n) => ({
        kind: 'decided',
        choice: 'ongoing_task_or_substep',
        probabilities: {
          ongoing_task_or_substep: 0.96,
          hold_quote_or_aside: 0.01,
          call_closing_complete: 0.03,
        },
        hangNow: 0.02,
        ...(n === 0
          ? { queuedDuring: [closes(1000, 1400, 0.89), model('那你从哪个城市出发?', 1800, 2300)] }
          : {}),
      }),
    )
    expect(afterFollowupLetsGo.ends).toBe(0)
    expect(afterFollowupLetsGo.judgeRequests).toHaveLength(2)
    expect(afterFollowupLetsGo.judgeRequests[1]?.['state']).toMatchObject({
      caller_latest: '那就古镇吧,就这样。',
      assistant_reply: '好。 那你从哪个城市出发?',
      prior_turns: [{ who: 'model', text: '你想去古镇还是海边?' }],
    })
  })

  it('does not leak an earlier model lets_go across a subsequent overlapping zero-score model sentence into a new caller turn', () => {
    const preTurnHighLetsGoThenZero = walkEngine([
      model('好的,先这样。', 0, 500),
      letsGo(0, 500, 0.95),
      model('不过明天的会几点开?', 600, 2500),
      letsGo(600, 2500, 0.0),
      person('十点吧,先这样', 2200, 2800),
      closes(2200, 2800, 0.3),
    ])
    expect(preTurnHighLetsGoThenZero.ends).toBe(0)
  })

  it('gives every word on, in its order, as it comes; the words of the person wake once work is handed over', () => {
    const said = [
      person('read it', 0, 500),
      errand('d1'),
      person('the second one', 900, 1200),
      model('On it.', 1300, 1500),
      person('bye.', 1600, 1800),
      closes(1600, 1800),
    ]
    const walked = walkEngine(said)
    const texts = walked.heard.map(({ event }) => (event as Vars)['text'])
    expect(texts).toEqual(['read it', 'the second one', 'On it.', 'bye.'])
    expect(walked.woke).toEqual([false, true, true, true])
    expect(walked.errands).toEqual(['d1'])
  })

  it('a closing the person took back with work leaves the call open, and the work is handed over', () => {
    const walked = walkEngine([person('bye.', 900, 1200), closes(900, 1200), errand('d1')])
    expect(walked.errands).toEqual(['d1'])
    expect([walked.ends, walked.vars['answeredCaller'], walked.vars['hadDeleg']]).toEqual([
      0,
      false,
      true,
    ])
    expect(walked.vars['vetoAt']).toBe(900)
  })

  it('keeps a let-go of the model only while it overlaps or follows the sentence of the person', () => {
    expect(walkEngine([letsGo(400, 800)]).vars['replyEndMs']).toBe(800)
    expect(walkEngine([letsGo(400, 800), person('bye', 600, 900)]).vars['replyEndMs']).toBe(800)
    expect(walkEngine([letsGo(400, 800), person('bye', 800, 900)]).vars['replyEndMs']).toBe(800)
    expect(walkEngine([letsGo(400, 800), person('bye', 801, 900)]).vars['replyEndMs']).toBe(-1)
  })
})

type Replayed = Readonly<{
  events: readonly Readonly<{ t: number; event: Vars }>[]
  hangsUp: Readonly<{ t: number; startMs: number }> | null
}>
const TRACED = new Set(['started', 'transcript', 'command', 'asleep'])
const REPLAYED = [
  'mt-cond-pending-07',
  'mt-confirm-option-01',
  'mt-dictation-01',
  'mt-false-preclose-01',
  'mt-keep-open-03',
  'mt-offer-accept-07',
  'mt-offer-none-01',
  'mt-preclose-bye-01',
]

describe('recorded calls through the shipped graph engine on fallback (C503)', () => {
  it.each(REPLAYED)('ends %s where the offline fallback ends it, or not at all', name => {
    const url = new URL(`fixtures/live-replay/${name}.json`, import.meta.url)
    const { events, hangsUp } = JSON.parse(readFileSync(url, 'utf8')) as Replayed
    const inputs = events.map(({ event }) => {
      const source = TRACED.has(String(event['t'])) ? 'session.live-trace' : 'session.live-call'
      return live(source, event)
    })
    const walked = walkEngine(inputs)
    const firstIdx = walked.endedAt[0]
    const hung =
      firstIdx === undefined
        ? null
        : {
            t: events[firstIdx - 1]!.t,
            startMs: events
              .slice(0, firstIdx)
              .filter(({ event }) => event['t'] === 'transcript' && event['who'] === 'caller')
              .at(-1)?.event['startMs'],
          }
    expect(hung).toEqual(hangsUp)
  })
})

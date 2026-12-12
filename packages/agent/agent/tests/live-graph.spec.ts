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
import { HAND_MEDIA_CEILING } from '../src/official-loop/live-graph.ts'
import {
  BACK_INSTRUCTIONS,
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
  WORK_INSTRUCTIONS,
  WORK_OPTIONS,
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
    expect(kinds.has('decide')).toBe(true)
    for (const kind of ['model', 'act', 'chat', 'generate', 'code', 'workflow'])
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
    expect(digest.slice(0, 16)).toBe('229980b1d02e6cec')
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
    const taken = (deleg: string) => ({ lines: [`${deleg}\nby train`], refs: [] })
    const data = { back: 's-1', deleg: 'd1', handed: true, count: 1, ...taken('d1') }
    const handed = {
      command: 'message',
      params: { to: 's-1', text: 'd1\nby train', id: 'live-d1' },
    }
    expect(evaluateLoopExpression(args, data)).toEqual({ ok: handed })
    expect(evaluateLoopExpression(args, data)).toEqual({ ok: handed })
    expect(
      evaluateLoopExpression(args, { ...data, deleg: 'call id/7', ...taken('call id/7') }),
    ).toEqual({
      ok: { command: 'message', params: { to: 's-1', text: 'call id/7\nby train', id: 'live-n1' } },
    })
    expect(evaluateLoopExpression(args, { ...data, handed: false })).toEqual({
      ok: { command: 'message', params: { to: 's-1', text: 'd1\nby train' } },
    })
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
    back: 's-1',
    ...more,
  })

  it('IntakeKeptForBack (AG-67): an ordinary entry stays with the front, its words and each original a part', () => {
    const keeps = routes('told')[1]
    const held = [{ source: 'screen', seq: 3, text: 'older', ref: null }]
    const data = at(entry({}, [ref('k-1')]), { held, seq: 4 })
    expect(evaluateLoopExpression(String(keeps?.when), data)).toEqual({ ok: true })
    expect(evaluateLoopExpression(String(keeps?.set?.['held']), data)).toEqual({
      ok: [
        { source: 'screen', seq: 4, text: 'a map', ref: null },
        { source: 'screen', seq: 4, text: '', ref: ref('k-1') },
      ],
    })
    expect(keeps?.to).toBe('next')
  })

  it('IntakeOnlyWithHand (AG-67): a message goes out at a delegation, at what the member types and at an entry that wakes, nowhere else', () => {
    const tools = Object.entries(NODES).flatMap(([name, node]) =>
      node.kind === 'tool' && String(node['arguments']).includes("'message'") ? [name] : [],
    )
    expect(tools).toEqual(['pass', 'hand'])
    expect(routesInto('hand')).toEqual(['handover.evaluated'])
    expect(routesInto('pass')).toEqual(['route.evaluated', 'told.evaluated'])
    const member = routes('route').find(route => route.to === 'pass')
    const typed = { id: 'in-2', source: 'session.member', text: 'hello', media: [] }
    expect(evaluateLoopExpression(String(member?.when), at(typed))).toEqual({ ok: true })
    expect(evaluateLoopExpression(String(member?.when), at(entry({})))).toEqual({ ok: false })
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
    const route = routes('route').find(one => one.set?.['deleg'] === "'said' + string(count)")
    const whether = (vars: Readonly<Record<string, LoopData>>, probability = 1) =>
      evaluateLoopExpression(
        String(route?.when),
        at(said(probability), { call: 'c-1', deleg: null, ...vars }),
      )
    expect(whether({})).toEqual({ ok: true })
    expect(whether({}, 0.89)).toEqual({ ok: false })
    expect(whether({ back: null })).toEqual({ ok: false })
    expect(whether({ deleg: 'd-1' })).toEqual({ ok: false })
    expect(route?.set?.['mine']).toBe('true')
    expect(route?.set?.['handed']).toBe('true')
    expect(route?.to).toBe('next')
  })

  it('the call balking at the screen hands the work over too: a worker can see what it cannot', () => {
    // It is true that the call sees no screen. Answering the caller that the thing cannot be done leaves them
    // with nothing, so the loop hands their words over instead, exactly as it does when the call says it has.
    const balked = (probability: number) => ({
      id: 'x',
      source: 'session.live-call',
      live: {
        call: 'c-1',
        event: { t: 'answer', name: 'balked', who: 'model', probability, startMs: 0, endMs: 1 },
      },
    })
    const route = routes('route').find(one => one.set?.['deleg'] === "'said' + string(count)")
    const whether = (vars: Readonly<Record<string, LoopData>>, probability = 1) =>
      evaluateLoopExpression(
        String(route?.when),
        at(balked(probability), { call: 'c-1', deleg: null, ...vars }),
      )
    expect(whether({})).toEqual({ ok: true })
    expect(whether({}, 0.89)).toEqual({ ok: false })
    expect(whether({ back: null })).toEqual({ ok: false })
    expect(whether({ deleg: 'd-1' })).toEqual({ ok: false })
  })

  it('a delegation the loop made itself is never named back to the call: the call knows no such delegation', () => {
    const back = routes('route').find(one => String(one.when).includes('from == back'))
    const said = (marked: string, mine: boolean) =>
      evaluateLoopExpression(String(back?.set?.['about']), {
        mine,
        batch: [{ said: { text: `${marked}\nthe answer` } }],
        i: 0,
      })
    expect(said('speak d-1', false)).toEqual({ ok: 'd-1' })
    expect(said('speak said0', true)).toEqual({ ok: null })
    expect(
      evaluateLoopExpression(String(NODES['refuse']?.['about']), { mine: true, deleg: 'said0' }),
    ).toEqual({ ok: null })
    expect(
      evaluateLoopExpression(String(NODES['refuse']?.['about']), { mine: false, deleg: 'd-1' }),
    ).toEqual({ ok: 'd-1' })
  })

  it('HeldHandedOnce (AG-67): every way into a message empties what the front kept, and so does the end of the call', () => {
    const into = [
      routes('handover')[0],
      routes('told')[0],
      routes('route').find(r => r.to === 'pass'),
    ]
    expect(into.map(route => route?.set?.['held'])).toEqual(['[]', '[]', '[]'])
    expect(routes('route').find(route => route.to === 'after_hangup')?.set).toEqual({ held: '[]' })
    const args = String(NODES['pass']?.['arguments'])
    const refs = Array.from({ length: 10 }, (_, k) => ref(`k-${String(k)}`))
    expect(evaluateLoopExpression(args, { back: 's-1', lines: ['hello'], refs })).toEqual({
      ok: {
        command: 'message',
        params: {
          to: 's-1',
          text: 'hello\n2 earlier originals are not attached.',
          media: refs.slice(2),
        },
      },
    })
    expect(HAND_MEDIA_CEILING).toBe(8)
  })

  it('UrgeAtOnce (AG-67): an entry that wakes goes to the session at once with what was kept, and is not kept', () => {
    const urges = routes('told')[0]
    const held = [
      { source: 'screen', seq: 3, text: 'older', ref: null },
      { source: 'screen', seq: 3, text: '', ref: ref('k-0') },
    ]
    const data = at(entry({ wake: true }, [ref('k-1')]), { held })
    expect(evaluateLoopExpression(String(urges?.when), data)).toEqual({ ok: true })
    expect(evaluateLoopExpression(String(urges?.when), at(entry({})))).toEqual({ ok: false })
    expect(urges?.to).toBe('pass')
    expect(evaluateLoopExpression(String(urges?.set?.['lines']), data)).toEqual({
      ok: ['a map', 'older'],
    })
    expect(evaluateLoopExpression(String(urges?.set?.['refs']), data)).toEqual({
      ok: [ref('k-0'), ref('k-1')],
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
    ]).toEqual([0.21, 0.9, 0.9, 0.5, 0.9, 0.71, 0.02, 0.2])
    expect(NODES['judge_exchange']).toMatchObject({
      kind: 'decide',
      name: 'exchange',
      options: EXCHANGE_OPTIONS,
      checks: { hang_now: HANG_NOW_INSTRUCTIONS },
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
      const opened = (NODES[node]?.exits?.['opened'] ?? []) as readonly Exit[]
      for (const exit of opened)
        expect(exit.set).toMatchObject({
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
          // The note of the call before is not this call's: the judge of a sentence must not read it.
          noted: "''",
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

type WorkReply = keyof typeof WORK_OPTIONS | 'refused' | 'failed' | 'blocked'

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
  onWork: (request: Readonly<Record<string, LoopData>>) => WorkReply = () => 'failed',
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
  const workRequests: Readonly<Record<string, LoopData>>[] = []
  const messages: string[] = []

  for (let guard = 0; queue.length > 0 && guard < 10_000; guard += 1) {
    const call = queue.shift()!
    if (call.ask.kind !== 'node') throw new Error('unexpected withdrawal')
    const kind = call.ask.entry
    let reply: readonly [string, LoopData]
    if (kind === 'runtime_context') {
      reply = ['read', { values: { 'session.loop-selection': { previous: 'default' } } }]
    } else if (kind === 'extend') {
      reply = ['passed', { object: call.ask.request['object'] ?? null }]
    } else if (kind === 'live_open') {
      reply = ['opened', { call: 'c-1' }]
    } else if (kind === 'agent') {
      reply = ['backgrounded', { backgrounded: { session: 's-1' } }]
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
    } else if (kind === 'decide' && call.place.node === 'judge_work') {
      workRequests.push(call.ask.request)
      const judged = onWork(call.ask.request)
      reply =
        judged === 'failed'
          ? ['failed', { ok: false, failed: true, text: 'no decisions model' }]
          : [judged, { ok: true, choice: judged }]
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
            checks: { hang_now: judged.hangNow },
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
    } else if (kind === 'tool') {
      const args = call.ask.request['arguments'] as
        | { command?: string; params?: { text?: string } }
        | undefined
      if (args?.command === 'message' && typeof args.params?.text === 'string')
        messages.push(args.params.text)
      reply = ['result', {}]
    } else if (kind === 'live_say') {
      reply = ['taken', {}]
    } else if (kind === 'select_loop') {
      reply = ['selected', {}]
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
  return { vars: state.root.vars, ends, endedAt, judges, judgeRequests, workRequests, messages }
}

const live = (source: string, event: Vars) => ({ id: 'x', source, live: { call: 'c-1', event } })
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

  it('restores held caller words back to fresh when judge_exchange vetoes so an active delegation receives them at handover', () => {
    const vetoedWithoutDeleg = walkEngine(
      [
        model('你想去古镇还是海边?', 800, 1400),
        person('那就古镇吧,就这样。', 1600, 2000),
        closes(1600, 2000, 0.89),
        model('好。', 2100, 2300),
        letsGo(2100, 2300, 0.95),
      ],
      () => ({
        kind: 'decided',
        choice: 'ongoing_task_or_substep',
        probabilities: {
          ongoing_task_or_substep: 0.96,
          hold_quote_or_aside: 0.01,
          call_closing_complete: 0.03,
        },
        hangNow: 0.02,
      }),
    )
    expect(vetoedWithoutDeleg.ends).toBe(0)
    expect([vetoedWithoutDeleg.vars['kept'], vetoedWithoutDeleg.vars['fresh']]).toEqual([
      '',
      '那就古镇吧,就这样。',
    ])

    const vetoedInSameBatchForActiveDelegation = walkEngine(
      [person('先看周末', 0, 300), model('你想去哪?', 400, 700), letsGo(400, 700, 0.1)],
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
          ? {
              queuedDuring: [
                errand('d1'),
                person('那就古镇吧,就这样。', 1600, 2000),
                closes(1600, 2000, 0.89),
                model('好。', 2100, 2300),
                letsGo(2100, 2300, 0.95),
              ],
            }
          : {}),
      }),
    )
    expect(vetoedInSameBatchForActiveDelegation.ends).toBe(0)
    expect(vetoedInSameBatchForActiveDelegation.messages).toEqual([
      'd1\n先看周末\n那就古镇吧,就这样。',
    ])

    const vetoedFollowupAfterHandedDelegation = walkEngine(
      [
        person('先看周末', 0, 300),
        errand('d1'),
        person('那就古镇吧', 500, 800),
        model('好。', 900, 1100),
        letsGo(900, 1100, 0.2),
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
          ? {
              queuedDuring: [
                person('还是海边吧,就这样。', 1600, 2000),
                closes(1600, 2000, 0.89),
                model('好。', 2100, 2300),
                letsGo(2100, 2300, 0.95),
              ],
            }
          : {}),
      }),
    )
    expect(vetoedFollowupAfterHandedDelegation.ends).toBe(0)
    expect(vetoedFollowupAfterHandedDelegation.messages).toEqual([
      'd1\n先看周末',
      'd1\n那就古镇吧',
      'd1\n还是海边吧,就这样。',
    ])
  })

  it('keeps the closing sentence out of the words that go to the session, and puts it back before a later sentence or delegation', () => {
    const read = walkEngine([person('read it', 0, 500)]).vars
    expect([read['fresh'], read['before'], read['lastAt']]).toEqual(['read it', '', 0])
    const marked = walkEngine([
      person('read it', 0, 500),
      person('bye.', 900, 1200),
      closes(900, 1200),
    ]).vars
    expect([marked['answeredCaller'], marked['kept'], marked['fresh']]).toEqual([
      true,
      'bye.',
      'read it',
    ])
    const again = walkEngine([
      person('read it', 0, 500),
      person('bye.', 900, 1200),
      closes(900, 1200),
      person('wait.', 2000, 2300),
    ]).vars
    expect([again['answeredCaller'], again['kept'], again['fresh'], again['before']]).toEqual([
      false,
      '',
      'read it\nbye.\nwait.',
      'read it\nbye.',
    ])
    const ended = walkEngine([
      person('read it', 0, 500),
      person('bye.', 900, 1200),
      closes(900, 1200),
      model('Bye.', 1000, 1300),
      letsGo(1000, 1300),
    ]).vars
    expect([ended['ending'], ended['kept'], ended['fresh']]).toEqual([true, 'bye.', 'read it'])
    const voidedRun = walkEngine([
      person('read it', 0, 500),
      person('bye.', 900, 1200),
      closes(900, 1200),
      errand('d1'),
    ])
    const voided = voidedRun.vars
    expect(voidedRun.messages).toEqual(['d1\nread it\nbye.'])
    expect([voided['answeredCaller'], voided['kept'], voided['fresh'], voided['hadDeleg']]).toEqual(
      [false, '', '', true],
    )
    expect(voided['vetoAt']).toBe(900)
  })

  it('is woken by the answers of the call, never by the transcript', () => {
    expect(NODES['listen']?.['wait']).not.toContain('session.live-trace')
    expect(NODES['listen']?.['wait']).toContain('session.live-call')
    expect(NODES['listen_reply']).toBeUndefined()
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

describe('the official live loop: whether a sentence needs the worker is asked of the sentence', () => {
  const never = () => ({ kind: 'failed' }) as const
  const note = (text: string) => ({
    id: 'in-1',
    source: 'live.intake',
    text,
    media: [],
    said: { source: 'screen', text, carry: 1 },
  })

  it('asks a decisions model no graph names, with the sentence, the turns before it and the notes of the call', () => {
    expect(NODES['judge_work']).toMatchObject({
      kind: 'decide',
      name: 'work',
      options: WORK_OPTIONS,
    })
    expect(NODES['judge_work']?.['model']).toBeUndefined()
    expect(evaluateLoopExpression(String(NODES['judge_work']?.['instructions']), {})).toEqual({
      ok: WORK_INSTRUCTIONS,
    })
    const run = walkEngine(
      [
        person('你好', 0, 300),
        model('你好,有什么事?', 400, 700),
        note('[screen] Window "Editor": picture 1: screen #1'),
        person('这个报错是什么意思', 1000, 1400),
      ],
      never,
      () => 'talk_handles',
    )
    expect(run.workRequests.map(request => request['state'])).toEqual([
      { prior_turns: [], caller_latest: '你好', notes: '' },
      {
        prior_turns: [
          { who: 'caller', text: '你好' },
          { who: 'model', text: '你好,有什么事?' },
        ],
        caller_latest: '这个报错是什么意思',
        notes: '[screen] Window "Editor": picture 1: screen #1',
      },
    ])
    expect(run.messages).toEqual([])
  })

  it('the turns before include what the call was still saying when the person began to answer it', () => {
    // The call asks how many are going and the person answers over the end of the question: the question
    // overlaps the answer, and without it the answer is two words about nothing.
    const run = walkEngine(
      [
        person('帮我找个周末去的地方', 0, 400),
        model('几个人去?', 500, 1200),
        person('两个大人', 1000, 1500),
      ],
      never,
      () => 'talk_handles',
    )
    expect(run.workRequests.at(-1)?.['state']).toEqual({
      prior_turns: [
        { who: 'caller', text: '帮我找个周末去的地方' },
        { who: 'model', text: '几个人去?' },
      ],
      caller_latest: '两个大人',
      notes: '',
    })
  })

  it('is asked only where there is a worker to hand to and no work under way', () => {
    const exits = [NODES['route']?.exits?.['evaluated']].flat() as readonly {
      when?: string
      to?: string
    }[]
    const route = exits.find(one => one.to === 'judge_work')
    const said = {
      id: 'x',
      source: 'session.live-trace',
      live: {
        call: 'c-1',
        event: { t: 'transcript', who: 'caller', text: '帮我查', startMs: 0, endMs: 1 },
      },
    }
    const whether = (vars: Readonly<Record<string, LoopData>>) =>
      evaluateLoopExpression(String(route?.when), {
        batch: [said],
        i: 0,
        call: 'c-1',
        back: 's-1',
        deleg: null,
        ...vars,
      })
    expect(whether({})).toEqual({ ok: true })
    expect(whether({ back: null })).toEqual({ ok: false })
    expect(whether({ deleg: 'd-1' })).toEqual({ ok: false })
    expect(whether({ call: 'c-2' })).toEqual({ ok: false })
  })

  it('a sentence that needs the worker is handed over at once, before the call has said a word about it', () => {
    const run = walkEngine(
      [person('帮我查一下明天去杭州的高铁', 0, 400)],
      never,
      () => 'needs_worker',
    )
    expect(run.messages).toEqual(['said0\n帮我查一下明天去杭州的高铁'])
    expect([run.vars['deleg'], run.vars['mine'], run.vars['count']]).toEqual(['said0', true, 1])
  })

  it('a sentence talking handles is handed to nobody, and so is one the judge gave no answer for', () => {
    for (const answer of ['talk_handles', 'refused', 'failed', 'blocked'] as const) {
      const run = walkEngine([person('今天真是累死了', 0, 400)], never, () => answer)
      expect([answer, run.messages, run.vars['deleg']]).toEqual([answer, [], null])
    }
  })

  it('is not asked while a delegation is under way: those words ride along with it', () => {
    const run = walkEngine(
      [errand('d1'), person('帮我查高铁', 0, 400), person('要靠窗的', 600, 900)],
      never,
      () => 'needs_worker',
    )
    expect(run.workRequests).toEqual([])
    expect(run.messages).toEqual(['d1', 'd1\n帮我查高铁', 'd1\n要靠窗的'])
  })

  it('is asked again once the work is answered: the next sentence starts work of its own', () => {
    const run = walkEngine(
      [
        person('帮我查高铁', 0, 400),
        {
          id: 'm-1',
          source: 'dispatch.message',
          said: { from: 's-1', text: 'speak said0\n九点零五有一班。' },
        },
        person('订吧,靠窗', 2000, 2400),
      ],
      never,
      () => 'needs_worker',
    )
    expect(run.workRequests.map(request => (request['state'] as Vars)['caller_latest'])).toEqual([
      '帮我查高铁',
      '订吧,靠窗',
    ])
    expect(run.messages).toEqual(['said0\n帮我查高铁', 'said1\n订吧,靠窗'])
  })

  it('work the loop handed over ends when the worker speaks its result, as work the call handed over does', () => {
    const back = (text: string) => ({
      id: 'm-1',
      source: 'dispatch.message',
      said: { from: 's-1', text },
    })
    const asked: string[] = []
    const judge = (request: Readonly<Record<string, LoopData>>) => {
      const latest = String((request['state'] as Vars)['caller_latest'])
      asked.push(latest)
      return latest === '帮我查高铁' ? 'needs_worker' : 'talk_handles'
    }
    const spoken = walkEngine(
      [
        person('帮我查高铁', 0, 400),
        back('speak said0\n九点零五有一班。'),
        person('好的谢谢', 2000, 2300),
      ],
      never,
      judge,
    )
    // Before, the loop's own delegation never ended: every later sentence went to the worker, thanks included.
    expect(spoken.messages).toEqual(['said0\n帮我查高铁'])
    expect(spoken.vars['deleg']).toBe(null)
    expect(asked).toEqual(['帮我查高铁', '好的谢谢'])
    // Progress is not the result: the work is still under way, and what is said next rides along with it.
    const working = walkEngine(
      [
        person('帮我查高铁', 0, 400),
        back('context said0\n在查了。'),
        person('要靠窗的', 2000, 2300),
      ],
      never,
      judge,
    )
    expect(working.messages).toEqual(['said0\n帮我查高铁', 'said0\n要靠窗的'])
    // A result marked for other work ends nothing.
    const other = walkEngine(
      [person('帮我查高铁', 0, 400), back('speak said7\n别的事。'), person('要靠窗的', 2000, 2300)],
      never,
      judge,
    )
    expect(other.vars['deleg']).toBe('said0')
  })

  it('a goodbye the judge leaves to talking still ends the call', () => {
    const run = walkEngine(
      [
        person('好的,就这样,挂了吧,再见。', 20600, 23000),
        model('好,再见。', 21600, 22800),
        letsGo(21600, 22800),
        closes(20600, 23000),
      ],
      never,
      () => 'talk_handles',
    )
    expect([run.ends, run.messages]).toEqual([1, []])
  })

  it('a goodbye the judge wrongly sends to the worker does not end the call: a missed hang-up, never a wrong one', () => {
    const run = walkEngine(
      [
        person('好的,就这样,挂了吧,再见。', 20600, 23000),
        model('好,再见。', 21600, 22800),
        letsGo(21600, 22800),
        closes(20600, 23000),
      ],
      never,
      () => 'needs_worker',
    )
    expect(run.ends).toBe(0)
  })
})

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
} from '@omne-harness/agent-contract'
import { canonical } from '../src/canonical.ts'
import { LIVE_LOOP, OFFICIAL_LOOP, OFFICIAL_LOOPS } from '../src/official-loop/index.ts'
import { HAND_MEDIA_CEILING } from '../src/official-loop/live-graph.ts'
import {
  BACK_INSTRUCTIONS,
  CLOSES,
  CLOSES_FROM,
  DONE,
  DONE_FROM,
  DONE_LETS_GO_FROM,
  FRONT_INSTRUCTIONS,
  GUARD_FROM,
  GUARDS,
  LETS_GO,
  LETS_GO_FROM,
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
  it('asks the person five guards, closes and done, and asks the model whether it lets the person go', () => {
    const guards = ['asks', 'other_end', 'quote', 'later', 'keep']
    const asked = [
      ...guards.map(name => ({
        name,
        about: 'caller',
        instructions: GUARDS[name as keyof typeof GUARDS],
        from: GUARD_FROM,
      })),
      { name: 'closes', about: 'caller', instructions: CLOSES, from: CLOSES_FROM },
      { name: 'done', about: 'caller', instructions: DONE, from: DONE_FROM },
      { name: 'lets_go', about: 'model', instructions: LETS_GO, from: DONE_LETS_GO_FROM },
    ]
    for (const node of ['open', 'open_media'])
      expect(evaluateLoopExpression(String(NODES[node]?.['asks']), {})).toEqual({ ok: asked })
    expect([CLOSES_FROM, DONE_FROM, GUARD_FROM, LETS_GO_FROM, DONE_LETS_GO_FROM]).toEqual([
      0.21, 0.9, 0.9, 0.9, 0.71,
    ])
    expect(LETS_GO).toBe(
      `Judge only the assistant's latest words.\n\nTrue when: with these words the assistant accepts that the call is ending: it says goodbye, or tells the caller to go ahead, take care or talk another time ("好的你先忙", "下次再聊", "talk soon").\nFalse when: it asks something, offers or starts work, or the call goes on.`,
    )
    const latest = `Judge only the caller's latest words, in the light of the call so far. The words come from speech recognition and may be wrong.`
    for (const text of [CLOSES, DONE, ...Object.values(GUARDS)])
      expect(text.split('\n\n')[0]).toBe(latest)
    expect(CLOSES.split('\n\n')[1]).toBe(
      `True when: with these words the caller closes this phone call: a goodbye ("bye", "talk later", "good night"), asking to hang up or end the call, leaving ("I have to go", "the teacher is here, talk later"), or a closing phrase such as 就这样, 先这样, 就到这儿, "that's all" or "let's leave it here" when the caller asks for nothing new.`,
    )
    expect(DONE.split('\n\n')[1]).toBe(
      `True when: just before these words the assistant asked whether the caller needs anything else from it, or offered to end the call, and with these words the caller says nothing more is needed or agrees to end the call ("no, that's all", "没了", "不用了", "好", "行").\nFalse when: the assistant's question was about one item, one step or a list inside a task; or the caller asks for anything.`,
    )
    expect(GUARDS.asks.split('\n\n')[1]).toBe(
      `True when: these words contain a request or a question for the assistant anywhere in them, even after a goodbye or a closing phrase, as in "OK bye. Oh, and what about the hotel?" or "that's it for this, now check the flights". Asking the assistant to hang up or end this call is not such a request.`,
    )
  })

  it('asks the call to end only from the route, and goes on as before whatever the end answers', () => {
    expect(NODES['hang']?.kind).toBe('live_end')
    expect(routesInto('hang')).toEqual(['route.evaluated', 'route.evaluated'])
    const exits = NODES['hang']?.exits ?? {}
    expect(Object.keys(exits).toSorted()).toEqual(['requested', 'settled', 'unavailable'])
    for (const exit of Object.values(exits)) expect(exit).toEqual({ to: 'next' })
  })

  it('opens each call with no mark, no guard and no end asked', () => {
    for (const node of ['open', 'open_media']) {
      const opened = (NODES[node]?.exits?.['opened'] ?? []) as readonly Exit[]
      for (const exit of opened)
        expect(exit.set).toMatchObject({
          bye: 'false',
          ending: 'false',
          lastAt: 'null',
          letGoTo: 'null',
          vetoAt: 'null',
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
        answer('keep', 'caller', 0, 300),
        person('ok, bye.', 1000, 1300),
        closes(1000, 1300),
        model('Talk soon.', 1300, 1600),
        letsGo(1300, 1600),
      ],
    ],
  ])('asks the call to end once when %s', (_case, inputs) => {
    const walked = walk(inputs)
    expect(walked.went.map(to => to ?? 'next')).toEqual([
      ...inputs.slice(1).map(() => 'next'),
      'hang',
    ])
    expect(walk([...inputs, model('Bye!', 5000, 5300), letsGo(5000, 5300)]).ends).toBe(1)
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
    ...['asks', 'other_end', 'quote', 'later', 'keep'].map(
      (guard): readonly [string, readonly Vars[]] => [
        `the guard ${guard} passed for the same sentence`,
        [
          person('bye, oh wait.', 0, 300),
          answer(guard, 'caller', 0, 300),
          closes(0, 300),
          model('Bye.', 300, 600),
          letsGo(300, 600),
        ],
      ],
    ),
    [
      'Order 1 closes passed without done, and lets_go stayed below 0.9',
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
        answer('keep', 'caller', 0, 300),
        model('Bye.', 300, 600),
        letsGo(300, 600),
      ],
    ],
  ])('does not end the call when %s', (_case, inputs) => {
    expect(walk(inputs).ends).toBe(0)
  })

  it('does nothing with an answer when no call is open', () => {
    const closed = { ...START, call: null }
    expect(walk([person('bye.', 0, 300), closes(0, 300), letsGo(0, 600)], closed).ends).toBe(0)
  })

  it('keeps the closing sentence out of the words that go to the session, and puts it back before a later sentence', () => {
    const read = walk([person('read it', 0, 500)]).vars
    expect([read['fresh'], read['before'], read['lastAt']]).toEqual(['read it', '', 0])
    const marked = walk([person('bye.', 900, 1200), closes(900, 1200)], read).vars
    expect([marked['bye'], marked['kept'], marked['fresh']]).toEqual([true, 'bye.', 'read it'])
    const again = walk([person('wait.', 2000, 2300)], marked).vars
    expect([again['bye'], again['kept'], again['fresh'], again['before']]).toEqual([
      false,
      '',
      'read it\nbye.\nwait.',
      'read it\nbye.',
    ])
    const ended = walk([letsGo(1000, 1300)], marked).vars
    expect([ended['ending'], ended['kept'], ended['fresh']]).toEqual([true, 'bye.', 'read it'])
    const voided = walk([errand('d1')], marked).vars
    expect([voided['bye'], voided['kept'], voided['fresh'], voided['letGoTo']]).toEqual([
      false,
      '',
      'read it\nbye.',
      null,
    ])
    expect(voided['vetoAt']).toBe(900)
    const bothMarked = walk(
      [person('没了', 900, 1200), closes(900, 1200), done(900, 1200)],
      read,
    ).vars
    expect([
      bothMarked['bye'],
      bothMarked['doneBye'],
      bothMarked['kept'],
      bothMarked['fresh'],
    ]).toEqual([true, true, '没了', 'read it'])
    const bothVoided = walk([errand('d2')], bothMarked).vars
    expect([
      bothVoided['bye'],
      bothVoided['doneBye'],
      bothVoided['kept'],
      bothVoided['fresh'],
    ]).toEqual([false, false, '', 'read it\n没了'])
  })

  it('is woken by the answers of the call, never by the transcript', () => {
    expect(NODES['listen']?.['wait']).not.toContain('session.live-trace')
    expect(NODES['listen']?.['wait']).toContain('session.live-call')
    expect(NODES['listen_reply']).toBeUndefined()
  })

  it('keeps a let-go of the model only while it overlaps or follows the sentence of the person', () => {
    const said = walk([letsGo(400, 800)]).vars
    expect(said['letGoTo']).toBe(800)
    expect(walk([person('bye', 600, 900)], said).vars['letGoTo']).toBe(800)
    expect(walk([person('bye', 800, 900)], said).vars['letGoTo']).toBe(800)
    expect(walk([person('bye', 801, 900)], said).vars['letGoTo']).toBe(null)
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

describe('recorded calls through the route of the shipped graph (C503)', () => {
  it.each(REPLAYED)('ends %s where the offline simulation ends it, or not at all', name => {
    const url = new URL(`fixtures/live-replay/${name}.json`, import.meta.url)
    const { events, hangsUp } = JSON.parse(readFileSync(url, 'utf8')) as Replayed
    let vars = START
    let hung: Readonly<{ t: number; startMs: unknown }> | null = null
    for (const { t, event } of events) {
      const source = TRACED.has(String(event['t'])) ? 'session.live-trace' : 'session.live-call'
      const next = decide(vars, live(source, event))
      if (next.to === 'hang') {
        hung = { t, startMs: vars['lastAt'] }
        break
      }
      vars = next.vars
    }
    expect(hung).toEqual(hangsUp)
  })
})

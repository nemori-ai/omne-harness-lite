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
import {
  BACK_INSTRUCTIONS,
  CLOSES,
  CLOSES_FROM,
  CLOSES_WITH_GOODBYE_FROM,
  FAREWELL,
  FAREWELL_FROM,
  FRONT_INSTRUCTIONS,
  GUARD_FROM,
  GUARDS,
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
  it('asks the person five guards, then closes from the lower line, and asks the model farewell', () => {
    const guards = ['asks', 'other_end', 'quote', 'later', 'keep']
    const asked = [
      ...guards.map(name => ({
        name,
        about: 'caller',
        instructions: GUARDS[name as keyof typeof GUARDS],
        from: GUARD_FROM,
      })),
      { name: 'closes', about: 'caller', instructions: CLOSES, from: CLOSES_WITH_GOODBYE_FROM },
      { name: 'farewell', about: 'model', instructions: FAREWELL, from: FAREWELL_FROM },
    ]
    for (const node of ['open', 'open_media'])
      expect(evaluateLoopExpression(String(NODES[node]?.['asks']), {})).toEqual({ ok: asked })
    expect([CLOSES_FROM, CLOSES_WITH_GOODBYE_FROM, GUARD_FROM, FAREWELL_FROM]).toEqual([
      0.8, 0.3, 0.9, 0.8,
    ])
    expect(FAREWELL).toBe(
      'True when: the assistant has just said goodbye to the caller to end the call.\nFalse when: the assistant is doing or promising work, asking something, or the call goes on.',
    )
    const latest = `Judge only the caller's latest words, in the light of the call so far. The words come from speech recognition and may be wrong.`
    for (const text of [CLOSES, ...Object.values(GUARDS)])
      expect(text.split('\n\n')[0]).toBe(latest)
    expect(CLOSES.split('\n\n')[1]).toBe(
      `True when: with these words the caller closes this phone call: a goodbye ("bye", "talk later", "good night"), asking to hang up or end the call, leaving ("I have to go", "the teacher is here, talk later"), or a closing phrase such as 就这样, 先这样, 就到这儿, "that's all" or "let's leave it here" when the caller asks for nothing new.`,
    )
    expect(GUARDS.asks.split('\n\n')[1]).toBe(
      `True when: these words contain a request or a question for the assistant anywhere in them, even after a goodbye or a closing phrase, as in "OK bye. Oh, and what about the hotel?" or "that's it for this, now check the flights". Asking the assistant to hang up or end this call is not such a request.`,
    )
  })

  it('asks the call to end only from the route, and goes on as before whatever the end answers', () => {
    expect(NODES['hang']?.kind).toBe('live_end')
    expect(routesInto('hang')).toEqual(Array.from({ length: 4 }, () => 'route.evaluated'))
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
          repliedTo: 'null',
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
const closes = (startMs: number, endMs: number) => answer('closes', 'caller', startMs, endMs)
const closesAt = (probability: number, startMs: number, endMs: number) =>
  answer('closes', 'caller', startMs, endMs, probability)
const goodbye = (startMs: number, endMs: number, probability = 1) =>
  answer('farewell', 'model', startMs, endMs, probability)
const errand = (id: string) => live('session.live-call', { t: 'delegation', id, offsetMs: 0 })

describe('the official live loop: the person closes and the model has said a sentence after it (C503)', () => {
  it.each([
    [
      'the model said goodbye over the end of the person, its answer first (call A of 503)',
      [
        person('好的,就这样,挂了吧,再见。', 20600, 23000),
        model('好,再见。', 21600, 22800),
        closes(20600, 23000),
      ],
      [undefined, 'next', 'hang'],
    ],
    [
      'the model began its goodbye before the person (call C of 503)',
      [model('嗯,再见。', 3600, 4600), person('再见', 3800, 4000), closes(3800, 4000)],
      ['next', 'next', 'hang'],
    ],
    [
      'the person said goodbye, then the model after it',
      [person('bye.', 0, 300), closes(0, 300), model('Bye.', 300, 600)],
      ['next', 'next', 'hang'],
    ],
    [
      'the two overlap, the answer of the person first',
      [person('bye.', 1000, 2000), closes(1000, 2000), model('Bye.', 1500, 2500)],
      ['next', 'next', 'hang'],
    ],
    [
      'a guard passed for an earlier sentence, not for this one',
      [
        person('wait, one more thing', 0, 300),
        answer('keep', 'caller', 0, 300),
        person('ok, bye.', 1000, 1300),
        closes(1000, 1300),
        model('Talk soon.', 1300, 1600),
      ],
      ['next', 'next', 'next', 'next', 'hang'],
    ],
  ])('asks the call to end once when %s', (_case, inputs, went) => {
    const walked = walk(inputs)
    expect(walked.went.map(to => to ?? 'next')).toEqual(went.map(to => to ?? 'next'))
    expect(walked.ends).toBe(1)
    expect(walk([...inputs, model('Bye!', 5000, 5300)], START).ends).toBe(1)
  })

  it.each<readonly [string, readonly Vars[]]>([
    ['only the person said goodbye', [person('bye.', 0, 300), closes(0, 300)]],
    ['only the model said goodbye', [model('Bye.', 0, 300)]],
    [
      'the model answered a question but said no sentence after the person',
      [person('bye.', 0, 300), closes(0, 300), answer('farewell', 'model', 300, 600)],
    ],
    [
      'the model had finished its goodbye before the person began',
      [model('Bye.', 0, 300), person('bye.', 1000, 1300), closes(1000, 1300)],
    ],
    [
      'a goodbye of the model came after the person had begun a later sentence, said before it',
      [person('wait', 2000, 2300), model('Bye.', 1000, 1500), closes(2000, 2300)],
    ],
    [
      'a goodbye the model had finished before the person began came after the person was marked',
      [person('bye.', 2000, 2300), closes(2000, 2300), model('Bye.', 1000, 1500)],
    ],
    [
      'the model said goodbye, then the person said a sentence that does not overlap it',
      [
        person('read it', 0, 500),
        model('Bye.', 400, 800),
        person('bye.', 2000, 2300),
        closes(2000, 2300),
      ],
    ],
    [
      'the person said something else after the goodbye',
      [
        person('bye.', 0, 300),
        closes(0, 300),
        person('wait, one more thing', 1000, 1500),
        model('Sure.', 1200, 1600),
      ],
    ],
    [
      'a delegation came between the goodbye of the person and that of the model',
      [person('bye.', 0, 300), closes(0, 300), errand('d1'), model('Bye.', 300, 600)],
    ],
    [
      'a delegation came between the goodbye of the model and the answer of the person',
      [person('bye.', 0, 300), model('Bye.', 300, 600), errand('d1'), closes(0, 300)],
    ],
    [
      'the answer of the person was not to the latest sentence',
      [
        person('bye.', 0, 300),
        person('and one more', 1000, 1300),
        closes(0, 300),
        model('Bye.', 1100, 1500),
      ],
    ],
    [
      'the questions were not asked of these sides, or not asked at all',
      [
        person('bye.', 0, 300),
        answer('closes', 'model', 0, 300),
        answer('farewell', 'caller', 0, 300),
        answer('weather', 'caller', 0, 300),
        answer('end_call', 'caller', 0, 300),
        model('Bye.', 300, 600),
      ],
    ],
    ...['asks', 'other_end', 'quote', 'later', 'keep'].map(
      guard =>
        [
          `the guard ${guard} passed for the same sentence`,
          [
            person('bye, oh wait.', 0, 300),
            answer(guard, 'caller', 0, 300),
            closes(0, 300),
            model('Sure.', 300, 600),
          ],
        ] as const,
    ),
    [
      'a guard passed for the sentence after closes had passed for it',
      [
        person('bye.', 0, 300),
        closes(0, 300),
        answer('keep', 'caller', 0, 300),
        model('Sure.', 300, 600),
      ],
    ],
  ])('does not end the call when %s', (_case, inputs) => {
    expect(walk(inputs).ends).toBe(0)
  })

  it('does nothing with an answer when no call is open', () => {
    const closed = { ...START, call: null }
    expect(walk([person('bye.', 0, 300), closes(0, 300), model('Bye.', 0, 600)], closed).ends).toBe(
      0,
    )
  })

  it('keeps the goodbye out of the words that go to the session, and puts it back before a later sentence', () => {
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
    const ended = walk([model('Bye.', 1000, 1300)], marked).vars
    expect([ended['ending'], ended['kept'], ended['fresh']]).toEqual([true, 'bye.', 'read it'])
    const voided = walk([errand('d1')], marked).vars
    expect([voided['bye'], voided['kept'], voided['fresh'], voided['repliedTo']]).toEqual([
      false,
      '',
      'read it\nbye.',
      null,
    ])
    expect(voided['vetoAt']).toBe(900)
    expect(walk([closes(900, 1200), model('Bye.', 1200, 1500)], voided).ends).toBe(0)
  })

  it('names the transcript in what wakes it only while the end waits on a sentence of the model', () => {
    const listened = (node: string) => NODES[node]?.['wait'] as readonly string[]
    expect(listened('listen_reply')).toEqual([...listened('listen'), 'session.live-trace'])
    expect(listened('listen')).not.toContain('session.live-trace')
    for (const node of ['handover', 'hand']) {
      const exits = Object.values(NODES[node]?.exits ?? {})
      const rows = (Array.isArray(exits[0]) ? exits[0] : [exits[0]]) as readonly Row[]
      const to = (data: Vars) =>
        rows.find(row => row.when === undefined || valueOf(row.when, data) === true)?.to
      const at = { deleg: null, back: 's-1', handed: false, fresh: '' }
      expect(to({ ...at, call: 'c-1', bye: true })).toBe('listen_reply')
      expect(to({ ...at, call: 'c-1', bye: false })).toBe('listen')
      expect(to({ ...at, call: null, bye: false })).toBe('again')
    }
  })

  it('keeps a sentence of the model only while it overlaps or follows the sentence of the person', () => {
    const said = walk([model('Bye.', 400, 800)]).vars
    expect(said['repliedTo']).toBe(800)
    expect(walk([person('bye', 600, 900)], said).vars['repliedTo']).toBe(800)
    expect(walk([person('bye', 800, 900)], said).vars['repliedTo']).toBe(800)
    expect(walk([person('bye', 801, 900)], said).vars['repliedTo']).toBe(null)
  })
})

type Replayed = Readonly<{
  events: readonly Readonly<{ t: number; event: Vars }>[]
  hangsUp: Readonly<{ t: number; startMs: number }> | null
}>
const TRACED = new Set(['started', 'transcript', 'command', 'asleep'])

describe('recorded calls through the route of the shipped graph (C503)', () => {
  it.each([
    'dev3-en-003',
    'dev3-zh-005',
    'dev3-zh-011',
    'dev3-zh-027',
    'dev3-zh-064',
    'dev3-zh-069',
    'dev3-zh-074',
    'dev3-zh-077',
    'fresh-zh-105',
  ])('ends %s where the offline simulation ends it, or not at all', name => {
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

describe('the official live loop: the person half closes and the model says goodbye over or after it (C503)', () => {
  it.each<readonly [string, readonly Vars[]]>([
    [
      'the goodbye of the model came after the answer of the person',
      [
        person("I'm hanging up, thanks.", 0, 300),
        closesAt(0.56, 0, 300),
        model('Bye!', 300, 600),
        goodbye(300, 600, 0.9),
      ],
    ],
    [
      'the goodbye of the model came first, over the end of the person',
      [
        model('好,再见。', 21600, 22800),
        goodbye(21600, 22800),
        person('好,不聊了', 20600, 23000),
        closesAt(0.5, 20600, 23000),
      ],
    ],
    [
      'closes is at the lower line',
      [
        person('先不说了', 0, 300),
        closesAt(0.3, 0, 300),
        model('拜拜。', 300, 600),
        goodbye(300, 600, 0.8),
      ],
    ],
  ])('asks the call to end once when %s', (_case, inputs) => {
    const walked = walk(inputs)
    expect(walked.went.at(-1)).toBe('hang')
    expect(walked.ends).toBe(1)
    expect(walk([...inputs, model('Bye!', 5000, 5300), goodbye(5000, 5300)]).ends).toBe(1)
  })

  it.each<readonly [string, readonly Vars[]]>([
    [
      'the model said a sentence that is no goodbye',
      [person('不聊了', 0, 300), closesAt(0.5, 0, 300), model('好的,还有别的吗?', 300, 600)],
    ],
    [
      'closes is under the lower line',
      [person('嗯', 0, 300), closesAt(0.29, 0, 300), model('拜拜。', 300, 600), goodbye(300, 600)],
    ],
    [
      'the goodbye of the model is under its line',
      [
        person('不聊了', 0, 300),
        closesAt(0.5, 0, 300),
        model('嗯。', 300, 600),
        goodbye(300, 600, 0.79),
      ],
    ],
    [
      'a guard passed for the same sentence',
      [
        person('待会儿挂', 0, 300),
        answer('later', 'caller', 0, 300),
        closesAt(0.5, 0, 300),
        model('Bye.', 300, 600),
        goodbye(300, 600),
      ],
    ],
    [
      'the model had finished its goodbye before the person began',
      [
        model('Bye.', 0, 300),
        goodbye(0, 300),
        person('不聊了', 1000, 1300),
        closesAt(0.5, 1000, 1300),
      ],
    ],
    [
      'the person said another sentence before the goodbye',
      [
        person('不聊了', 0, 300),
        closesAt(0.5, 0, 300),
        person('等等', 1000, 1300),
        model('Bye.', 1100, 1500),
        goodbye(1100, 1500),
      ],
    ],
    [
      'a delegation came before the goodbye',
      [
        person('不聊了', 0, 300),
        closesAt(0.5, 0, 300),
        errand('d1'),
        model('Bye.', 300, 600),
        goodbye(300, 600),
      ],
    ],
    [
      'the goodbye was asked of the person, not the model',
      [
        person('不聊了', 0, 300),
        closesAt(0.5, 0, 300),
        model('Bye.', 300, 600),
        answer('farewell', 'caller', 0, 300),
      ],
    ],
  ])('does not end the call when %s', (_case, inputs) => {
    expect(walk(inputs).ends).toBe(0)
  })

  it('keeps the half-closing sentence out of the words for the session, and puts it back before a later sentence', () => {
    const read = walk([person('read it', 0, 500)]).vars
    const marked = walk([person('不聊了', 900, 1200), closesAt(0.5, 900, 1200)], read).vars
    expect([marked['soft'], marked['bye'], marked['kept'], marked['fresh']]).toEqual([
      true,
      false,
      '不聊了',
      'read it',
    ])
    const again = walk([person('wait.', 2000, 2300)], marked).vars
    expect([again['soft'], again['fresh']]).toEqual([false, 'read it\n不聊了\nwait.'])
  })
})

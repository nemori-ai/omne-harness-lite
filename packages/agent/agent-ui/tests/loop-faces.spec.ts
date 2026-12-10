import { iconNames } from '@omne-harness/ui-kit'
import { describe, expect, it } from 'vitest'
import { chartOf } from '../src/model/loop-chart.ts'
import {
  agentsAwaited,
  endedAs,
  facesOf,
  sentOut,
  type ExitShown,
  type RegionShown,
  type Standing,
} from '../src/model/loop-faces.ts'
import { OFFICIAL, TRIAGE } from './fixtures/graphs.ts'

const official = chartOf(OFFICIAL)!
const triage = chartOf(TRIAGE)!
const way = (node: string, exit: string, to: string, times: number): ExitShown => ({
  node,
  exit,
  to,
  times,
})
const live = (regions: readonly RegionShown[], exits: readonly ExitShown[]): Standing => ({
  kind: 'live',
  detached: [],
  regions,
  exits,
})
const at = (node: string, more: Partial<RegionShown> = {}): RegionShown => ({
  path: [],
  node,
  walked: [],
  ...more,
})
const states = (standing: Standing) => {
  const faces = facesOf(official, standing, true)
  return official.stops.map(({ id }) => [id, faces.stop([id]).state])
}

describe('the faces of the official loop', () => {
  it('stands at nothing between runs but waits at taking the input: 等你说话, nothing else lit (scene 47)', () => {
    const faces = facesOf(official, { kind: 'resting' }, true)
    expect(states({ kind: 'resting' })).toEqual([
      ['take', 'waiting'],
      ['model', 'ahead'],
      ['wait_person', 'ahead'],
      ['compact', 'ahead'],
      ['act', 'ahead'],
      ['finish', 'ahead'],
    ])
    expect(faces.stop(['take']).title).toBe('等你说话')
    expect(faces.stop(['model']).title).toBe('模型调用')
    expect(faces.stop(['wait_person']).title).toBe('等人说话')
    expect(official.stops.map(({ id }) => faces.stop([id]).title)).toEqual([
      '等你说话',
      '模型调用',
      '等人说话',
      '压缩',
      '执行动作',
      '完成',
    ])
    expect(faces.link([], { from: 'take', to: 'model', back: false }).walked).toBe(false)
  })

  it('lights the stop the run stands on, darkens the ones it left, and the lines it walked', () => {
    const standing = live(
      [at('act')],
      [way('take', 'taken', 'model', 1), way('model', 'reply', 'act', 1)],
    )
    expect(states(standing)).toEqual([
      ['take', 'walked'],
      ['model', 'walked'],
      ['wait_person', 'ahead'],
      ['compact', 'ahead'],
      ['act', 'doing'],
      ['finish', 'ahead'],
    ])
    const faces = facesOf(official, standing, true)
    expect(faces.link([], { from: 'model', to: 'act', back: false }).walked).toBe(true)
    expect(faces.link([], { from: 'model', to: 'finish', back: false }).walked).toBe(false)
    expect(faces.stop(['act']).tail).toBeNull()
  })

  it('tells the two ways out of one exit apart: a reply with actions went to act, not round to take', () => {
    const faces = facesOf(
      official,
      live([at('act')], [way('model', 'reply', 'act', 1), way('model', 'reply', 'take', 0)]),
      true,
    )
    expect(faces.link([], { from: 'model', to: 'take', back: true }).walked).toBe(false)
  })

  it('marks the person waited for as 等你说话, in amber, not as work being done', () => {
    const faces = facesOf(
      official,
      live([at('wait_person')], [way('model', 'blocked', 'wait_person', 1)]),
      true,
    )
    expect(faces.stop(['wait_person'])).toMatchObject({
      state: 'waiting',
      title: '等你说话',
      icon: 'intake',
      hint: '等人说话',
    })
  })

  it('counts the rounds at the start and the times round a compaction (scene 48)', () => {
    const standing = live(
      [at('model')],
      [
        way('take', 'taken', 'model', 3),
        way('act', 'done', 'take', 1),
        way('batch_ready', 'passed', 'take', 1),
        way('model', 'needs_compaction', 'before_compaction', 1),
        way('before_compaction', 'passed', 'compact', 1),
        way('after_compaction', 'passed', 'model', 1),
      ],
    )
    const faces = facesOf(official, standing, true)
    expect(faces.stop(['take']).tail).toBe('第 3 圈')
    expect(faces.stop(['model']).tail).toBe('×2')
    expect(faces.link([], { from: 'model', to: 'compact', back: false })).toMatchObject({
      walked: true,
      beads: [{ key: 'before_compaction', state: 'walked', hint: '环的点：before_compaction' }],
    })
  })

  it('writes a fail it came to after the name, coloured and counted, and the veto in its hover', () => {
    const faces = facesOf(
      official,
      live(
        [at('take')],
        [
          way('model', 'needs_compaction', 'before_compaction', 2),
          way('before_compaction', 'vetoed', 'fail_cannot_fit', 2),
        ],
      ),
      true,
    )
    expect(faces.stop(['model']).ends).toEqual([
      { key: 'fail', label: '失败', tone: 'failed', walked: true, count: 2, hint: '被否决' },
    ])
    expect(faces.stop(['take']).ends).toEqual([])
  })

  it('names the veto in the hover of an end a veto is one of the ways into', () => {
    const gated = chartOf({
      start: 'take',
      nodes: {
        take: { kind: 'take', exits: { taken: [{ to: 'gate' }], vetoed: [{ to: 'out' }] } },
        gate: {
          kind: 'extend',
          point: 'p',
          exits: {
            passed: [{ to: 'take', back: 'budget' }],
            failed: [{ to: 'out' }],
            vetoed: [{ to: 'out' }],
          },
        },
        out: { kind: 'fail' },
      },
    })!
    expect(facesOf(gated, live([at('take')], []), true).stop(['take']).ends).toEqual([
      { key: 'fail', label: '失败', tone: 'failed', walked: false, count: null, hint: '被否决' },
    ])
  })

  it('names the stops of a graph somebody wrote by the names its author gave', () => {
    const faces = facesOf(official, { kind: 'resting' }, false)
    expect(faces.stop(['model']).title).toBe('model')
    expect(faces.stop(['model']).hint).toBe('模型调用')
  })
})

describe('the faces of a map and of a run that ended', () => {
  const shares = [
    'open',
    'open',
    'withdrawing',
    'returned',
    'returned',
    'returned',
    'returned',
    'raised',
  ]
  const running = live(
    [
      at('each', { shares }),
      at('answer', {
        path: [0],
        walked: [{ node: 'repro', exit: 'reported', route: 0, times: 1, max: 3 }],
      }),
      at('repro', { path: [1] }),
      at('answer', { path: [2] }),
    ],
    [
      way('take', 'taken', 'each', 1),
      way('each/kind', 'evaluated', 'repro', 3),
      way('each/kind', 'evaluated', 'answer', 5),
      way('each/repro', 'reported', 'repro', 1),
      way('each/answer', 'reply', 'done', 4),
      way('each/repro', 'failed', 'gave_up', 1),
    ],
  )

  it('draws eight shares as one body with counts, not eight copies (C406)', () => {
    const faces = facesOf(triage, running, false)
    expect(faces.stop(['each'])).toMatchObject({
      state: 'doing',
      tail: '8 份 · 在跑 3 · 做完 4 · 失败 1',
    })
    expect(faces.stop(['each', 'repro'])).toMatchObject({ state: 'doing', tail: '回 1/3' })
    expect(faces.stop(['each', 'answer'])).toMatchObject({ state: 'doing', tail: '2 份' })
    expect(faces.stop(['each', 'kind']).state).toBe('walked')
    expect(faces.stop(['each', 'answer']).ends).toEqual([
      { key: 'return', label: '交回', tone: 'plain', walked: true, count: 4, hint: null },
      { key: 'raise', label: '出错', tone: 'failed', walked: false, count: null, hint: null },
    ])
    expect(faces.link(['each'], { from: 'kind', to: 'repro', back: false }).walked).toBe(true)
    expect(faces.link(['each'], { from: 'repro', to: 'repro', back: true }).walked).toBe(true)
  })

  it('writes how many shares of a body stand on one stop', () => {
    const faces = facesOf(
      triage,
      live(
        [
          at('each', { shares: ['open', 'open'] }),
          at('answer', { path: [0] }),
          at('answer', { path: [1] }),
        ],
        [],
      ),
      false,
    )
    expect(faces.stop(['each', 'answer']).tail).toBe('2 份')
  })

  it('draws the stop a run ended on as walked, though no way left it, and nothing lit at an execution it cannot read', () => {
    const ended: Standing = {
      kind: 'ended',
      exits: [way('take', 'taken', 'model', 1), way('model', 'reply', 'finish', 1)],
      shares: [],
      stopped: [],
    }
    const faces = facesOf(official, ended, true)
    expect(official.stops.map(({ id }) => faces.stop([id]).state)).toEqual([
      'walked',
      'walked',
      'ahead',
      'ahead',
      'ahead',
      'walked',
    ])
    const unread = facesOf(official, { kind: 'unread' }, true)
    expect(
      official.stops.map(({ id }) => unread.stop([id]).state).every(state => state === 'ahead'),
    ).toBe(true)
    expect(unread.stop(['take']).title).toBe('取输入')
  })

  it('draws a run that ended with the way it walked, the shares as they ended and the stops it was stopped at', () => {
    const ended: Standing = {
      kind: 'ended',
      exits: [way('take', 'taken', 'each', 1), way('each/kind', 'evaluated', 'answer', 2)],
      shares: [{ node: 'each', returned: 1, raised: 0, withdrawn: 1 }],
      stopped: [{ node: 'each/answer', times: 1 }],
    }
    const faces = facesOf(triage, ended, false)
    expect(faces.stop(['take']).state).toBe('walked')
    expect(faces.stop(['each'])).toMatchObject({ state: 'stopped', tail: '被停下' })
    expect(faces.stop(['each', 'answer'])).toMatchObject({ state: 'stopped', tail: '被停下' })
    expect(faces.stop(['each', 'kind']).state).toBe('walked')
    expect(faces.stop(['finish']).state).toBe('ahead')
  })

  it('draws a map stopped while its shares still waited as stopped, though none of them came to an end (scene 50)', () => {
    const ended: Standing = {
      kind: 'ended',
      exits: [way('take', 'taken', 'each', 1), way('each/kind', 'evaluated', 'answer', 8)],
      shares: [{ node: 'each', returned: 0, raised: 0, withdrawn: 0 }],
      stopped: [{ node: 'each/answer', times: 8 }],
    }
    const faces = facesOf(triage, ended, false)
    expect(faces.stop(['each'])).toMatchObject({ state: 'stopped', tail: '被停下' })
    expect(triage.stops.map(({ id }) => faces.stop([id]).state)).toEqual([
      'walked',
      'stopped',
      'ahead',
    ])
  })
})

describe('what the faces keep exact', () => {
  const CATALOG = [
    'take',
    'model',
    'act',
    'compact',
    'tool',
    'code',
    'runtime_context',
    'media',
    'chat',
    'decide',
    'generate',
    'live_open',
    'live_say',
    'live_decide',
    'live_end',
    'agent',
    'workflow',
    'finish',
    'choice',
    'map',
  ]

  it('gives every stop kind of the catalog a glyph of the kit and words of its own, and a kind it does not know the unknown glyph', () => {
    const body = { start: 'x', nodes: { x: { kind: 'take', exits: {} } } }
    const nodes = Object.fromEntries(
      CATALOG.map(kind => [kind, kind === 'map' ? { kind, body, exits: {} } : { kind, exits: {} }]),
    )
    const chart = chartOf({
      start: 'take',
      nodes: { ...nodes, later: { kind: 'later', exits: {} } },
    })!
    const faces = facesOf(chart, { kind: 'resting' }, false)
    const shown = CATALOG.map(kind => faces.stop([kind]))
    const known = new Set(iconNames())
    expect(
      shown.filter(face => !known.has(face.icon) || face.icon === 'unknown').map(face => face.icon),
    ).toEqual([])
    expect(new Set(shown.map(face => face.icon)).size).toBe(CATALOG.length)
    expect(new Set(shown.map(face => face.hint).filter(words => words !== '')).size).toBe(
      CATALOG.length,
    )
    expect(faces.stop(['live_decide'])).toMatchObject({ icon: 'question', hint: '判定' })
    expect(faces.stop(['later'])).toMatchObject({ icon: 'unknown', hint: 'later' })
  })

  it('waits for nobody at rest when the start takes no input', () => {
    const chart = chartOf({
      start: 'model',
      nodes: {
        model: { kind: 'model', exits: { reply: [{ to: 'end' }] } },
        end: { kind: 'finish', exits: {} },
      },
    })!
    expect(facesOf(chart, { kind: 'resting' }, true).stop(['model'])).toMatchObject({
      state: 'ahead',
      title: '模型调用',
    })
  })

  it('tells the lines into one stop apart by where they come from and which way, and walks a line by any one of its ways', () => {
    const faces = facesOf(
      official,
      live([at('take')], [way('act', 'done', 'take', 1), way('model', 'reply', 'finish', 1)]),
      true,
    )
    expect(faces.link([], { from: 'act', to: 'take', back: true }).walked).toBe(true)
    expect(faces.link([], { from: 'model', to: 'take', back: true }).walked).toBe(false)
    expect(faces.link([], { from: 'model', to: 'finish', back: false }).walked).toBe(true)
    const pair = chartOf({
      start: 'a',
      nodes: {
        a: { kind: 'tool', exits: { x: [{ to: 'b' }], y: [{ to: 'b', back: 'budget' }] } },
        b: { kind: 'tool', exits: { done: [{ to: 'end' }] } },
        end: { kind: 'finish', exits: {} },
      },
    })!
    const ways = facesOf(pair, live([at('b')], [way('a', 'x', 'b', 1)]), false)
    expect(ways.link([], { from: 'a', to: 'b', back: false }).walked).toBe(true)
    expect(ways.link([], { from: 'a', to: 'b', back: true }).walked).toBe(false)
  })

  it('lights a bead the run stands at, and leaves one ahead at rest', () => {
    const standing = live(
      [at('before_compaction')],
      [way('model', 'needs_compaction', 'before_compaction', 1)],
    )
    const line = { from: 'model', to: 'compact', back: false }
    expect(facesOf(official, standing, true).link([], line).beads[0]!.state).toBe('doing')
    expect(facesOf(official, { kind: 'resting' }, true).link([], line).beads[0]!.state).toBe(
      'ahead',
    )
  })

  it('takes a way walked no times for not walked', () => {
    const faces = facesOf(official, live([at('take')], [way('model', 'reply', 'finish', 0)]), true)
    expect([faces.stop(['model']).state, faces.stop(['finish']).state]).toEqual(['ahead', 'ahead'])
  })

  it('writes the most times a bounded way was walked across the shares, and nothing for a way without a bound', () => {
    const faces = facesOf(
      triage,
      live(
        [
          at('each', { shares: ['open', 'open'] }),
          at('repro', {
            path: [0],
            walked: [{ node: 'repro', exit: 'reported', route: 0, times: 1, max: 3 }],
          }),
          at('answer', {
            path: [1],
            walked: [
              { node: 'repro', exit: 'reported', route: 0, times: 2, max: 3 },
              { node: 'kind', exit: 'evaluated', route: 0, times: 1 },
            ],
          }),
        ],
        [],
      ),
      false,
    )
    expect(faces.stop(['each', 'repro']).tail).toBe('回 2/3')
    expect(faces.stop(['each', 'kind']).tail).toBeNull()
  })

  it('counts the shares stopped and failed, of a live run and of one that ended', () => {
    const running = facesOf(
      triage,
      live([at('each', { shares: ['open', 'withdrawn', 'raised', 'returned'] })], []),
      false,
    )
    expect(running.stop(['each']).tail).toBe('4 份 · 在跑 1 · 做完 1 · 失败 1 · 被停下 1')
    const ended = facesOf(
      triage,
      {
        kind: 'ended',
        exits: [],
        shares: [{ node: 'each', returned: 1, raised: 2, withdrawn: 1 }],
        stopped: [],
      },
      false,
    )
    expect(ended.stop(['each']).tail).toBe('4 份 · 做完 1 · 失败 2 · 被停下 1')
  })

  it('writes the count of an end in a body once it is walked, and of a top end only past once', () => {
    const nested = facesOf(
      triage,
      live([at('each', { shares: ['open'] })], [way('each/repro', 'failed', 'gave_up', 1)]),
      false,
    )
    expect(nested.stop(['each', 'repro']).ends).toMatchObject([
      { key: 'raise', walked: true, count: 1 },
    ])
    const top = facesOf(
      official,
      live([at('take')], [way('before_compaction', 'vetoed', 'fail_cannot_fit', 1)]),
      true,
    )
    expect(top.stop(['model']).ends).toMatchObject([{ key: 'fail', walked: true, count: null }])
  })

  it('places a region of a body listed before the share it runs in', () => {
    const faces = facesOf(
      triage,
      live([at('answer', { path: [0] }), at('each', { shares: ['open'] })], []),
      false,
    )
    expect(faces.stop(['each', 'answer']).state).toBe('doing')
  })
})

describe('the agents a run sent out (C407)', () => {
  const sending: Standing = {
    kind: 'live',
    regions: [
      at('each', { shares: ['open', 'open', 'open'] }),
      at('answer', { path: [0] }),
      at('answer', { path: [1] }),
      at('answer', { path: [2] }),
    ],
    exits: [],
    detached: [
      { node: 'each/answer', session: 's1' },
      { node: 'each/answer', session: 's2' },
      { node: 'each/answer' },
    ],
  }

  it('writes how many sessions a stop sent out, counting only calls dispatched to a session', () => {
    expect(facesOf(triage, sending, false).stop(['each', 'answer']).tail).toBe('派出 2')
  })

  it('tells which stop sent each session, by its path', () => {
    expect([...sentOut(sending)]).toEqual([
      ['s1', ['each', 'answer']],
      ['s2', ['each', 'answer']],
    ])
    expect([...sentOut({ kind: 'resting' })]).toEqual([])
  })

  it('counts the places a live run waits at for a call that may have sent an agent, of which the standing names no session (scene 49)', () => {
    const waiting = live(
      [
        at('each', { shares: ['open', 'open', 'returned'] }),
        at('repro', { path: [0] }),
        at('repro', { path: [1] }),
      ],
      [],
    )
    expect(agentsAwaited(triage, waiting)).toBe(2)
    expect(agentsAwaited(triage, sending)).toBe(0)
    expect(agentsAwaited(official, live([at('before_compaction')], []))).toBe(0)
    expect(agentsAwaited(official, live([at('act')], []))).toBe(1)
    expect(agentsAwaited(official, live([at('model')], []))).toBe(0)
    const kinds = chartOf({
      start: 'run',
      nodes: {
        run: { kind: 'workflow', exits: {} },
        call: { kind: 'tool', exits: {} },
        ask: { kind: 'chat', exits: {} },
      },
    })!
    expect(agentsAwaited(kinds, live([at('run')], []))).toBe(1)
    expect(agentsAwaited(kinds, live([at('call')], []))).toBe(1)
    expect(agentsAwaited(kinds, live([at('ask')], []))).toBe(0)
    expect(agentsAwaited(triage, { kind: 'resting' })).toBe(0)
  })

  it('tells how a run ended from its top ends: stopped, failed, or done', () => {
    const ended = (
      exits: readonly ExitShown[],
      stopped: readonly { node: string; times: number }[] = [],
    ) => endedAs(official, { kind: 'ended', exits, shares: [], stopped })
    expect(ended([way('take', 'taken', 'model', 1), way('model', 'reply', 'finish', 1)])).toBe(
      'done',
    )
    expect(ended([way('before_compaction', 'vetoed', 'fail_cannot_fit', 1)])).toBe('failed')
    expect(ended([way('take', 'taken', 'model', 1)], [{ node: 'model', times: 1 }])).toBe('stopped')
    expect(
      endedAs(triage, {
        kind: 'ended',
        exits: [way('each/repro', 'failed', 'gave_up', 1)],
        shares: [{ node: 'each', returned: 0, raised: 1, withdrawn: 0 }],
        stopped: [],
      }),
    ).toBe('done')
  })
})

describe('the official loop where nobody can be waited for (C407)', () => {
  it('names its stops as the attended loop does, the stop for a person too, though it no longer waits', () => {
    const nodes = OFFICIAL.nodes as Record<string, unknown>
    const unattended = chartOf({
      ...OFFICIAL,
      nodes: {
        ...nodes,
        wait_person: {
          kind: 'choice',
          exits: { evaluated: [{ to: 'fail_blocked', set: {} }] },
        },
      },
    })!
    const faces = facesOf(unattended, { kind: 'resting' }, true)
    expect(unattended.stops.map(({ id }) => faces.stop([id]).title)).toEqual([
      '等你说话',
      '模型调用',
      '等人说话',
      '压缩',
      '执行动作',
      '完成',
    ])
  })
})

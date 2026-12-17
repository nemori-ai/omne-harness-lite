import { describe, expect, it } from 'vitest'
import { chartOf, regionOf } from '../src/model/loop-chart.ts'
import { OFFICIAL, TRIAGE } from './fixtures/graphs.ts'

const lines = (chart: NonNullable<ReturnType<typeof chartOf>>) =>
  chart.lines.map(({ from, to, back }) => `${from}${back ? '~' : '>'}${to}`).sort()

describe('a loop graph read for drawing', () => {
  it('draws the official loop as six stops; points are beads, a fail is an end, a way back is back', () => {
    const chart = chartOf(OFFICIAL)!
    expect(chart.stops.map(({ id }) => id)).toEqual([
      'take',
      'model',
      'wait_person',
      'compact',
      'act',
      'finish',
    ])
    expect(lines(chart)).toEqual(
      [
        'take>model',
        'model>act',
        'model~take',
        'model>finish',
        'model>compact',
        'model>wait_person',
        'wait_person~model',
        'compact~model',
        'act~take',
        'finish~take',
      ].sort(),
    )
    const through = chart.lines.find(({ from, to }) => from === 'model' && to === 'compact')!
    expect(through.beads).toEqual([{ point: 'before_compaction', name: 'before_compaction' }])
    expect(through.arrivals).toEqual([{ node: 'before_compaction', exit: 'passed', to: 'compact' }])
    const model = chart.stops.find(({ id }) => id === 'model')!
    expect(model.ends).toEqual([
      {
        kind: 'fail',
        arrival: { node: 'before_compaction', exit: 'vetoed', to: 'fail_cannot_fit' },
        vetoed: true,
      },
    ])
    expect(chart.stops.find(({ id }) => id === 'wait_person')).toMatchObject({
      person: true,
      ends: [
        {
          kind: 'fail',
          arrival: { node: 'wait_person', exit: 'nobody', to: 'fail_blocked' },
          vetoed: false,
        },
      ],
    })
    expect(chart.lines.find(({ from, to }) => from === 'act' && to === 'take')!.arrivals).toEqual([
      { node: 'batch_ready', exit: 'passed', to: 'take' },
      { node: 'act', exit: 'done', to: 'take' },
    ])
  })

  it('merges the ways of one pair of stops and keeps each arrival, so a walked way is told whichever it was', () => {
    const chart = chartOf(OFFICIAL)!
    const back = chart.lines.find(
      ({ from, to, back }) => from === 'model' && to === 'take' && back,
    )!
    expect(back.arrivals).toEqual([
      { node: 'model', exit: 'reply', to: 'take' },
      { node: 'model', exit: 'truncated', to: 'take' },
      { node: 'model', exit: 'interrupted', to: 'take' },
      { node: 'model', exit: 'no_reply', to: 'take' },
      { node: 'model', exit: 'not_taken', to: 'take' },
      { node: 'model', exit: 'rejected', to: 'take' },
      { node: 'model', exit: 'lost', to: 'take' },
    ])
  })

  it('reads a body under its map, a bounded way and the stop it falls to, and the ends of a body', () => {
    const chart = chartOf(TRIAGE)!
    const body = chart.stops.find(({ id }) => id === 'each')!.body!
    expect(body.stops.map(({ id }) => id)).toEqual(['kind', 'repro', 'answer'])
    expect(lines(body)).toEqual(['kind>answer', 'kind>repro', 'repro~repro'])
    const repro = body.stops.find(({ id }) => id === 'repro')!
    expect(repro.ends.map(({ kind, arrival }) => [kind, arrival.exit])).toEqual([
      ['raise', 'reported'],
      ['raise', 'failed'],
    ])
    expect(body.stops.find(({ id }) => id === 'answer')!.ends.map(({ kind }) => kind)).toEqual([
      'return',
      'raise',
    ])
  })

  it('hands the line map the stops, the body under its stop, and the lines forward and back', () => {
    const region = regionOf(chartOf(TRIAGE)!)
    expect(region.start).toBe('take')
    expect(
      region.stops.map(({ id, body }) => [id, body?.stops.map(stop => stop.id) ?? null]),
    ).toEqual([
      ['take', null],
      ['each', ['kind', 'repro', 'answer']],
      ['finish', null],
    ])
    expect(region.links).toEqual([
      { from: 'take', to: 'each', back: false },
      { from: 'each', to: 'finish', back: false },
      { from: 'finish', to: 'finish', back: true },
    ])
  })

  it('reads nothing that is not a graph the check would pass', () => {
    for (const bad of [
      null,
      'graph',
      { nodes: {} },
      { start: 'missing', nodes: { take: { kind: 'take', exits: {} } } },
      { start: 'take', nodes: { take: { kind: 'take', exits: { taken: [{ set: {} }] } } } },
      { start: 'take', nodes: { take: { kind: 'take', exits: { taken: [{ to: 'nowhere' }] } } } },
      { start: 'take', nodes: { take: { exits: {} } } },
      { start: 'fan', nodes: { fan: { kind: 'map', body: null, exits: {} } } },
      { start: 'take', nodes: { take: { kind: 'take', exits: [] } } },
      { start: 'take', nodes: { take: { kind: 'take', exits: { taken: [3] } } } },
      { start: 'take', nodes: { take: { kind: 'take', exits: { taken: [null] } } } },
      { start: 3, nodes: { take: { kind: 'take', exits: {} } } },
    ])
      expect([bad, chartOf(bad)]).toEqual([bad, null])
  })
})

describe('what the reading keeps exact', () => {
  const WAYS = {
    start: 'take',
    nodes: {
      take: { kind: 'take', wait: true, exits: { taken: { to: 'gate' }, again: [{ to: 'gate' }] } },
      gate: {
        kind: 'extend',
        point: 'before_compaction',
        exits: { passed: [{ to: 'gate2' }], vetoed: [{ to: 'fix' }] },
      },
      gate2: { kind: 'extend', point: 'after_compaction', exits: { passed: [{ to: 'work' }] } },
      work: {
        kind: 'tool',
        exits: {
          done: [{ to: 'take', back: 'budget' }],
          failed: [{ to: 'work', back: { max: 2, exhausted: 'fix' } }],
          vetoed: [{ to: 'stop' }],
        },
      },
      fix: { kind: 'tool', exits: { done: [{ to: 'end' }] } },
      end: { kind: 'finish', exits: {} },
      stop: { kind: 'fail' },
    },
  }
  const chart = chartOf(WAYS)!
  const line = (from: string, to: string) =>
    chart.lines.find(held => held.from === from && held.to === to)!

  it('names a bead by the point it stands for, once however many ways pass it, and only on the way the point let pass', () => {
    expect(lines(chart)).toEqual([
      'fix>end',
      'take>fix',
      'take>work',
      'work>fix',
      'work~take',
      'work~work',
    ])
    expect(line('take', 'work').beads).toEqual([
      { point: 'gate', name: 'before_compaction' },
      { point: 'gate2', name: 'after_compaction' },
    ])
    expect(line('take', 'work').arrivals).toHaveLength(2)
    expect(line('take', 'fix').beads).toEqual([])
  })

  it('takes a single way written without a list, keeps the stop a bounded way falls to forward, and tells a person apart', () => {
    expect(line('work', 'fix')).toMatchObject({
      back: false,
      arrivals: [{ node: 'work', exit: 'failed', to: 'fix' }],
    })
    expect(chart.stops.map(({ id, person }) => [id, person])).toEqual([
      ['take', true],
      ['work', false],
      ['fix', false],
      ['end', false],
    ])
  })

  it('marks an end reached past a point that vetoed it, and no other', () => {
    const vetoes = chartOf({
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
    expect(
      vetoes.stops[0]!.ends.map(({ arrival, vetoed }) => [arrival.node, arrival.exit, vetoed]),
    ).toEqual([
      ['gate', 'failed', false],
      ['gate', 'vetoed', true],
      ['take', 'vetoed', false],
    ])
  })
})

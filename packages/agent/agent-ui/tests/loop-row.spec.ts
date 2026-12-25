import { describe, expect, it } from 'vitest'
import type { LoopView } from '../src/model/loop-machine.ts'
import { chartOf } from '../src/model/loop-chart.ts'
import { facesOf, type Standing } from '../src/model/loop-faces.ts'
import { endedWords, rowOf, type LoopRow } from '../src/model/loop-row.ts'
import { OFFICIAL, TRIAGE } from './fixtures/graphs.ts'
import { treeOf } from './fixtures/tree.ts'

const pin = { kind: 'named', name: 'default', version: '3' }
const loop = { pin, attendance: 'unattended', graph: treeOf(OFFICIAL) }
const said = (row: LoopRow) => (row.kind === 'said' ? row.now : null)
const view = (shown: unknown, more: Partial<LoopView> = {}): LoopView =>
  ({ shown, link: 'open', problem: null, ...more }) as LoopView
const driven = (node: string) => ({
  kind: 'driven',
  execution: 'e1',
  loop,
  revision: '4',
  standing: { regions: [{ path: [], node, walked: [] }], detached: [], exits: [] },
})
const idle = (last?: unknown) => ({
  kind: 'idle',
  next: { pin, graph: treeOf(OFFICIAL) },
  ...(last === undefined ? {} : { last: { standing: last } }),
})

describe('one row of a session sent out (C407)', () => {
  it('says where a live run stands, and that it runs', () => {
    expect(rowOf(view(driven('model')))).toEqual({
      kind: 'said',
      name: '官方环',
      now: '模型调用',
      running: true,
    })
    expect(rowOf(view(driven('wait_person')))).toEqual({
      kind: 'said',
      name: '官方环',
      now: '等你说话',
      running: true,
    })
  })

  it('says it cannot read where an open run stands, still running', () => {
    expect(rowOf(view({ kind: 'undriven', execution: 'e1', loop }))).toEqual({
      kind: 'said',
      name: '官方环',
      now: '读不出它站在哪',
      running: true,
    })
  })

  it('says how the last run ended, or that none ran yet, not running', () => {
    const ways = [{ node: 'take', exit: 'taken', to: 'model', times: 1 }]
    expect(said(rowOf(view(idle({ exits: ways, shares: [], stopped: [] }))))).toBe('做完了')
    expect(
      said(
        rowOf(
          view(
            idle({
              exits: [
                { node: 'before_compaction', exit: 'vetoed', to: 'fail_cannot_fit', times: 1 },
              ],
              shares: [],
              stopped: [],
            }),
          ),
        ),
      ),
    ).toBe('失败了')
    expect(
      said(rowOf(view(idle({ exits: ways, shares: [], stopped: [{ node: 'model', times: 1 }] })))),
    ).toBe('被停下')
    expect(rowOf(view(idle()))).toEqual({
      kind: 'said',
      name: '官方环',
      now: '还没开始',
      running: false,
    })
  })

  it('marks what it says as from before the link went, and not running', () => {
    expect(rowOf(view(driven('model'), { link: 'lost' }))).toEqual({
      kind: 'said',
      name: '官方环',
      now: '模型调用（断开之前）',
      running: false,
    })
  })

  it('says why it shows nothing, that it is still reading, or that the graph is unreadable', () => {
    expect(rowOf(view(null, { problem: 'denied' }))).toEqual({
      kind: 'said',
      name: '',
      now: '这个会话不在了，或没有权限看它的环。',
      running: false,
    })
    expect(rowOf(view(null))).toEqual({ kind: 'reading' })
    expect(
      rowOf(view({ ...idle(), next: { pin, graph: treeOf({ start: 'x', nodes: {} }) } })),
    ).toEqual({ kind: 'said', name: '官方环', now: '这张环图读不出', running: false })
  })

  it('names a graph handed in and a loop of the tenant as such, and draws the stops of the latter by their own names', () => {
    const at = (given: unknown) => ({ ...driven('model'), loop: { ...loop, pin: given } })
    expect(rowOf(view(at({ kind: 'graph', digest: 'sha256:1' })))).toMatchObject({
      name: '交来的图',
      now: 'model',
    })
    expect(rowOf(view(at({ kind: 'named', name: 'triage', version: '1' })))).toMatchObject({
      name: 'triage',
      now: 'model',
    })
  })

  it('names a map whose shares were stopped among the stopped stops, not among the finished ones (scene 50)', () => {
    const triage = chartOf(TRIAGE)!
    const ended = {
      kind: 'ended',
      exits: [{ node: 'take', exit: 'taken', to: 'each', times: 1 }],
      shares: [{ node: 'each', returned: 0, raised: 0, withdrawn: 0 }],
      stopped: [{ node: 'each/answer', times: 8 }],
    } satisfies Standing
    expect(endedWords(triage, facesOf(triage, ended, false), ended)).toBe(
      '这一次被中断了。做完的：take；被停下的：each。',
    )
  })

  it('says it moves on while the run stands at a point that is no stop', () => {
    expect(rowOf(view(driven('before_compaction')))).toEqual({
      kind: 'said',
      name: '官方环',
      now: '正在推进',
      running: true,
    })
  })
})

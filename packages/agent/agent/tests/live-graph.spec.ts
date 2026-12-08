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
import { BACK_INSTRUCTIONS, FRONT_INSTRUCTIONS } from '../src/official-loop/prompts.ts'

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

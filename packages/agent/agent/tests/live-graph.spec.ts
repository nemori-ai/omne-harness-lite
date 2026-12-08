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
    expect(routesInto('hang')).toEqual(['route.evaluated'])
    const exits = NODES['hang']?.exits ?? {}
    expect(Object.keys(exits).toSorted()).toEqual(['requested', 'settled', 'unavailable'])
    for (const exit of Object.values(exits)) expect(exit).toEqual({ to: 'next' })
  })

  it('opens each call with no mark and no end asked', () => {
    for (const node of ['open', 'open_media']) {
      const opened = (NODES[node]?.exits?.['opened'] ?? []) as readonly Exit[]
      for (const exit of opened) expect(exit.set).toMatchObject({ bye: 'false', ending: 'false' })
    }
  })
})

const routeTo = (when: (exit: Exit) => boolean) => {
  const routes = (NODES['route']?.exits?.['evaluated'] ?? []) as readonly Exit[]
  const found = routes.find(when)
  if (found === undefined) throw new Error('no such route')
  return found
}
const setOf = (exit: Exit, data: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(
    Object.entries(exit.set ?? {}).map(([name, source]) => {
      const value = evaluateLoopExpression(source, data as never)
      if (!('ok' in value)) throw new Error(`${name}: ${JSON.stringify(value)}`)
      return [name, value.ok]
    }),
  )

describe('the official live loop: what goes to the session around a goodbye (C503)', () => {
  const said = (text: string, startMs: number) => ({
    source: 'session.live-trace',
    live: { call: 'c-1', event: { t: 'transcript', who: 'caller', text, startMs } },
  })
  const answered = (name: string, who: string, startMs: number) => ({
    source: 'session.live-call',
    live: { call: 'c-1', event: { t: 'answer', name, who, probability: 1, startMs } },
  })
  const bye = routeTo(exit => String(exit.when).includes("'end_call'"))
  const heard = routeTo(exit => String(exit.when).includes("== 'transcript'"))
  const base = { call: 'c-1', i: 0, ending: false, bye: false, kept: '', lastAt: null }

  it('keeps the goodbye out of the words that go to the session, and only that sentence', () => {
    const one = setOf(heard, { ...base, fresh: 'read it', batch: [said('bye.', 900)] })
    expect(one).toEqual({
      before: 'read it',
      fresh: 'read it\nbye.',
      kept: '',
      bye: false,
      lastAt: 900,
    })
    const marked = setOf(bye, { ...base, ...one, batch: [answered('end_call', 'caller', 900)] })
    expect(marked).toEqual({ bye: true, kept: 'bye.', fresh: 'read it' })
    const alone = setOf(bye, {
      ...base,
      fresh: 'bye.',
      before: '',
      batch: [answered('end_call', 'caller', 0)],
    })
    expect(alone).toEqual({ bye: true, kept: 'bye.', fresh: '' })
    const handed = setOf(bye, {
      ...base,
      fresh: '',
      before: '',
      batch: [answered('end_call', 'caller', 0)],
    })
    expect(handed).toEqual({ bye: true, kept: '', fresh: '' })
  })

  it('puts the goodbye back before the next sentence of the person', () => {
    const data = {
      ...base,
      bye: true,
      kept: 'bye.',
      fresh: 'read it',
      batch: [said('wait.', 2000)],
    }
    expect(setOf(heard, data)).toEqual({
      before: 'read it\nbye.',
      fresh: 'read it\nbye.\nwait.',
      kept: '',
      bye: false,
      lastAt: 2000,
    })
  })

  it('counts a goodbye only for the last sentence of the person, before an end is asked', () => {
    const holds = (data: Readonly<Record<string, unknown>>) =>
      evaluateLoopExpression(String(bye.when), { ...base, fresh: '', before: '', ...data } as never)
    const at = (startMs: number) => [answered('end_call', 'caller', startMs)]
    expect(holds({ lastAt: 900, batch: at(900) })).toEqual({ ok: true })
    expect(holds({ lastAt: 2000, batch: at(900) })).toEqual({ ok: false })
    expect(holds({ lastAt: null, batch: at(900) })).toEqual({ ok: false })
    expect(holds({ lastAt: 900, ending: true, batch: at(900) })).toEqual({ ok: false })
    expect(holds({ lastAt: 900, call: null, batch: at(900) })).toEqual({ ok: false })
    expect(holds({ lastAt: 900, batch: [answered('end_call', 'model', 900)] })).toEqual({
      ok: false,
    })
  })
})

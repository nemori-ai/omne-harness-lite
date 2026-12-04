// @module-tag slow
// The fifth official example: the front of a call, with a perception agent and a worker for each errand in the
// background. Arrivals are scripted in several orders; in each, every errand settled before the call ends gets
// exactly one answer or one «Cancelled.», no outcome of the background is left untaken, and at the end every
// background dispatch is withdrawn and the front finishes.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopData } from '@omne-harness/agent-contract'
import type { LiveFrame } from '@omne-harness/model-contract'
import { succeed } from '@omne-harness/operation-result'
import { testAdoption, testEvidence, testModelRequest } from '@omne-harness/agent/testing'
import type { LoopNamedCalls } from '@omne-harness/agent-contract'
import { LIVE_NAMED, liveDouble } from './live-double.ts'
import { openLoop } from './loop-world.ts'
import { replyText, type ToolStep, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const RENAMED: Readonly<Record<string, string>> = {
  'session.live-call': 'test.live-call',
  'session.background-outcome': 'test.background-outcome',
  'dispatch.message': 'test.person',
}
function example(name: string): LoopData {
  const url = new URL(`../../../agent-contract/examples/loops/${name}/loop.json`, import.meta.url)
  let text = readFileSync(url, 'utf8')
  for (const [from, to] of Object.entries(RENAMED)) text = text.replaceAll(from, to)
  return JSON.parse(text) as LoopData
}

type Errand = {
  call: string
  agent: string
  instruction: string
  content: unknown[]
  done: () => void
}

/** The background of the front: what it dispatched, withdrew and messaged; each errand ends when the test says. */
function backstage() {
  const errands: Errand[] = []
  const withdrawn: string[] = []
  const messages: string[] = []
  const find = (dispatch: unknown) => errands.find(each => `dsp-${each.call}` === dispatch)
  const tool = (index: number, request: { arguments: { effective: string } }): ToolStep => {
    const { command, params } = JSON.parse(request.arguments.effective) as {
      command: string
      params: Record<string, unknown>
    }
    if (command === 'dispatch') {
      const content: ReturnType<typeof replyText>[] = []
      const ended = Promise.withResolvers<void>()
      errands.push({
        call: `tcall_w2_${index}`,
        agent: String(params['agent']),
        instruction: String(params['instruction']),
        content,
        done: () => ended.resolve(),
      })
      return { content, background: true, hold: ended.promise }
    }
    if (command === 'withdraw') {
      withdrawn.push(String(params['dispatch']))
      const errand = find(params['dispatch'])
      errand?.content.push(replyText(`w-${errand.call}`, 'withdrawn before its report'))
      errand?.done()
      return { content: [replyText(`wd-${withdrawn.length}`, 'withdrawn')] }
    }
    messages.push(String(params['text']))
    return { content: [replyText(`m-${messages.length}`, 'sent')] }
  }
  return {
    errands,
    withdrawn,
    messages,
    tool,
    destinations: {
      of: async ({ call }: { call: string }) =>
        succeed({ dispatch: `dsp-${call}`, session: `s-${call}` }),
    },
    report(at: number, text: string) {
      const errand = errands[at]
      if (errand === undefined) throw new Error(`no errand ${at}`)
      errand.content.push(replyText(`r-${errand.call}`, text))
      errand.done()
    },
  }
}

const AT = '2026-12-04T00:00:00.000Z'
const said = (seq: number, who: 'caller' | 'model', text: string): LiveFrame => ({
  seq,
  at: AT,
  event: { t: 'transcript', who, startMs: 0, endMs: 300, text },
})
const delegated = (seq: number, id: string): LiveFrame => ({
  seq,
  at: AT,
  event: { t: 'delegation', id, offsetMs: 0 },
})

async function front(name: string) {
  const double = liveDouble()
  const back = backstage()
  const w = await openLoop(worlds, example('live-front'), {
    model: admission => ({ parts: [], reason: 'stop' as const, hold: double.hold(admission.call) }),
    namedCalls: LIVE_NAMED,
    wrapModels: double.wrapModels,
    wrapModelReceiver: double.wrapModelReceiver,
    liveCalls: double.liveCalls,
    tool: back.tool as never,
    destinations: back.destinations as never,
  })
  await w.createSession(`live-front-${name}`)
  await w.accept('in-1', 'pick up')
  await w.until(() => double.calls().length === 1 && back.errands.length === 1, 30_000)
  return { w, double, back }
}

/** Each errand id and the words said about it, in order. */
const aboutOf = (double: ReturnType<typeof liveDouble>) =>
  (double.calls()[0]?.said ?? []).flatMap(each =>
    each.about === null ? [] : [[each.about, each.text]],
  )

describe('the front of a call with two kinds of background work (C216)', () => {
  it('passes what the caller says to the perception agent, hands an errand to a worker and says its report back', async () => {
    const { w, double, back } = await front('answer')
    await double.frames(0, [said(1, 'caller', 'book a table for two')])
    await w.until(() => back.messages.length === 1, 30_000)
    expect(back.messages).toEqual(['caller: book a table for two'])
    await double.frames(0, [delegated(2, 'd1')])
    await w.until(() => back.errands.length === 2, 30_000)
    expect(back.errands[1]).toMatchObject({ agent: 'worker' })
    expect(back.errands[1]?.instruction).toContain('book a table for two')
    back.report(1, 'the table is booked for eight')
    await w.until(() => aboutOf(double).length === 1, 30_000)
    expect(aboutOf(double)).toEqual([
      ['d1', expect.stringContaining('the table is booked for eight')],
    ])
    expect(double.calls()[0]?.said.map(each => each.use)).toEqual(['directive'])
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(back.withdrawn).toEqual([`dsp-${back.errands[0]?.call}`])
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  })

  it('withdraws every errand at «never mind» and says each was cancelled once; their late ends are taken and change nothing', async () => {
    const { w, double, back } = await front('cancel')
    await double.frames(0, [delegated(1, 'd1')])
    await w.until(() => back.errands.length === 2, 30_000)
    await double.frames(0, [delegated(2, 'd2')])
    await w.until(() => back.errands.length === 3, 30_000)
    await double.frames(0, [said(3, 'caller', 'never mind')])
    await w.until(() => aboutOf(double).length === 2, 30_000)
    expect(aboutOf(double).sort()).toEqual([
      ['d1', 'Cancelled.'],
      ['d2', 'Cancelled.'],
    ])
    expect(back.withdrawn.sort()).toEqual(
      [`dsp-${back.errands[1]?.call}`, `dsp-${back.errands[2]?.call}`].sort(),
    )
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(aboutOf(double)).toHaveLength(2)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  })

  it('withdraws the errand still running and the perception agent when the call ends first, and finishes', async () => {
    const { w, double, back } = await front('ended')
    await double.frames(0, [delegated(1, 'd1')])
    await w.until(() => back.errands.length === 2, 30_000)
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(back.withdrawn.sort()).toEqual(back.errands.map(each => `dsp-${each.call}`).sort())
    expect(aboutOf(double)).toEqual([])
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  })
})

describe('the two loops of the background of the front (C216)', () => {
  const asking = (answers: Readonly<Record<string, LoopData>>): LoopNamedCalls<unknown> => ({
    ...LIVE_NAMED,
    form: async () => ({
      ok: { kind: 'formed', request: testModelRequest(), fixed: testEvidence('background') },
    }),
    read: ({ call }) => ({ ok: true, ...(answers[call.command] as object) }) as never,
  })

  it('the worker takes its errand, asks a chat model and ends with what it said: that is the report', async () => {
    const w = await openLoop(worlds, example('live-front/worker'), {
      model: () => ({ parts: [replyText('done', 'done')], reason: 'stop' as const }),
      namedCalls: asking({ chat: { text: 'the table is booked for eight', limit: false } }),
    })
    await w.createSession('live-worker')
    await w.accept('in-1', 'book a table for two')
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(JSON.stringify(await w.modelView())).toContain('the table is booked for eight')
  })

  it('the perception agent finds the front, hears a line, and passes on what the decision model says is worth it', async () => {
    const back = backstage()
    const front = {
      kind: 'object',
      entries: [{ key: 'session', value: { kind: 'string', value: 's-front' } }],
    }
    const sessions = { key: 'sessions', value: { kind: 'array', items: [front] } }
    const schema = { id: 'agents.list', revision: '1', digest: 'sha256:list' }
    const listed = {
      kind: 'json',
      contract: testAdoption('agents-list'),
      schema,
      value: { kind: 'object', entries: [sessions] },
    }
    const w = await openLoop(worlds, example('live-front/perception'), {
      model: () => ({ parts: [replyText('done', 'done')], reason: 'stop' as const }),
      namedCalls: asking({ decide: { choice: 'tell' } }),
      tool: ((index: number, request: { arguments: { effective: string } }) =>
        JSON.parse(request.arguments.effective).command === 'list'
          ? { content: [replyText(`l-${index}`, 'listed')], data: listed as never }
          : back.tool(index, request)) as never,
    })
    await w.createSession('live-perception')
    await w.accept('in-1', 'caller: the order is wrong')
    await w.until(() => back.messages.length === 1, 30_000)
    expect(back.messages).toEqual(['Worth knowing: caller: the order is wrong'])
  })
})

// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopData } from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { replyText, type ToolScript, type W2World } from './w2-world.ts'
import { appendedTo, openLoop } from './loop-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

// The name of the first tool node is read from the reply; the second is written in the graph, so
// the Agent definition of the fixture references read_file and nothing else.
const walked = straightLoop(
  [
    'take',
    'model',
    ['tool', 'named-by-the-reply', { path: 'A.md' }],
    ['tool', 'read_file', { path: 'README.md' }],
  ],
  { finish: 'walked' },
) as { nodes: Record<string, Record<string, LoopData>> }
const byData = {
  ...walked,
  nodes: { ...walked.nodes, step_3: { ...walked.nodes['step_3'], name: 'reply.text' } },
} as LoopData

const saying = (name: string) => () =>
  ({ parts: [replyText('named', name)], reason: 'stop' }) as const

async function ran(name: string) {
  const w = await openLoop(worlds, byData, {
    model: saying(name),
    tool: index => ({ content: [replyText(`read-${index}`, 'read')] }),
  })
  const landed = appendedTo(w)
  await w.createSession(`loop-scope-${name}`)
  await w.accept('in-1', 'read what the reply names')
  await w.until(() => w.endedRuns().length === 1, 15_000)
  return { w, landed }
}

describe('a tool a loop names by its data (AG-57)', () => {
  it('is blocked when the Agent definition references no tool of that name: nothing is issued, and the node hears why', async () => {
    const { w, landed } = await ran('write_file')
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    const reason = 'the definition references no tool named write_file'
    expect(landed.filter(entry => entry.kind === 'blocked')).toMatchObject([
      { kind: 'blocked', target: { kind: 'tool', tool: 'write_file' }, by: 'definition', reason },
    ])
    const asked = landed.flatMap(entry => (entry.kind === 'blocked' ? [entry.call] : []))
    expect(landed.filter(entry => entry.kind === 'fed' && asked.includes(entry.call))).toEqual([
      {
        kind: 'fed',
        call: asked[0],
        answer: { kind: 'inline', value: { ok: false, blocked: 'definition', text: reason } },
      },
    ])
    // Certainly not issued: no intent, no effect, and Tool is asked for the one call the graph writes.
    const issued = landed.flatMap(entry =>
      entry.kind === 'issued' && entry.target.kind === 'tool' ? [entry.target.tool] : [],
    )
    expect(issued).toEqual(['read_file'])
    expect(w.tools.invoke.calls).toHaveLength(1)
  })

  it('goes out as any other call when the definition references it', async () => {
    const { w, landed } = await ran('read_file')
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(landed.filter(entry => entry.kind === 'blocked')).toEqual([])
    const issued = landed.flatMap(entry =>
      entry.kind === 'issued' && entry.target.kind === 'tool' ? [entry.target.tool] : [],
    )
    expect(issued).toEqual(['read_file', 'read_file'])
    expect(w.tools.invoke.calls).toHaveLength(2)
  })
})

// A code node is one call of the tool Code: the program as the graph writes it, the input as it came out.
const exits = (out: string) => ({ to: 'end', set: { out } })
const computing = {
  start: 'take',
  vars: { out: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'run' } } },
    run: {
      kind: 'code',
      program: 'return input.n * 2',
      input: '{"n": 20 + 1}',
      exits: {
        result: exits('"result: " + answer.text'),
        failed: exits('"failed: " + answer.text'),
        blocked: exits('"blocked: " + answer.text'),
      },
    },
    end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
} as LoopData

describe('a code node (C206)', () => {
  const computed = async (name: string, step: ToolScript) => {
    const w = await openLoop(worlds, computing, { model: () => saying('unused')(), tool: step })
    const landed = appendedTo(w)
    await w.createSession(`loop-code-${name}`)
    await w.accept('in-1', 'double it')
    await w.until(() => w.endedRuns().length === 1, 15_000)
    return { w, landed }
  }

  it('asks the tool Code to execute its program with the input worked out, through the path of any loop tool call, and leaves by what came back', async () => {
    const { w, landed } = await computed('result', () => ({ content: [replyText('r', '42')] }))
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(landed.filter(entry => entry.kind === 'asked')).toMatchObject([
      {
        target: { kind: 'tool', tool: 'Code' },
        request: {
          name: 'Code',
          arguments: {
            command: 'execute',
            intent: 'run the program of a code node',
            code: 'return input.n * 2',
            input: { n: 21 },
          },
        },
      },
    ])
    expect(landed.filter(entry => entry.kind === 'issued')).toMatchObject([
      { target: { kind: 'tool', tool: 'Code' } },
      { target: { kind: 'finish' } },
    ])
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(JSON.stringify(await w.modelView())).toContain('result: 42')
  })

  it('leaves by failed when the program fails', async () => {
    const { w } = await computed('failed', () => ({
      content: [replyText('r', 'Code execute failed')],
      terminal: { kind: 'failed', cause: 'executor', diagnostic: 'threw' },
    }))
    expect(JSON.stringify(await w.modelView())).toContain('failed: Code execute failed')
  })
})

describe('a call a loop makes for itself on a host given no trusted Tool request source', () => {
  it('is blocked by the assembly: nothing judges it and nothing is issued', async () => {
    const w = await openLoop(worlds, computing, {
      model: () => saying('unused')(),
      tool: () => ({ content: [replyText('r', '42')] }),
      toolSource: false,
    })
    const landed = appendedTo(w)
    await w.createSession('loop-code-unsourced')
    await w.accept('in-1', 'double it')
    await w.until(() => w.endedRuns().length === 1, 15_000)
    const reason = 'no trusted Tool request source is assembled'
    expect(landed.filter(entry => entry.kind === 'blocked')).toMatchObject([
      { target: { kind: 'tool', tool: 'Code' }, by: 'assembly', reason },
    ])
    expect(w.admission.calls).toHaveLength(0)
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(JSON.stringify(await w.modelView())).toContain(`blocked: ${reason}`)
  })
})

import { describe, expect, it } from 'vitest'
import type { Adoption } from '@omne-harness/agent-contract'
import { toolsSourceOf } from '@omne-harness/agent-context'
import { createWorld, meterBy } from './fixtures/context-world.ts'
import { available, binding, commandTool, type Definition } from './fixtures/tools.ts'

// A session forked under the definition and model of its source: its first request carries the two layers of the
// call it was forked at (Session SPEC, 会话的固定事实与采用; Context SPEC, 三层布局与前缀).

const NAMES = ['Ask', 'Files', 'Goal', 'Search', 'Shell'] as const
const tool = (name: string, revision: number): Definition =>
  commandTool(name, `The tool ${name}, as revision ${revision} says it.`, [
    { name: 'run', summary: `Runs ${name}.`, field: 'value' },
  ])

function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
}

/** What the source does before the fork: it adopts a tool, its catalogue says a tool otherwise, or it sends a request. */
type Step = Readonly<
  { kind: 'adopt'; tool: string } | { kind: 'reword'; tool: string } | { kind: 'send' }
>
function walkOf(seed: number, length: number): readonly Step[] {
  const next = seeded(seed)
  const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)] as T
  return Array.from({ length }, (): Step => {
    const dice = next()
    if (dice < 0.3) return { kind: 'adopt', tool: pick(NAMES) }
    if (dice < 0.55) return { kind: 'reword', tool: pick(NAMES) }
    return { kind: 'send' }
  })
}

type World = Awaited<ReturnType<typeof createWorld>>
type Sent = Readonly<{ tools: string; system: string; state: unknown }>

/** A world over a catalogue that can be reworded, as a live one is. */
async function liveWorld(revisions: Map<string, number>): Promise<World> {
  return createWorld({
    meter: meterBy(1),
    tools: toolsSourceOf(async ({ bindings }) => ({
      kind: 'value',
      value: bindings.map(({ name }) => available(tool(name, revisions.get(name) ?? 1))),
    })),
  })
}

async function send(w: World, kept: readonly Adoption[]): Promise<Sent> {
  const conditions = { ...w.conditions, bindings: kept }
  const result = await w.requests.prepare(w.prepareInput({ conditions, beforeModelCall: w.passed }))
  if (!('ok' in result) || result.ok.kind !== 'ready')
    throw new Error(`not fixed: ${JSON.stringify(result).slice(0, 300)}`)
  const candidate = w.candidates.at(-1)
  if (candidate === undefined) throw new Error('no candidate')
  const { tools, system } = candidate.assembled
  return { tools: JSON.stringify(tools), system: JSON.stringify(system), state: result.ok.state }
}

/** `differs`: computed now, the layers would not be those of the fork point: a tool was adopted since they were fixed, or the tool they declare reads otherwise. */
type Forked = Readonly<{ source: Sent; fork: Sent; differs: boolean }>

/** Walks the source up to the fork point, the last request it sent, then sends the first request of the fork. `own`: the defective fork does not continue that request, it computes its layers itself. */
async function forkedAfter(steps: readonly Step[], own: boolean): Promise<Forked> {
  const revisions = new Map<string, number>()
  const kept = new Map<string, Adoption>([['Files', binding('Files')]])
  const source = await liveWorld(revisions)
  let last = await send(source, [...kept.values()])
  source.adoptState(last.state)
  for (const step of [...steps, { kind: 'send' } as const]) {
    if (step.kind === 'adopt') kept.set(step.tool, binding(step.tool))
    if (step.kind === 'reword') revisions.set(step.tool, (revisions.get(step.tool) ?? 1) + 1)
    if (step.kind !== 'send') continue
    last = await send(source, [...kept.values()])
    source.adoptState(last.state)
  }
  const differs = kept.size > 1 || revisions.has('Files')
  // The fork keeps what its source keeps at the point, and reads the catalogue as it is now.
  const fork = await liveWorld(revisions)
  if (!own) fork.adoptState(last.state, 'inherited', source.keptTexts)
  return { source: last, fork: await send(fork, [...kept.values()]), differs }
}

const SEEDS = Array.from({ length: 30 }, (_, index) => 15485863 * (index + 1))

describe('the first request of a session forked under the definition and model of its source', () => {
  it('follows sources that differ: tools adopted and the catalogue reworded before the fork point', () => {
    const walks = SEEDS.map(seed => JSON.stringify(walkOf(seed, 10)))
    expect(new Set(walks).size).toBe(SEEDS.length)
    const kinds = new Set(SEEDS.flatMap(seed => walkOf(seed, 10).map(step => step.kind)))
    expect(kinds).toEqual(new Set(['adopt', 'reword', 'send']))
  })

  it.each(SEEDS)(
    'carries the system prompt and the tool declarations of the call it was forked at, byte for byte (seed %i)',
    async seed => {
      const { source, fork } = await forkedAfter(walkOf(seed, 10), false)
      expect(fork.tools).toBe(source.tools)
      expect(fork.system).toBe(source.system)
    },
  )

  it('does not, for most sources, once the fork computes its layers itself', async () => {
    const walked = await Promise.all(SEEDS.map(seed => forkedAfter(walkOf(seed, 10), true)))
    const changed = walked.filter(each => each.differs)
    expect(changed.length).toBeGreaterThan(SEEDS.length / 2)
    for (const each of walked) expect(each.fork.tools === each.source.tools).toBe(!each.differs)
  })
})

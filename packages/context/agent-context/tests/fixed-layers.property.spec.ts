import { describe, expect, it } from 'vitest'
import type { Adoption } from '@omne-harness/agent-contract'
import { toolsSourceOf, type ToolLookup } from '@omne-harness/agent-context'
import { createWorld, meterBy } from './fixtures/context-world.ts'
import { available, binding, commandTool, type Definition } from './fixtures/tools.ts'

// Judged by EpochDeltas.tla (docs/architecture/verification/epoch-deltas): FixedStaysPut, with Shown = fixed.

const NAMES = ['Ask', 'Files', 'Goal', 'Search', 'Shell'] as const
const CONDITIONS = ['attended', 'examining'] as const
/** What a call of each command needs to hold; a tool none of whose commands may be called is of no use now. */
const NEEDS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  Ask: { ask: ['attended'] },
  Goal: { submit: ['examining'], read: [] },
}
const TOOLS: Readonly<Record<string, Definition>> = Object.fromEntries(
  NAMES.map(name => [
    name,
    commandTool(
      name,
      `The tool ${name}.`,
      Object.keys(NEEDS[name] ?? { run: [] }).map(command => ({
        name: command,
        summary: `Does ${command}.`,
        field: 'value',
      })),
    ),
  ]),
)

/** A catalogue that offers what was bound. The defective one cuts each tool by the conditions that hold. */
function catalogue(held: ReadonlySet<string>, cuts: boolean): ToolLookup<string> {
  return async ({ bindings }) => ({
    kind: 'value',
    value: bindings.map(({ name }) => {
      const definition = TOOLS[name]
      if (definition === undefined) throw new Error(`no tool ${name}`)
      if (!cuts || definition.kind !== 'commands') return available(definition)
      const commands = definition.commands.filter(command =>
        (NEEDS[name]?.[command.name] ?? []).every(condition => held.has(condition)),
      )
      return commands.length === 0 ? null : available({ ...definition, commands })
    }),
  })
}

/** A generator of one seed: the same seed walks the same steps. */
function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
}

type Step = Readonly<
  { kind: 'adopt'; tool: string } | { kind: 'flip'; condition: string } | { kind: 'send' }
>

function walkOf(seed: number, length: number): readonly Step[] {
  const next = seeded(seed)
  const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)] as T
  return Array.from({ length }, (): Step => {
    const dice = next()
    if (dice < 0.3) return { kind: 'adopt', tool: pick(NAMES) }
    if (dice < 0.55) return { kind: 'flip', condition: pick(CONDITIONS) }
    return { kind: 'send' }
  })
}

type Sent = Readonly<{ tools: string; prompt: string; declared: readonly string[] }>
const BEGINS = ['Ask', 'Files', 'Goal'] as const

/** The conditions that hold when a session of this seed begins: any subset. */
const heldAt = (seed: number): readonly string[] =>
  CONDITIONS.filter((_, index) => ((seed >> index) & 1) === 1)

/** Walks the steps in one epoch of one session and gives the fixed layers of every request sent. */
async function fixedOf(
  steps: readonly Step[],
  begins: Readonly<{ held: readonly string[]; cuts: boolean }>,
): Promise<readonly Sent[]> {
  const held = new Set<string>(begins.held)
  const adopted = new Map<string, Adoption>(BEGINS.map(name => [name, binding(name)]))
  const w = await createWorld({
    meter: meterBy(1),
    tools: toolsSourceOf(async input => catalogue(held, begins.cuts)(input)),
  })
  const sent: Sent[] = []
  for (const step of [{ kind: 'send' } as const, ...steps]) {
    if (step.kind === 'adopt') adopted.set(step.tool, binding(step.tool))
    if (step.kind === 'flip' && !held.delete(step.condition)) held.add(step.condition)
    if (step.kind !== 'send') continue
    const conditions = { ...w.conditions, bindings: [...adopted.values()] }
    const result = await w.requests.prepare(w.prepareInput({ conditions }))
    if (!('ok' in result)) throw new Error(`not prepared: ${JSON.stringify(result)}`)
    const candidate = w.candidates.at(-1)
    if (candidate === undefined) throw new Error('no candidate')
    const { tools, prompt } = candidate.coverage
    sent.push({ tools: tools.digest, prompt: prompt.digest, declared: tools.direct })
    w.adopt(candidate, true)
  }
  return sent
}

const SEEDS = Array.from({ length: 40 }, (_, index) => 7919 * (index + 1))
/** The layers of a session that begins with the same tools while every condition holds. */
const whole = async (): Promise<Sent> => {
  const [first] = await fixedOf([], { held: CONDITIONS, cuts: false })
  if (first === undefined) throw new Error('nothing was sent')
  return first
}
const stays = (sent: readonly Sent[], reference: Sent): boolean =>
  sent.every(each => each.tools === reference.tools && each.prompt === reference.prompt)

describe('the fixed layers of the requests of one epoch', () => {
  it('walks sessions that differ: tools adopted and conditions flipped between requests, from every set of conditions', () => {
    const walks = new Set(SEEDS.map(seed => JSON.stringify(walkOf(seed, 12))))
    expect(walks.size).toBe(SEEDS.length)
    const kinds = SEEDS.flatMap(seed => walkOf(seed, 12).map(step => step.kind))
    expect(new Set(kinds)).toEqual(new Set(['adopt', 'flip', 'send']))
    expect(new Set(SEEDS.map(seed => heldAt(seed).join('+'))).size).toBe(4)
  })

  it.each(SEEDS)(
    'are those the epoch began with, whatever holds, is adopted or flips in between (seed %i)',
    async seed => {
      const reference = await whole()
      const sent = await fixedOf(walkOf(seed, 12), { held: heldAt(seed), cuts: false })
      expect(sent.length).toBeGreaterThan(1)
      expect(sent.map(each => each.declared)).toEqual(sent.map(() => [...BEGINS]))
      expect(sent.map(each => [each.tools, each.prompt])).toEqual(
        sent.map(() => [reference.tools, reference.prompt]),
      )
    },
  )

  it('are not, in some walk, once the catalogue cuts what it offers by the conditions that hold', async () => {
    const reference = await whole()
    const stayed = await Promise.all(
      SEEDS.map(async seed =>
        stays(await fixedOf(walkOf(seed, 12), { held: heldAt(seed), cuts: true }), reference),
      ),
    )
    // Only a session where every condition holds from its first request to its last is not cut.
    expect(stayed.filter(Boolean).length).toBeLessThan(SEEDS.length / 2)
  })
})

import { describe, expect, it } from 'vitest'
import type { Adoption, InstructionSection } from '@omne-harness/agent-contract'
import { toolsSourceOf } from '@omne-harness/agent-context'
import { decodeFixedRequestRecord } from '@omne-harness/request-context-contract'
import { createWorld, meterBy, type World } from './fixtures/context-world.ts'
import { available, binding, commandTool, type Definition } from './fixtures/tools.ts'

const tool = (name: string, summary: string): Definition =>
  commandTool(name, `The tool ${name}.`, [{ name: 'run', summary, field: 'value' }])

const coding = (revision: string): Adoption => ({
  owner: 'tenant',
  name: 'coding',
  revision,
  digest: `sha256:coding-${revision}`,
})
const ROLE: InstructionSection = { id: 'role', text: '# Role' }
const RULES: InstructionSection = { id: 'rules', text: '# Rules' }

/** A world whose catalogue can be rewritten between requests, as a live catalogue is; `published`: the sections of each revision of its definition. */
async function liveWorld(published: Readonly<Record<string, readonly InstructionSection[]>> = {}) {
  const live = new Map<string, Definition>([['Files', tool('Files', 'Reads a file.')]])
  const w = await createWorld({
    meter: meterBy(1),
    definitions: async ({ definition }) => ({
      kind: 'value',
      value: published[definition.revision] ?? null,
    }),
    tools: toolsSourceOf(async ({ bindings }) => ({
      kind: 'value',
      value: bindings.map(({ name }) => {
        const definition = live.get(name)
        if (definition === undefined) throw new Error(`no tool ${name}`)
        return available(definition)
      }),
    })),
  })
  return { w, live }
}

type Adopted = Readonly<{
  definition?: Adoption
  segments?: readonly { key: string; text: string }[]
}>

async function sent(w: World, names: readonly string[], { definition, segments }: Adopted = {}) {
  const conditions = {
    ...w.conditions,
    bindings: names.map(binding),
    ...(segments === undefined ? {} : { segments }),
  }
  const result = await w.requests.prepare(
    w.prepareInput({
      conditions,
      beforeModelCall: w.passed,
      ...(definition === undefined ? {} : { definition }),
    }),
  )
  if (!('ok' in result) || result.ok.kind !== 'ready')
    throw new Error(`not fixed: ${JSON.stringify(result).slice(0, 300)}`)
  const record = decodeFixedRequestRecord(result.ok.state)
  if (!('ok' in record)) throw new Error('the state is no record')
  const candidate = w.candidates.at(-1)
  if (candidate === undefined) throw new Error('no candidate')
  const { system, tools } = candidate.assembled
  return { state: result.ok.state, named: record.ok.layers, system, tools }
}

describe('the two layers of a request that continues another', () => {
  it('are those of the request it continues, though the catalogue changed and a tool was adopted since; they are kept once and named again', async () => {
    const { w, live } = await liveWorld()
    const first = await sent(w, ['Files'])
    expect(first.named).toMatch(/^sha256:[a-f0-9]{64}$/u)
    expect([...w.keptTexts.keys()]).toEqual([first.named])
    w.adoptState(first.state)
    live.set('Files', tool('Files', 'Reads a file, said otherwise.'))
    live.set('Shell', tool('Shell', 'Runs a command.'))
    const second = await sent(w, ['Files', 'Shell'])
    expect(second.tools).toEqual(first.tools)
    expect(second.system).toEqual(first.system)
    expect(second.named).toBe(first.named)
    expect(w.keptTexts.size).toBe(1)
  })

  it('are those of the request it continues when the definition is adopted anew and only adds: the same sections, a tool more, a resident segment more', async () => {
    const { w, live } = await liveWorld({ '1': [ROLE, RULES], '2': [ROLE, RULES] })
    const first = await sent(w, ['Files'], { definition: coding('1') })
    w.adoptState(first.state)
    live.set('Shell', tool('Shell', 'Runs a command.'))
    const segments = [{ key: 'kept', text: '## Kept at hand' }]
    const second = await sent(w, ['Files', 'Shell'], { definition: coding('2'), segments })
    expect(second.system).toEqual(first.system)
    expect(second.tools).toEqual(first.tools)
    expect(second.named).toBe(first.named)
  })

  it('are computed anew after a compaction, and then declare the tools adopted since the epoch before began', async () => {
    const { w, live } = await liveWorld()
    const first = await sent(w, ['Files'])
    w.adoptState(first.state)
    live.set('Shell', tool('Shell', 'Runs a command.'))
    const second = await sent(w, ['Files', 'Shell'])
    expect(second.tools).toEqual(first.tools)
    w.adoptState(second.state, 'an-epoch-before')
    const third = await sent(w, ['Files', 'Shell'])
    expect(third.tools.map(each => each.name)).toEqual(['Files', 'Shell'])
    expect(third.named).not.toBe(first.named)
    // A session that begins now with both tools declares the same.
    const fresh = await liveWorld()
    fresh.live.set('Shell', tool('Shell', 'Runs a command.'))
    expect(JSON.stringify(third.tools)).toBe(
      JSON.stringify((await sent(fresh.w, ['Files', 'Shell'])).tools),
    )
  })

  it('are computed anew once a section of the definition reads otherwise', async () => {
    const rewritten = { ...RULES, text: '# Rules, said otherwise' }
    const { w } = await liveWorld({ '1': [ROLE, RULES], '2': [ROLE, rewritten] })
    const first = await sent(w, ['Files'], { definition: coding('1') })
    w.adoptState(first.state)
    const second = await sent(w, ['Files'], { definition: coding('2') })
    expect(JSON.stringify(second.system)).toContain('said otherwise')
    expect(second.tools).toEqual(first.tools)
    expect(second.named).not.toBe(first.named)
    expect(w.keptTexts.size).toBe(2)
  })

  it('are the frame of a summary request made before they change: it continues the request before, not the one to come', async () => {
    const rewritten = { ...RULES, text: '# Rules, said otherwise' }
    const { w } = await liveWorld({ '1': [ROLE, RULES], '2': [ROLE, rewritten] })
    const first = await sent(w, ['Files'], { definition: coding('1') })
    w.adoptState(first.state)
    // A person asked to compact, and the definition reads otherwise since the request before.
    const asked = {
      ...w.conditions,
      bindings: [binding('Files')],
      compactionRequested: true as const,
    }
    const needs = await w.requests.prepare(
      w.prepareInput({ conditions: asked, definition: coding('2') }),
    )
    if (!('ok' in needs) || needs.ok.kind !== 'needs-compaction')
      throw new Error(`no compaction: ${JSON.stringify(needs).slice(0, 300)}`)
    const frame = w.frozen.at(-1)?.frame
    expect(frame).toEqual({ system: first.system, tools: first.tools })
    expect(JSON.stringify(frame)).not.toContain('said otherwise')
    expect(JSON.stringify(w.candidates.at(-1)?.assembled.system)).toContain('said otherwise')
  })

  it('are the frame of a summary request made before a tool they hold is bound otherwise: the tools declared are still the ones before', async () => {
    const { w, live } = await liveWorld()
    const first = await sent(w, ['Files'])
    w.adoptState(first.state)
    live.set('Files', tool('Files', 'Reads a file, said otherwise.'))
    const rebound = { ...binding('Files'), revision: '9.9.9' }
    const asked = { ...w.conditions, bindings: [rebound], compactionRequested: true as const }
    const needs = await w.requests.prepare(w.prepareInput({ conditions: asked }))
    if (!('ok' in needs) || needs.ok.kind !== 'needs-compaction')
      throw new Error(`no compaction: ${JSON.stringify(needs).slice(0, 300)}`)
    const frame = w.frozen.at(-1)?.frame
    expect(frame).toEqual({ system: first.system, tools: first.tools })
    expect(w.candidates.at(-1)?.assembled.tools).not.toEqual(first.tools)
  })

  it('leave the frame of a summary request to the candidate where the beginning stays as it was', async () => {
    const { w } = await liveWorld({ '1': [ROLE, RULES] })
    const first = await sent(w, ['Files'], { definition: coding('1') })
    w.adoptState(first.state)
    const asked = {
      ...w.conditions,
      bindings: [binding('Files')],
      compactionRequested: true as const,
    }
    const needs = await w.requests.prepare(
      w.prepareInput({ conditions: asked, definition: coding('1') }),
    )
    if (!('ok' in needs) || needs.ok.kind !== 'needs-compaction') throw new Error('no compaction')
    const candidate = w.candidates.at(-1)?.assembled
    expect(w.frozen.at(-1)?.frame).toEqual({ system: candidate?.system, tools: candidate?.tools })
  })

  it('are computed anew once a tool they hold is bound otherwise, and kept under another digest', async () => {
    const { w, live } = await liveWorld()
    const first = await sent(w, ['Files'])
    w.adoptState(first.state)
    live.set('Files', tool('Files', 'Reads a file, said otherwise.'))
    const rebound = { ...binding('Files'), revision: '9.9.9' }
    const conditions = { ...w.conditions, bindings: [rebound] }
    const result = await w.requests.prepare(
      w.prepareInput({ conditions, beforeModelCall: w.passed }),
    )
    if (!('ok' in result) || result.ok.kind !== 'ready') throw new Error('not fixed')
    const record = decodeFixedRequestRecord(result.ok.state)
    expect('ok' in record && record.ok.layers).not.toBe(first.named)
    expect(w.keptTexts.size).toBe(2)
    expect(w.candidates.at(-1)?.assembled.tools).not.toEqual(first.tools)
  })

  it('are the ones computed from now, byte for byte, when those of the request it continues cannot be read', async () => {
    const lost = await liveWorld()
    const first = await sent(lost.w, ['Files'])
    lost.w.keptTexts.clear()
    lost.w.adoptState(first.state)
    lost.live.set('Files', tool('Files', 'Reads a file, said otherwise.'))
    const second = await sent(lost.w, ['Files'])
    // A session that begins now, with the catalogue as it is now.
    const fresh = await liveWorld()
    fresh.live.set('Files', tool('Files', 'Reads a file, said otherwise.'))
    const computed = await sent(fresh.w, ['Files'])
    expect(JSON.stringify(second.tools)).toBe(JSON.stringify(computed.tools))
    expect(JSON.stringify(second.system)).toBe(JSON.stringify(computed.system))
    expect(second.tools).not.toEqual(first.tools)
    expect(second.named).toBe(computed.named)
  })

  it('are named by no digest where nothing keeps layers, and the request goes out all the same', async () => {
    const { w } = await liveWorld()
    w.failKeeping()
    const first = await sent(w, ['Files'])
    expect(first.named).toBeUndefined()
    expect(first.tools.length).toBe(1)
  })
})

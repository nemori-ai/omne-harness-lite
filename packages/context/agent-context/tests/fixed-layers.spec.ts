import { describe, expect, it } from 'vitest'
import { toolsSourceOf } from '@omne-harness/agent-context'
import { decodeFixedRequestRecord } from '@omne-harness/request-context-contract'
import { createWorld, meterBy, type World } from './fixtures/context-world.ts'
import { available, binding, commandTool, type Definition } from './fixtures/tools.ts'

const tool = (name: string, summary: string): Definition =>
  commandTool(name, `The tool ${name}.`, [{ name: 'run', summary, field: 'value' }])

/** A world whose catalogue can be rewritten between requests, as a live catalogue is. */
async function liveWorld() {
  const live = new Map<string, Definition>([['Files', tool('Files', 'Reads a file.')]])
  const w = await createWorld({
    meter: meterBy(1),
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

async function sent(w: World, names: readonly string[]) {
  const conditions = { ...w.conditions, bindings: names.map(binding) }
  const result = await w.requests.prepare(w.prepareInput({ conditions, beforeModelCall: w.passed }))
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

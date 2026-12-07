import { describe, expect, it } from 'vitest'
import { OPENING_INSTRUCTIONS_JOINT, type RequestPreparation } from '@omne-harness/agent-contract'
import { estimateLiveTokens, type LiveLimits } from '@omne-harness/model-contract'
import {
  createWorld,
  evidence,
  historyRow,
  owner,
  tenantOf,
  type World,
  type WorldOptions,
} from './fixtures/context-world.ts'

const LIMITS: LiveLimits = {
  instructionsTokens: '16384',
  historyMessages: '128',
  historyTokens: '8192',
  commandTokens: '500',
}
const definition = { owner: 'release', name: 'coding', revision: '1', digest: 'sha256:coding' }
const sections = [
  { id: 'role', text: '# Role' },
  { id: 'trust', text: '# Trust' },
]
const ROWS = [historyRow(0, 'read it'), historyRow(1, 'thanks')]

type OpeningInput = Parameters<RequestPreparation<string>['prepareOpening']>[0]
function openingInput(w: World, limits: Partial<LiveLimits> = {}, own = 'be brief'): OpeningInput {
  const { selection: _selection, purpose: _purpose, previous: _p, ...rest } = w.prepareInput()
  const { alterations: _a, beforeModelCall: _b, ...input } = rest
  return {
    ...input,
    recipient: { route: 'lab/live', profile: owner, limits: { ...LIMITS, ...limits } },
    instructions: own,
    definition,
  }
}
async function world(options: WorldOptions = {}) {
  return createWorld({
    rows: ROWS,
    definitions: async () => ({ kind: 'value', value: sections }),
    ...options,
  })
}
const readyOf = (answer: Awaited<ReturnType<RequestPreparation<string>['prepareOpening']>>) => {
  if (!('ok' in answer) || answer.ok.kind !== 'ready') throw new Error(JSON.stringify(answer))
  return answer.ok
}

describe('the opening of a live call (CX-50, AG-65)', () => {
  it('gives the instructions of the definition and the words of the history', async () => {
    const w = await world()
    const ready = readyOf(await w.requests.prepareOpening(openingInput(w)))
    expect(ready).toEqual({
      kind: 'ready',
      instructions: '# Role\n# Trust',
      history: [
        { role: 'user', text: 'read it' },
        { role: 'user', text: 'thanks' },
      ],
      coverage: {
        history: { epoch: expect.any(String), read: 2, delivered: 2, tokens: 5 },
        measurement: 'estimate',
        compaction: 'not-needed',
        instructions: {
          tokens: estimateLiveTokens(`# Role\n# Trust${OPENING_INSTRUCTIONS_JOINT}be brief`),
          cut: 0,
        },
        placeholders: 0,
        record: ready.coverage.record,
      },
    })
    expect(w.materials.key(ready.coverage.record)?.kind).toBe('coverage')
  })

  it('gives no history when the history is past a limit and no compaction is assembled, and writes nothing', async () => {
    const w = await world()
    const before = {
      frozen: w.frozen.length,
      adopted: await w.adopted.readSource({ access: w.access, target: w.f.target }),
    }
    const ready = readyOf(
      await w.requests.prepareOpening(openingInput(w, { historyMessages: '1' })),
    )
    expect(ready.history).toEqual([])
    expect(ready.instructions).toBe('# Role\n# Trust')
    expect(ready.coverage.compaction).toEqual({ unused: 'unavailable' })
    expect(ready.coverage.history).toEqual({
      epoch: expect.any(String),
      read: 2,
      delivered: 0,
      tokens: 0,
    })
    const after = {
      frozen: w.frozen.length,
      adopted: await w.adopted.readSource({ access: w.access, target: w.f.target }),
    }
    expect(after).toEqual(before)
  })

  it('keeps the words of the node whole and cuts the system prompt from its end', async () => {
    const long = [{ id: 'role', text: `# Role\n${'You help a person. '.repeat(40)}` }]
    const w = await world({ definitions: async () => ({ kind: 'value', value: long }) })
    const own = 'Speak for the person.'
    const ready = readyOf(
      await w.requests.prepareOpening(openingInput(w, { instructionsTokens: '60' }, own)),
    )
    const system = `# Role\n${'You help a person. '.repeat(40)}`
    expect(system.startsWith(ready.instructions)).toBe(true)
    expect(ready.coverage.instructions.cut).toBe(system.length - ready.instructions.length)
    expect(ready.coverage.instructions.cut).toBeGreaterThan(0)
    expect(
      estimateLiveTokens(`${ready.instructions}${OPENING_INSTRUCTIONS_JOINT}${own}`),
    ).toBeLessThanOrEqual(60)
  })

  it('answers unavailable when the history or the definition cannot be read, not an empty opening', async () => {
    const w = await world()
    const unread = await w.requests.prepareOpening({
      ...openingInput(w),
      history: evidence('gone'),
    })
    expect(unread).toEqual({
      ok: { kind: 'unavailable', reason: 'evidence: unknown-epoch' },
    })
    const v = await world({
      definitions: async () => ({ kind: 'unavailable', diagnostic: 'gone' }),
    })
    const undefined_ = await v.requests.prepareOpening(openingInput(v))
    expect(undefined_).toEqual({
      ok: { kind: 'unavailable', reason: 'input-source: gone' },
    })
  })

  it('refuses another tenant as the other preparations do', async () => {
    const w = await world()
    const other = await w.requests.prepareOpening({ ...openingInput(w), tenant: tenantOf('2') })
    expect(other).toEqual({ failure: { kind: 'denied', action: 'prepare-opening' } })
  })
})

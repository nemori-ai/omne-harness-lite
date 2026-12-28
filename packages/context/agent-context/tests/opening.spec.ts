import { describe, expect, it } from 'vitest'
import { OPENING_INSTRUCTIONS_JOINT, type RequestPreparation } from '@omne-harness/agent-contract'
import { describeBoundTools, NOTHING_TOLD, openingMeasureOf } from '../src/opening.ts'
import { toolsSourceOf } from '../src/tools.ts'
import type { LiveLimits } from '@omne-harness/model-contract'
import {
  COUNTED,
  createWorld,
  evidence,
  historyRow,
  owner,
  PER_MESSAGE,
  tenantOf,
  type World,
  type WorldOptions,
} from './fixtures/context-world.ts'
import { FILES, SHELL, available, binding } from './fixtures/tools.ts'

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
      shorter: [0],
      coverage: {
        history: {
          epoch: expect.any(String),
          read: 2,
          dropped: 0,
          delivered: 2,
          tokens: 'read it'.length + 'thanks'.length + 2 * PER_MESSAGE,
        },
        measurement: 'counted',
        instructions: {
          tokens: `# Role\n# Trust${OPENING_INSTRUCTIONS_JOINT}be brief`.length,
          cut: 0,
        },
        placeholders: 0,
        record: ready.coverage.record,
      },
    })
    expect(w.materials.key(ready.coverage.record)?.kind).toBe('coverage')
  })

  it('keeps the most recent turn that fits, asks no compaction and leaves the model view of the session as it was', async () => {
    const w = await world()
    let compactions = 0
    const context = w.parts.history.compactionContext.bind(w.parts.history)
    Reflect.set(w.parts.history, 'compactionContext', async (input: never) => {
      compactions += 1
      return context(input)
    })
    const seen = async () => ({
      rows: await w.f.history.read({
        access: w.access,
        evidence: w.f.history.evidence(),
        cursor: null,
        budgetBytes: 1 << 20,
      }),
      frozen: w.frozen.length,
      adopted: await w.adopted.readSource({ access: w.access, target: w.f.target }),
    })
    const before = await seen()
    const ready = readyOf(
      await w.requests.prepareOpening(openingInput(w, { historyMessages: '1' })),
    )
    expect(ready.history).toEqual([{ role: 'user', text: 'thanks' }])
    expect(ready.instructions).toBe('# Role\n# Trust')
    expect(ready.coverage.history).toEqual({
      epoch: expect.any(String),
      read: 2,
      dropped: 1,
      delivered: 1,
      tokens: 'thanks'.length + PER_MESSAGE,
    })
    expect(await seen()).toEqual(before)
    expect(compactions).toBe(0)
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
    expect(`${ready.instructions}${OPENING_INSTRUCTIONS_JOINT}${own}`.length).toBeLessThanOrEqual(
      60,
    )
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

  it('asks the live model it opens for how it counts, and makes no opening while that cannot be said', async () => {
    const asked: unknown[] = []
    const live = (answer: 'counts' | 'away') =>
      world({
        opening: {
          measure: openingMeasureOf<string>(() => ({
            async measure({ model, texts }) {
              asked.push(model)
              return answer === 'counts'
                ? { ok: { tokens: texts.map(() => 1), perMessage: 0 } }
                : {
                    failure: { kind: 'unavailable', dependency: 'tokenizer', diagnostic: 'closed' },
                  }
            },
          })),
          handover: () => NOTHING_TOLD,
        },
      })
    const w = await live('counts')
    const ready = readyOf(await w.requests.prepareOpening(openingInput(w)))
    expect(ready.coverage.history.tokens).toBe(2)
    expect(new Set(asked)).toEqual(new Set(['lab/live']))
    const away = await live('away')
    expect(await away.requests.prepareOpening(openingInput(away))).toEqual({
      ok: { kind: 'unavailable', reason: 'tokenizer: closed' },
    })
    const absent = await openingMeasureOf<string>(() => undefined)(w.access, 'lab/live')(['a'])
    expect(absent).toMatchObject({ failure: { kind: 'unavailable', owner: 'model' } })
  })

  it('hands on what was said with what was sent to the session marked as such', async () => {
    const heard: unknown[] = []
    const w = await world({
      opening: {
        ...COUNTED,
        handover(history) {
          heard.push(history.map(({ ref, sequence, delivered }) => [ref, sequence, delivered]))
          return { ...NOTHING_TOLD, doing: 'It reads.' }
        },
      },
    })
    const ready = readyOf(await w.requests.prepareOpening(openingInput(w)))
    expect(ready.history.at(-1)).toEqual({ role: 'developer', text: 'It reads.' })
    expect(heard).toEqual([ROWS.map(row => [row.entry, String(row.seq), row.delivered])])
  })

  it('refuses another tenant as the other preparations do', async () => {
    const w = await world()
    const other = await w.requests.prepareOpening({ ...openingInput(w), tenant: tenantOf('2') })
    expect(other).toEqual({ failure: { kind: 'denied', action: 'prepare-opening' } })
  })

  it('dynamically projects only the tools bound on the session, changing whenever the session bindings change', async () => {
    const table = { Files: available(FILES), Shell: available(SHELL) } as const
    const w = await world({
      tools: toolsSourceOf(async ({ bindings }) => ({
        kind: 'value',
        value: bindings.map(b => table[b.name as keyof typeof table]),
      })),
    })
    const base = openingInput(w)
    const both = readyOf(
      await w.requests.prepareOpening({
        ...base,
        conditions: { ...base.conditions, bindings: [binding('Shell'), binding('Files')] },
      }),
    )
    const filesFirstLine = FILES.description.split('\n')[0]!
    const shellFirstLine = SHELL.description.split('\n')[0]!
    expect(both.instructions).toBe(
      `# Role\n# Trust\n\nBackend worker tools bound on this session:\n- Files (read, write): ${filesFirstLine}\n- Shell (execute): ${shellFirstLine}`,
    )

    const filesOnly = readyOf(
      await w.requests.prepareOpening({
        ...base,
        conditions: { ...base.conditions, bindings: [binding('Files')] },
      }),
    )
    expect(filesOnly.instructions).toBe(
      `# Role\n# Trust\n\nBackend worker tools bound on this session:\n- Files (read, write): ${filesFirstLine}`,
    )

    const deniedTools = await world({
      tools: async () => ({ kind: 'denied' }),
    })
    expect(await deniedTools.requests.prepareOpening(openingInput(deniedTools))).toEqual({
      failure: { kind: 'denied', action: 'prepare-opening' },
    })

    const noCommands = {
      ...available(SHELL),
      definition: {
        ...SHELL,
        name: 'Switch',
        description: '\n  Switch workspace. Extra details ignored.\nSecond line.',
        commands: [],
      },
    }
    expect(
      describeBoundTools([
        { resident: false, availability: available(FILES), binding: binding('Files') },
        { resident: true, availability: noCommands, binding: binding('Switch') },
        { resident: true, availability: available(FILES), binding: binding('Files') },
      ]),
    ).toBe(
      `Backend worker tools bound on this session:\n- Files (read, write): ${filesFirstLine}\n- Switch: Switch workspace.`,
    )
    expect(
      describeBoundTools([
        { resident: false, availability: available(FILES), binding: binding('Files') },
      ]),
    ).toBe('')
  })

  it('takes the instructions of a definition into a live opening whole, but for the parts it says a call leaves out', async () => {
    const text = '# Role\n\nYou help.\n\n# Doing the work\n\nQuote no price to a caller.'
    const openedWith = async (section: object) => {
      const definition = [{ id: 'instructions', text, ...section }]
      const w = await world({ definitions: async () => ({ kind: 'value', value: definition }) })
      return readyOf(await w.requests.prepareOpening(openingInput(w))).instructions
    }
    expect(await openedWith({})).toBe(text)
    expect(await openedWith({ notInCalls: ['Doing the work'] })).toBe('# Role\n\nYou help.')

    const nullDef = await world({ definitions: async () => ({ kind: 'value', value: null }) })
    const nullReady = readyOf(await nullDef.requests.prepareOpening(openingInput(nullDef)))
    expect(nullReady.instructions).toBe('')
  })
})

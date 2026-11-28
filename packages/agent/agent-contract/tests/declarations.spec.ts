import { describe, expect, it } from 'vitest'
import {
  judgeAgentDefinition,
  judgeExtensionDeclaration,
  judgeLoopExtensions,
  pointObjectProblem,
  type LoopPointDeclaration,
} from '@omne-harness/agent-contract'

const definition = (extra: Record<string, unknown> = {}) => ({
  category: 'AgentDefinition',
  type: 'master',
  summary: 'Works on what the person asks for.',
  name: 'coding',
  references: [],
  attributes: [],
  ...extra,
})

const builtin = { kind: 'builtin', builtinName: 'format' }
const command = {
  kind: 'command',
  interpreter: 'node',
  entry: 'check.mjs',
  timeout: 'PT30S',
}

const extension = (extra: Record<string, unknown> = {}) => ({
  name: 'e',
  position: 'before_action',
  power: 'veto',
  implementation: builtin,
  ...extra,
})

describe('the value of an accepted definition', () => {
  it('keeps every attribute item, in the order given, and nothing else', async () => {
    const judged = await judgeAgentDefinition(
      definition({
        attributes: [{ item: 'model' }, { item: 'first_token_wait_limit' }],
      }),
    )
    expect(judged).toStrictEqual({
      kind: 'accepted',
      value: {
        category: 'AgentDefinition',
        type: 'master',
        summary: 'Works on what the person asks for.',
        name: 'coding',
        references: [],
        attributes: [{ item: 'model' }, { item: 'first_token_wait_limit' }],
      },
    })
  })

  it('carries `resident` only for a reference that stated it', async () => {
    const judged = await judgeAgentDefinition(
      definition({
        references: [
          { capability: { category: 'Tool', name: 'plain' } },
          { capability: { category: 'Tool', name: 'pinned' }, resident: false },
          { capability: { category: 'Tool', name: 'kept' }, resident: true },
        ],
      }),
    )
    expect(judged).toStrictEqual({
      kind: 'accepted',
      value: {
        category: 'AgentDefinition',
        type: 'master',
        summary: 'Works on what the person asks for.',
        name: 'coding',
        references: [
          { capability: { category: 'Tool', name: 'plain' } },
          { capability: { category: 'Tool', name: 'pinned' }, resident: false },
          { capability: { category: 'Tool', name: 'kept' }, resident: true },
        ],
        attributes: [],
      },
    })
  })

  it('refuses the same attribute item twice as malformed, not as an unknown attribute', async () => {
    expect(
      await judgeAgentDefinition(
        definition({ attributes: [{ item: 'model' }, { item: 'model' }] }),
      ),
    ).toStrictEqual({ kind: 'refused', reason: 'malformed' })
  })

  it('names an unknown attribute item whichever attribute holds it', async () => {
    expect(
      await judgeAgentDefinition(
        definition({ attributes: [{ item: 'model' }, { item: 'persona' }] }),
      ),
    ).toStrictEqual({ kind: 'refused', reason: 'unknown-attribute' })
    expect(
      await judgeAgentDefinition(
        definition({ attributes: [{ item: 'persona' }, { item: 'model' }] }),
      ),
    ).toStrictEqual({ kind: 'refused', reason: 'unknown-attribute' })
  })
})

describe('the value of an accepted extension declaration', () => {
  it('keeps the interpreter, the entry and the timeout of a command implementation, and nothing else', async () => {
    const judged = await judgeLoopExtensions([extension({ implementation: command })])
    expect(judged).toStrictEqual({
      kind: 'accepted',
      value: [extension({ implementation: command })],
    })
    if (judged.kind !== 'accepted') throw new Error('refused')
    expect(Object.keys(judged.value[0]?.implementation ?? {})).toEqual([
      'kind',
      'interpreter',
      'entry',
      'timeout',
    ])
  })

  it('accepts both endings and both scopes of a dimension, and returns them unchanged', async () => {
    for (const [position, dimension] of [
      ['after_model_call', { ending: 'complete_reply' }],
      ['after_model_call', { ending: 'failure' }],
      ['after_action', { scope: 'each' }],
      ['after_action', { scope: 'batch' }],
    ] as const) {
      expect(
        await judgeLoopExtensions([extension({ position, power: 'observe', dimension })]),
        JSON.stringify(dimension),
      ).toStrictEqual({
        kind: 'accepted',
        value: [extension({ position, power: 'observe', dimension })],
      })
    }
  })
})

describe('a dimension that is not an object', () => {
  const dimensions: readonly unknown[] = [null, [], 'ending', 1]

  it('is malformed at a position that takes one, whatever the value is', async () => {
    for (const dimension of dimensions) {
      for (const position of ['after_model_call', 'after_action']) {
        expect(
          await judgeLoopExtensions([extension({ position, power: 'observe', dimension })]),
          `${position} ${JSON.stringify(dimension)}`,
        ).toStrictEqual({ kind: 'refused', reason: 'malformed', index: 0 })
      }
    }
  })

  it('is not allowed at a position that takes none, whatever the value is', async () => {
    for (const dimension of dimensions) {
      expect(
        await judgeLoopExtensions([extension({ dimension })]),
        JSON.stringify(dimension),
      ).toStrictEqual({ kind: 'refused', reason: 'dimension-not-allowed', index: 0 })
    }
  })
})

describe('the text of a timeout', () => {
  const timeoutOf = (timeout: unknown) =>
    judgeLoopExtensions([extension({ implementation: { ...command, timeout } })])

  it('accepts a number of any length in every field of the duration', async () => {
    for (const timeout of [
      'P10Y',
      'P12M',
      'P10W',
      'P10D',
      'P10Y12M10W10D',
      'PT10H',
      'PT12M',
      'PT10S',
      'PT10H12M10S',
      'PT0.25S',
      'PT1.125S',
      'P10Y12M10W10DT10H12M10.125S',
    ]) {
      expect(await timeoutOf(timeout), timeout).toMatchObject({ kind: 'accepted' })
    }
  })

  it('refuses a text that has something before or after the duration', async () => {
    for (const timeout of ['xP1D', ' P1D', 'P1D ', 'P1Dx', 'P1D\n', 'P1.5D', 'PT1.S', 'PT.5S']) {
      expect(await timeoutOf(timeout), JSON.stringify(timeout)).toStrictEqual({
        kind: 'refused',
        reason: 'malformed',
        index: 0,
      })
    }
  })
})

describe('a declaration a package publishes on its own', () => {
  it('may name a point a loop declares; a definition may not', async () => {
    const atPoint = extension({ position: 'careful.review' })
    expect(await judgeExtensionDeclaration(atPoint)).toMatchObject({
      kind: 'accepted',
      value: { position: 'careful.review' },
    })
    expect(await judgeExtensionDeclaration(extension())).toMatchObject({ kind: 'accepted' })
    expect(await judgeLoopExtensions([atPoint])).toMatchObject({ reason: 'unknown-position' })
  })

  it.each([
    ['a point name with capitals', 'careful.Review'],
    ['three parts', 'careful.review.more'],
    ['no loop', '.review'],
  ])('refuses %s', async (_, position) => {
    expect(await judgeExtensionDeclaration(extension({ position }))).toMatchObject({
      kind: 'refused',
      reason: 'unknown-position',
    })
  })

  it('refuses a dimension at a loop point', async () => {
    const dimension = { scope: 'each' }
    expect(
      await judgeExtensionDeclaration(extension({ position: 'careful.review', dimension })),
    ).toMatchObject({ kind: 'refused', reason: 'dimension-not-allowed' })
  })
})

describe('the object a loop hands a point', () => {
  const review: LoopPointDeclaration = {
    name: 'review',
    side: 'before',
    shape: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    allows: ['veto'],
    rewritable: [],
  }

  it('fits the shape the point declares, or says where it does not', async () => {
    expect(await pointObjectProblem(review, { text: 'draft' })).toBeNull()
    expect(await pointObjectProblem(review, { text: 3 })).toContain('/text')
    expect(await pointObjectProblem(review, {})).toContain('does not fit')
    expect(await pointObjectProblem(review, ['draft'])).toBe('the object is not a JSON object')
  })
})

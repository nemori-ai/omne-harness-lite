import { misfit, shapeProblem, type Shape } from '@omne-harness/shape'
import { describe, expect, it } from 'vitest'
import {
  createCategoryPoint,
  isReadBody,
  readBodyText,
  type JsonLimits,
  type JsonValue,
} from '@omne-harness/assets'
import {
  agentBodyContract,
  agentDefinitionCategoryDisplay,
  judgeAgentDefinition,
} from '@omne-harness/agent-contract'

const limits: JsonLimits = {
  maxBytes: 10_000,
  maxDepth: 10,
  maxItems: 100,
  maxMembers: 100,
  maxStringLength: 100,
  maxNumberLength: 100,
}

function document(text: string): JsonValue {
  const read = readBodyText(text, limits)
  if (read.kind !== 'ok') throw new Error(read.kind)
  return read.value
}

const STANDING = { type: 'non-master', summary: 'Reviews a change against its spec.' }

/** A body with the type and the summary every definition carries, unless the content states them. */
function bodyOf(content: object, standing: object = STANDING): JsonValue {
  return document(JSON.stringify({ ...standing, ...content }))
}

const ref = (category: string, name: string, resident?: unknown) =>
  resident === undefined
    ? { capability: { category, name } }
    : { capability: { category, name }, resident }

const legal = {
  name: 'reviewer',
  references: [ref('skill', 'review', true), ref('tool', 'read_file')],
  attributes: [{ item: 'model' }, { item: 'first_token_wait_limit' }],
}

type Row = {
  readonly label: string
  readonly content: Record<string, unknown>
  readonly rejected?: string
  readonly definitionReason?: string
}

const rows: readonly Row[] = [
  { label: 'legal full body', content: legal },
  {
    label: 'a default model, what it inherits and the parts a call leaves out',
    content: {
      ...legal,
      defaultModel: { name: 'a/model' },
      inherit: { from: 'official', categories: ['tool'] },
      instructions: [{ id: 'instructions', text: '# Role', notInCalls: ['Role'] }],
    },
  },
  {
    label: 'a default model without a name',
    content: { ...legal, defaultModel: { name: '' } },
    rejected: 'invalid-default-model',
    definitionReason: 'malformed',
  },
  {
    label: 'a loop extension it goes through',
    content: {
      ...legal,
      extensions: [
        {
          name: 'keeps',
          position: 'before_action',
          power: 'veto',
          implementation: { kind: 'builtin', builtinName: 'keeps' },
        },
      ],
    },
  },
  {
    label: 'a loop extension that names no implementation',
    content: {
      ...legal,
      extensions: [{ name: 'keeps', position: 'before_action', power: 'veto' }],
    },
    rejected: 'invalid-extensions',
    definitionReason: 'malformed',
  },
  {
    label: 'an inheritance from a layer none can be taken from',
    content: { ...legal, inherit: { from: 'workspace', categories: ['tool'] } },
    rejected: 'invalid-inherit',
    definitionReason: 'malformed',
  },
  {
    label: 'a part a call leaves out that the text does not have',
    content: {
      ...legal,
      instructions: [{ id: 'instructions', text: '# Role', notInCalls: ['Safety'] }],
    },
    rejected: 'invalid-instructions',
    definitionReason: 'malformed',
  },
  {
    label: 'a default loop and the loops it allows',
    content: { ...legal, defaultLoop: 'careful', allowedLoops: ['careful', 'default'] },
  },
  { label: 'a default loop with no scope written', content: { ...legal, defaultLoop: 'careful' } },
  {
    label: 'a scope that lists the official loop, with no default written',
    content: { ...legal, allowedLoops: ['default', 'careful'] },
  },
  {
    label: 'a default loop that is not a loop name',
    content: { ...legal, defaultLoop: 'not a name' },
    rejected: 'invalid-loops',
  },
  {
    label: 'a default loop that is not text',
    content: { ...legal, defaultLoop: 7 },
    rejected: 'invalid-loops',
  },
  {
    label: 'allowed loops that are not a list',
    content: { ...legal, allowedLoops: 'careful' },
    rejected: 'invalid-loops',
  },
  {
    label: 'an allowed loop that is not a loop name',
    content: { ...legal, defaultLoop: 'careful', allowedLoops: ['careful', ''] },
    rejected: 'invalid-loops',
  },
  {
    label: 'an allowed loop written twice',
    content: { ...legal, defaultLoop: 'careful', allowedLoops: ['careful', 'careful'] },
    rejected: 'invalid-loops',
  },
  {
    label: 'a scope that allows no loop',
    content: { ...legal, allowedLoops: [] },
    rejected: 'invalid-loops',
  },
  {
    label: 'a default loop the written scope does not allow',
    content: { ...legal, defaultLoop: 'careful', allowedLoops: ['other'] },
    rejected: 'invalid-loops',
  },
  {
    label: 'a scope that leaves out the official loop, with no default written',
    content: { ...legal, allowedLoops: ['careful'] },
    rejected: 'invalid-loops',
  },
  {
    label: 'permission upper bound',
    content: {
      ...legal,
      permissionBounds: [
        { capabilityId: 'Shell', enforcementKey: 'tool.invoke', allowedSet: ['ask'] },
      ],
    },
  },
  {
    label: 'duplicate permission values',
    content: {
      ...legal,
      permissionBounds: [
        { capabilityId: 'Shell', enforcementKey: 'tool.invoke', allowedSet: ['ask', 'ask'] },
      ],
    },
    rejected: 'invalid-permission-bounds',
  },
  { label: 'legal minimal body', content: { name: 'a', references: [], attributes: [] } },
  {
    label: 'resident false',
    content: { name: 'a', references: [ref('skill', 's', false)], attributes: [] },
  },
  {
    label: 'ordered instructions',
    content: {
      ...legal,
      instructions: [
        { id: 'role', text: 'A' },
        { id: 'tools', text: 'B' },
      ],
    },
  },
  {
    label: 'empty instructions',
    content: { ...legal, instructions: [] },
    rejected: 'invalid-instructions',
  },
  {
    label: 'repeated instruction id',
    content: {
      ...legal,
      instructions: [
        { id: 'role', text: 'A' },
        { id: 'role', text: 'B' },
      ],
    },
    rejected: 'invalid-instructions',
  },
  {
    label: 'instruction with an unknown key',
    content: { ...legal, instructions: [{ id: 'role', text: 'A', order: 1 }] },
    rejected: 'unknown-field',
  },
  { label: 'the type master', content: { ...legal, type: 'master' } },
  {
    label: 'a type outside the two',
    content: { ...legal, type: 'lead' },
    rejected: 'invalid-type',
  },
  { label: 'a type that is not text', content: { ...legal, type: 7 }, rejected: 'invalid-type' },
  {
    label: 'a summary that says nothing',
    content: { ...legal, summary: ' ' },
    rejected: 'invalid-summary',
  },
  {
    label: 'a summary that is not text',
    content: { ...legal, summary: 7 },
    rejected: 'invalid-summary',
  },
  {
    label: 'missing name',
    content: { references: [], attributes: [] },
    rejected: 'incomplete-reference',
  },
  {
    label: 'empty name',
    content: { name: '', references: [], attributes: [] },
    rejected: 'incomplete-reference',
  },
  {
    label: 'non-string name',
    content: { name: 7, references: [], attributes: [] },
    rejected: 'incomplete-reference',
  },
  {
    label: 'stated version',
    content: { name: 'a', version: 'v2', references: [], attributes: [] },
    rejected: 'unknown-field',
  },
  {
    label: 'references missing',
    content: { name: 'a', attributes: [] },
    rejected: 'incomplete-reference',
  },
  {
    label: 'references null',
    content: { name: 'a', references: null, attributes: [] },
    rejected: 'incomplete-reference',
  },
  {
    label: 'references an object',
    content: { name: 'a', references: ref('skill', 's'), attributes: [] },
    rejected: 'incomplete-reference',
  },
  {
    label: 'reference element is not an object',
    content: { name: 'a', references: ['skill/s'], attributes: [] },
    rejected: 'incomplete-reference',
  },
  {
    label: 'capability missing',
    content: { name: 'a', references: [{ resident: true }], attributes: [] },
    rejected: 'incomplete-reference',
  },
  {
    label: 'capability name missing',
    content: { name: 'a', references: [{ capability: { category: 'skill' } }], attributes: [] },
    rejected: 'incomplete-reference',
  },
  {
    label: 'capability category empty',
    content: { name: 'a', references: [ref('', 's')], attributes: [] },
    rejected: 'incomplete-reference',
  },
  {
    label: 'capability name not a string',
    content: {
      name: 'a',
      references: [{ capability: { category: 'skill', name: 1 } }],
      attributes: [],
    },
    rejected: 'incomplete-reference',
  },
  {
    label: 'duplicate capability',
    content: {
      name: 'a',
      references: [ref('skill', 's'), ref('tool', 't'), ref('skill', 's', true)],
      attributes: [],
    },
    rejected: 'duplicate-capability',
    definitionReason: 'duplicate-capability',
  },
  {
    label: 'same name in another category',
    content: { name: 'a', references: [ref('skill', 's'), ref('tool', 's')], attributes: [] },
  },
  {
    label: 'resident is a string',
    content: { name: 'a', references: [ref('skill', 's', 'yes')], attributes: [] },
    rejected: 'invalid-resident',
  },
  {
    label: 'resident is null',
    content: { name: 'a', references: [ref('skill', 's', null)], attributes: [] },
    rejected: 'invalid-resident',
  },
  {
    label: 'optional is written, true and false',
    content: {
      name: 'a',
      references: [
        { ...ref('tool', 't', true), optional: true },
        { ...ref('skill', 's'), optional: false },
      ],
      attributes: [],
    },
  },
  {
    label: 'optional is a string',
    content: { name: 'a', references: [{ ...ref('tool', 't'), optional: 'yes' }], attributes: [] },
    rejected: 'invalid-optional',
  },
  {
    label: 'attributes missing',
    content: { name: 'a', references: [] },
    rejected: 'unknown-attribute',
  },
  {
    label: 'attributes null',
    content: { name: 'a', references: [], attributes: null },
    rejected: 'unknown-attribute',
  },
  {
    label: 'attributes an object',
    content: { name: 'a', references: [], attributes: { item: 'model' } },
    rejected: 'unknown-attribute',
  },
  {
    label: 'attribute element is a string',
    content: { name: 'a', references: [], attributes: ['model'] },
    rejected: 'unknown-attribute',
  },
  {
    label: 'attribute item missing',
    content: { name: 'a', references: [], attributes: [{}] },
    rejected: 'unknown-attribute',
  },
  {
    label: 'unknown attribute item',
    content: { name: 'a', references: [], attributes: [{ item: 'temperature' }] },
    rejected: 'unknown-attribute',
    definitionReason: 'unknown-attribute',
  },
  {
    label: 'attribute item not a string',
    content: { name: 'a', references: [], attributes: [{ item: 1 }] },
    rejected: 'unknown-attribute',
  },
  {
    label: 'duplicate attribute item',
    content: { name: 'a', references: [], attributes: [{ item: 'model' }, { item: 'model' }] },
    rejected: 'duplicate-attribute',
  },
  {
    label: 'unknown top-level key',
    content: { name: 'a', references: [], attributes: [], needs: [] },
    rejected: 'unknown-field',
  },
  {
    label: 'unknown key in a reference',
    content: {
      name: 'a',
      references: [{ capability: { category: 'skill', name: 's' }, pinned: true }],
      attributes: [],
    },
    rejected: 'unknown-field',
  },
  {
    label: 'unknown key in a capability',
    content: {
      name: 'a',
      references: [{ capability: { category: 'skill', name: 's', version: 'v1' } }],
      attributes: [],
    },
    rejected: 'unknown-field',
  },
  {
    label: 'unknown key in an attribute',
    content: { name: 'a', references: [], attributes: [{ item: 'model', value: 'x' }] },
    rejected: 'unknown-field',
  },
]

describe('agentBodyContract registration', () => {
  it('registers under the category name and is retrieved from the registry', () => {
    const registry = createCategoryPoint()
    const contract = agentBodyContract()
    registry.contribute({
      contract,
      display: agentDefinitionCategoryDisplay,
      point: 'agent.definitions',
    })
    const found = registry.lookup('AgentDefinition', null)
    expect(found).toBeDefined()
    expect(found?.category).toBe('AgentDefinition')
    expect(found?.judge).toBe(contract.judge)
    expect(found?.deriveDeclarations).toBe(contract.deriveDeclarations)
    expect(found?.references).toBe(contract.references)
    expect(registry.lookup('agent-definition', null)).toBeUndefined()
  })

  it('describes the body as a read JSON document without making it a checker', () => {
    const { schema } = agentBodyContract()
    expect(isReadBody(schema)).toBe(true)
    expect(schema).toMatchObject({ kind: 'object' })
    expect(agentBodyContract().judge(schema)).toEqual({
      ok: false,
      rejected: 'incomplete-reference',
    })
  })

  it('a second registration of the category makes it a conflict: no contract is given', () => {
    const registry = createCategoryPoint()
    registry.contribute({
      contract: agentBodyContract(),
      display: agentDefinitionCategoryDisplay,
      point: 'agent.definitions',
    })
    const withdraw = registry.contribute({
      contract: agentBodyContract(),
      display: agentDefinitionCategoryDisplay,
      point: 'agent.definitions',
    })
    expect(registry.lookup('AgentDefinition', null)).toBeUndefined()
    expect(registry.describe('AgentDefinition', null)).toMatchObject({ unusable: 'conflict' })
    withdraw()
    expect(registry.lookup('AgentDefinition', null)?.category).toBe('AgentDefinition')
  })
})

describe('judge agrees with judgeAgentDefinition', () => {
  it.each(rows)('$label', async ({ content, rejected, definitionReason }) => {
    const registry = createCategoryPoint()
    registry.contribute({
      contract: agentBodyContract(),
      display: agentDefinitionCategoryDisplay,
      point: 'agent.definitions',
    })
    const contract = registry.lookup('AgentDefinition', null)
    if (contract === undefined) throw new Error('contract missing')

    const bodyJudgment = contract.judge(bodyOf(content))
    const definitionJudgment = await judgeAgentDefinition({
      category: 'AgentDefinition',
      ...STANDING,
      ...content,
    })

    if (rejected === undefined) {
      expect(bodyJudgment).toEqual({ ok: true })
      expect(definitionJudgment.kind).toBe('accepted')
    } else {
      expect(bodyJudgment).toEqual({ ok: false, rejected })
      expect(definitionJudgment).toMatchObject({
        kind: 'refused',
        reason: definitionReason ?? 'malformed',
      })
    }
  })

  it('keeps the default loop and the loops it allows in the accepted definition, the list frozen', async () => {
    const judged = await judgeAgentDefinition({
      category: 'AgentDefinition',
      ...STANDING,
      ...legal,
      defaultLoop: 'careful',
      allowedLoops: ['careful', 'default'],
    })
    if (judged.kind !== 'accepted') throw new Error(`refused: ${judged.kind}`)
    expect(judged.value.defaultLoop).toBe('careful')
    expect(judged.value.allowedLoops).toEqual(['careful', 'default'])
    expect(Object.isFrozen(judged.value.allowedLoops)).toBe(true)
    const plain = await judgeAgentDefinition({ category: 'AgentDefinition', ...STANDING, ...legal })
    if (plain.kind !== 'accepted') throw new Error(`refused: ${plain.kind}`)
    expect(plain.value).not.toHaveProperty('defaultLoop')
    expect(plain.value).not.toHaveProperty('allowedLoops')
  })

  it('covers every refusal word of the table, and extraction throws exactly on refused rows', () => {
    const contract = agentBodyContract()
    const words = new Set(rows.flatMap(row => (row.rejected === undefined ? [] : [row.rejected])))
    expect([...words].sort()).toEqual(
      [
        'duplicate-attribute',
        'duplicate-capability',
        'incomplete-reference',
        'invalid-loops',
        'invalid-default-model',
        'invalid-extensions',
        'invalid-inherit',
        'invalid-instructions',
        'invalid-permission-bounds',
        'invalid-optional',
        'invalid-resident',
        'invalid-summary',
        'invalid-type',
        'unknown-attribute',
        'unknown-field',
      ].sort(),
    )
    for (const row of rows) {
      if (row.rejected === undefined)
        expect(() => contract.references(bodyOf(row.content))).not.toThrow()
      else expect(() => contract.references(bodyOf(row.content))).toThrow(TypeError)
    }
  })
})

describe('the type and the summary are members every body states', () => {
  const content = { name: 'reviewer', references: [], attributes: [] }

  it('refuses a body without a type, and a body without a summary', () => {
    const { judge } = agentBodyContract()
    expect(judge(bodyOf(content, { summary: STANDING.summary }))).toEqual({
      ok: false,
      rejected: 'invalid-type',
    })
    expect(judge(bodyOf(content, { type: STANDING.type }))).toEqual({
      ok: false,
      rejected: 'invalid-summary',
    })
  })

  it('names the two members in the schema of the category', () => {
    expect(JSON.stringify(agentBodyContract().schema)).toContain('master|non-master')
    expect(JSON.stringify(agentBodyContract().schema)).toContain('summary')
  })
})

describe('judge differences that come from the body entry', () => {
  const content = { name: 'reviewer', references: [], attributes: [] }

  it('compares the body name with the capability name given by the registry caller', () => {
    const { judge } = agentBodyContract()
    expect(judge(bodyOf(content), { capabilityName: 'reviewer' })).toEqual({ ok: true })
    expect(judge(bodyOf(content), { capabilityName: 'other' })).toEqual({
      ok: false,
      rejected: 'name-mismatch',
    })
  })

  it('refuses a `category` key because the registry key gives the category', async () => {
    const { judge } = agentBodyContract()
    expect(judge(bodyOf({ category: 'AgentDefinition', ...content }))).toEqual({
      ok: false,
      rejected: 'unknown-field',
    })
    const definition = await judgeAgentDefinition({
      category: 'AgentDefinition',
      type: 'master',
      summary: 'Works on what the person asks for.',
      ...content,
    })
    expect(definition.kind).toBe('accepted')
  })

  it('refuses values that are not read trees without throwing', () => {
    const { judge } = agentBodyContract()
    const refused = { ok: false, rejected: 'incomplete-reference' }
    const lookalike = {
      kind: 'object',
      entries: [{ key: 'name', value: { kind: 'string', value: 'a' } }],
    }
    expect(judge(lookalike)).toEqual(refused)
    expect(judge(content)).toEqual(refused)
    expect(judge(undefined)).toEqual(refused)
    expect(judge(null)).toEqual(refused)
    expect(judge(document('[]'))).toEqual(refused)
    expect(judge(document('"reviewer"'))).toEqual(refused)
  })

  it('returns a frozen refusal', () => {
    const verdict = agentBodyContract().judge(bodyOf({ references: [], attributes: [] }))
    expect(Object.isFrozen(verdict)).toBe(true)
  })
})

describe('a capability that does not name both of its parts', () => {
  const refused = { ok: false, rejected: 'incomplete-reference' }
  const bodyWith = (capability: unknown) =>
    bodyOf({ name: 'a', references: [{ capability }], attributes: [] })

  it('is an incomplete reference when the category is missing, when the name is, and when both are', () => {
    const { judge } = agentBodyContract()
    expect(judge(bodyWith({ name: 's' }))).toEqual(refused)
    expect(judge(bodyWith({ category: 'skill' }))).toEqual(refused)
    expect(judge(bodyWith({}))).toEqual(refused)
    expect(judge(bodyWith({ category: 'skill', name: 's' }))).toEqual({ ok: true })
  })

  it('is an incomplete reference when the capability is not an object', () => {
    const { judge } = agentBodyContract()
    for (const capability of [null, 'skill/s', 7, ['skill', 's']]) {
      expect(judge(bodyWith(capability)), JSON.stringify(capability)).toEqual(refused)
    }
  })

  it('is also an incomplete reference to the judgment of a whole definition, which calls it malformed', async () => {
    const definition = await judgeAgentDefinition({
      category: 'AgentDefinition',
      type: 'master',
      summary: 'Works on what the person asks for.',
      name: 'a',
      references: [{ capability: { name: 's' } }],
      attributes: [],
    })
    expect(definition).toEqual({ kind: 'refused', reason: 'malformed' })
  })
})

describe('references', () => {
  it('returns the capability identities in body order', () => {
    const ids = agentBodyContract().references(bodyOf(legal))
    expect(ids).toEqual([
      { category: 'skill', name: 'review' },
      { category: 'tool', name: 'read_file' },
    ])
  })

  it('returns an empty list when the body references nothing', () => {
    expect(
      agentBodyContract().references(bodyOf({ name: 'a', references: [], attributes: [] })),
    ).toEqual([])
  })

  it('keeps the order of the references rather than sorting them', () => {
    const ids = agentBodyContract().references(
      bodyOf({
        name: 'a',
        references: [ref('tool', 'z'), ref('skill', 'a'), ref('tool', 'b')],
        attributes: [],
      }),
    )
    expect(ids.map(id => `${id.category}/${id.name}`)).toEqual(['tool/z', 'skill/a', 'tool/b'])
  })

  it('throws TypeError with the refusal word when the body fails judgment', () => {
    const body = bodyOf({
      name: 'a',
      references: [ref('skill', 's'), ref('skill', 's')],
      attributes: [],
    })
    expect(() => agentBodyContract().references(body)).toThrow(TypeError)
    expect(() => agentBodyContract().references(body)).toThrow(/duplicate-capability/)
  })

  it('applies the capability name context before extracting', () => {
    const body = bodyOf({ name: 'a', references: [], attributes: [] })
    expect(() => agentBodyContract().references(body, { capabilityName: 'b' })).toThrow(
      /name-mismatch/,
    )
  })
})

describe('deriveDeclarations', () => {
  it('declares nothing for a body with an empty attribute list', () => {
    expect(
      agentBodyContract().deriveDeclarations(bodyOf({ name: 'a', references: [], attributes: [] })),
    ).toEqual({ entries: [] })
  })

  it('returns the attribute items in body order', () => {
    expect(agentBodyContract().deriveDeclarations(bodyOf(legal))).toEqual({
      entries: ['model', 'first_token_wait_limit'],
    })
    expect(
      agentBodyContract().deriveDeclarations(
        bodyOf({
          name: 'a',
          references: [],
          attributes: [{ item: 'post_first_token_stall_limit' }, { item: 'model' }],
        }),
      ),
    ).toEqual({ entries: ['post_first_token_stall_limit', 'model'] })
  })

  it('throws TypeError with the refusal word when the body fails judgment', () => {
    const body = bodyOf({
      name: 'a',
      references: [],
      attributes: [{ item: 'model' }, { item: 'model' }],
    })
    expect(() => agentBodyContract().deriveDeclarations(body)).toThrow(TypeError)
    expect(() => agentBodyContract().deriveDeclarations(body)).toThrow(/duplicate-attribute/)
  })
})

describe('Agent 定义这一类声明自己的正文长什么样', () => {
  const shape = agentBodyContract().shape

  it('带了形状，而且这份形状自己是合格的', () => {
    expect(shape).toBeDefined()
    expect(shapeProblem(shape as Shape)).toBeNull()
  })

  it('一份写得对的定义合这份形状', () => {
    expect(misfit(shape as Shape, { ...STANDING, ...legal })).toBeNull()
  })

  it('权限上界写错时，指到 permissionBounds 下的那一栏', () => {
    const wrong = {
      ...STANDING,
      ...legal,
      permissionBounds: [{ capabilityId: 'tool.Files', enforcementKey: 'run', allowedSet: 'read' }],
    }
    expect(misfit(shape as Shape, wrong)).toEqual({
      at: ['permissionBounds', 0, 'allowedSet'],
      given: 'the text "read"',
      allows: 'a list',
    })
  })

  it('多写一栏不合：形状说得出这一类收哪些名字', () => {
    expect(misfit(shape as Shape, { ...STANDING, ...legal, mystery: 1 })?.at).toEqual(['mystery'])
  })
})

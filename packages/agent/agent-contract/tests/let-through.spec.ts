import { describe, expect, it } from 'vitest'
import { readBodyText, type JsonValue } from '@omne-harness/assets'
import {
  LET_THROUGH_LIMIT,
  agentBodyContract,
  definitionSwitches,
  judgeAgentDefinition,
  judgeExtensionDeclaration,
  letThroughItemOf,
  namedExtensionsOf,
  programItemOf,
} from '@omne-harness/agent-contract'

const base = {
  name: 'packer',
  type: 'non-master',
  summary: 'Packs what it is given.',
  references: [] as object[],
  attributes: [],
}
const push = { capabilityId: 'Shell', enforcementKey: 'run', target: 'npm publish' }
const open = { capabilityId: 'WebFetch', enforcementKey: 'tool.invoke' }
const check = (name: string, extra: object = {}) => ({
  capability: { category: 'loop-extension', name },
  ...extra,
})

function bodyOf(extra: object): JsonValue {
  const body = readBodyText(JSON.stringify({ ...base, ...extra }), {
    maxBytes: 200_000,
    maxDepth: 20,
    maxItems: 1000,
    maxMembers: 200,
    maxStringLength: 10_000,
    maxNumberLength: 100,
  })
  if (body.kind !== 'ok') throw new Error(`Invalid test body: ${body.kind}`)
  return body.value
}
const switchesOf = (extra: object) => agentBodyContract().settings?.(bodyOf(extra))
const many = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ ...push, target: `target ${String(index)}` }))

describe('what a definition asks to do unasked', () => {
  it.each([
    ['not a list', push],
    ['null', null],
    ['an entry that is no object', ['Shell']],
    ['a list as an entry', [[]]],
    ['no gate', [{ capabilityId: 'Shell' }]],
    ['an empty ability', [{ ...open, capabilityId: '' }]],
    ['an empty target', [{ ...push, target: '' }]],
    ['a target that is no text', [{ ...push, target: 3 }]],
    ['a target above its bound', [{ ...push, target: '字'.repeat(342) }]],
    ['a field it has not', [{ ...push, version: '1' }]],
    ['the same request twice', [push, Object.fromEntries(Object.entries(push).toReversed())]],
    ['one above the limit', many(LET_THROUGH_LIMIT + 1)],
  ])('is refused at both entries: %s', async (_name, letThrough) => {
    expect(agentBodyContract().judge(bodyOf({ letThrough }))).toEqual({
      ok: false,
      rejected: 'invalid-let-through',
    })
    expect(
      await judgeAgentDefinition({ category: 'AgentDefinition', ...base, letThrough }),
    ).toMatchObject({ kind: 'refused', reason: 'malformed' })
  })

  it.each([
    ['none', []],
    ['one with a target and one without', [push, open]],
    ['one gate with two targets, and without any', [push, { ...push, target: 'ls' }, open]],
    ['a target at its bound', [{ ...push, target: `${'字'.repeat(341)}a` }]],
    ['the limit', many(LET_THROUGH_LIMIT)],
  ])('is taken whole and frozen: %s', async (_name, letThrough) => {
    expect(agentBodyContract().judge(bodyOf({ letThrough }))).toEqual({ ok: true })
    const judged = await judgeAgentDefinition({
      category: 'AgentDefinition',
      ...base,
      letThrough,
    })
    if (judged.kind !== 'accepted') throw new Error(judged.reason)
    expect(judged.value.letThrough).toEqual(letThrough)
    expect(Object.isFrozen(judged.value.letThrough)).toBe(true)
    expect(judged.value.letThrough?.every(each => Object.isFrozen(each))).toBe(true)
  })

  it('stays absent when it is not written', async () => {
    const judged = await judgeAgentDefinition({ category: 'AgentDefinition', ...base })
    if (judged.kind !== 'accepted') throw new Error(judged.reason)
    expect(judged.value).not.toHaveProperty('letThrough')
  })
})

describe('the switches of a definition', () => {
  it('are none when it asks for nothing and names no check', () => {
    expect(switchesOf({ references: [{ capability: { category: 'tool', name: 'Files' } }] })).toBe(
      null,
    )
    expect(switchesOf({ letThrough: [] })).toBe(null)
  })

  it('are closed, and only a person writes them: one for each request and each check it names', () => {
    const switches = switchesOf({
      letThrough: [push, open],
      references: [check('pack-check'), check('spare', { optional: true })],
    })
    expect(switches?.items.map(({ id }) => id)).toEqual([
      letThroughItemOf(push),
      letThroughItemOf(open),
      programItemOf('pack-check'),
      programItemOf('spare'),
    ])
    for (const item of switches?.items ?? []) {
      expect(item.default).toEqual({ kind: 'value', value: false })
      expect(item.presentation.byPerson).toBe(true)
    }
    const groups = new Set(switches?.groups.map(({ id }) => id))
    expect(switches?.items.every(({ groupId }) => groups.has(groupId))).toBe(true)
  })

  it('keep their names through a new version, whatever the order; another gate or target is another switch', () => {
    const ids = (letThrough: object[], summary = 'Packs.') =>
      switchesOf({ letThrough, summary })?.items.map(({ id }) => id)
    const before = ids([push, open])
    expect(ids([open, push], 'Packs better.')?.toSorted()).toEqual(before?.toSorted())
    const apart = [
      push,
      open,
      { ...push, target: 'npm' },
      { ...push, enforcementKey: 'program.run' },
      { ...push, capabilityId: 'RunCode' },
      { capabilityId: 'Shell', enforcementKey: 'run' },
    ]
    expect(new Set(apart.map(letThroughItemOf)).size).toBe(apart.length)
  })

  it('say a version that changes with what is asked and not with the rest', () => {
    const versionOf = (extra: object) => switchesOf(extra)?.version
    const one = versionOf({ letThrough: [push] })
    expect(versionOf({ letThrough: [push], summary: 'Other words.' })).toBe(one)
    expect(versionOf({ letThrough: [push, open] })).not.toBe(one)
  })

  it('name the agent and what is let through in the words a person reads', () => {
    const [item] = definitionSwitches({ name: 'packer', references: [], letThrough: [push] })!.items
    expect(item?.presentation.title).toContain('npm publish')
    expect(item?.presentation.description).toContain('packer')
  })
})

it('a declaration keeps that it runs only where it is named, and takes no other value of it', async () => {
  const declared = {
    name: 'gate',
    position: 'before_action',
    power: 'veto',
    implementation: { kind: 'builtin', builtinName: 'gate' },
  }
  expect(await judgeExtensionDeclaration({ ...declared, onlyWhereNamed: true })).toEqual({
    kind: 'accepted',
    value: { ...declared, onlyWhereNamed: true },
  })
  const plain = await judgeExtensionDeclaration(declared)
  expect(plain).toEqual({ kind: 'accepted', value: declared })
  expect((await judgeExtensionDeclaration({ ...declared, onlyWhereNamed: false })).kind).toBe(
    'refused',
  )
})

it('the checks a definition names are its references of that category, in the order it writes them', () => {
  const references = [
    check('second'),
    { capability: { category: 'tool', name: 'Files' } },
    check('first', { optional: true }),
  ]
  expect(namedExtensionsOf({ references }).map(({ capability }) => capability.name)).toEqual([
    'second',
    'first',
  ])
})

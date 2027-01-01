import { judgeAgentDefinition, type LoopExtensionDeclaration } from '@omne-harness/agent-contract'
import { describe, expect, it } from 'vitest'

const keeps = {
  name: 'keeps',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'keeps' },
} as const satisfies LoopExtensionDeclaration
const observes = {
  ...keeps,
  name: 'observes',
  position: 'after_action',
  dimension: { scope: 'each' },
  power: 'observe',
} as const satisfies LoopExtensionDeclaration

const definitionWith = (extensions: unknown) => ({
  name: 'mine',
  type: 'master',
  summary: 'Does anything.',
  references: [],
  attributes: [],
  extensions,
})
const command = { kind: 'command', interpreter: 'node', entry: 'a.js', timeout: 'PT1S' }

describe('the loop extensions a definition writes', () => {
  it('are kept in the order written; a definition without them has none', async () => {
    const category = 'AgentDefinition'
    const judged = await judgeAgentDefinition({ category, ...definitionWith([observes, keeps]) })
    expect(judged).toMatchObject({ kind: 'accepted', value: { extensions: [observes, keeps] } })
    const { extensions: _, ...without } = definitionWith([])
    const none = await judgeAgentDefinition({ category, ...without })
    expect(none.kind === 'accepted' && 'extensions' in none.value).toBe(false)
  })

  it.each([
    ['no list', keeps, 'extensions is not a list'],
    [
      'a point a loop declares',
      [{ ...keeps, position: 'default.batch_ready' }],
      'unknown-position',
    ],
    ['a command', [{ ...keeps, implementation: command }], 'built-in extensions only'],
    ['a field it does not know', [{ ...keeps, when: 'now' }], 'malformed'],
    ['no dimension where the point has one', [{ ...keeps, position: 'after_action' }], 'dimension'],
    [
      'an error policy above the power',
      [{ ...observes, onError: 'treat_as_veto' }],
      'error-policy',
    ],
    ['a name twice', [keeps, keeps], 'repeats an earlier name'],
    ['too many', Array.from({ length: 17 }, (_, n) => ({ ...keeps, name: `k${n}` })), 'more than'],
  ])('with %s the definition is refused', async (_, extensions, why) => {
    const written = definitionWith(extensions)
    const judged = await judgeAgentDefinition({ category: 'AgentDefinition', ...written })
    expect(judged).toMatchObject({ kind: 'refused', detail: expect.stringContaining(why) })
  })
})

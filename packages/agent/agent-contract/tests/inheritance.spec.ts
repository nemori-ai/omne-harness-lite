import { describe, expect, it } from 'vitest'
import {
  adoptedReferences,
  judgeAgentDefinition,
  type AssetReference,
  type CapabilityRef,
  type Inheritance,
} from '@omne-harness/agent-contract'

const base = {
  category: 'AgentDefinition',
  name: 'mine',
  type: 'master',
  summary: 'Does anything.',
  references: [],
  attributes: [],
}
const key = ({ category, name }: CapabilityRef) => `${category}/${name}`
const at = (text: string): CapabilityRef => {
  const [category = '', name = ''] = text.split('/')
  return { category, name }
}

describe('the references a definition stands for at one moment', () => {
  const NAMES = ['skill/a', 'skill/b', 'tool/a', 'tool/b', 'mcp/a']
  /** Every subset, in the order given. */
  const subsets = <T>(items: readonly T[]): T[][] =>
    items.reduce<T[][]>((all, item) => all.flatMap(one => [one, [...one, item]]), [[]])
  const inherits: (Inheritance | undefined)[] = [
    undefined,
    ...(['tool', 'skill'] as const).flatMap(category =>
      [undefined, true, false].map(resident => ({
        from: 'official' as const,
        categories: [category],
        ...(resident === undefined ? {} : { resident }),
      })),
    ),
    { from: 'official', categories: ['tool', 'skill'], resident: true },
    { from: 'tenant', categories: ['tool', 'skill', 'mcp'], resident: true },
  ]

  it('are what it names and all there is now of what it inherits, each once: every case of small lists', () => {
    const wrong: string[] = []
    let checked = 0
    for (const written of subsets(NAMES))
      for (const residents of [0, 1])
        for (const there of subsets(NAMES))
          for (const inherit of inherits) {
            const references: AssetReference[] = [...written].reverse().map(text => ({
              capability: at(text),
              ...(residents === 1 ? { resident: true } : {}),
            }))
            const official = [...there].reverse().map(at)
            const got = adoptedReferences({ references, ...(inherit && { inherit }) }, official)
            const taken = there.filter(text =>
              inherit?.categories.some(one => text.startsWith(`${one}/`)),
            )
            // Named first and as written; then the inherited by category, then by name.
            const names = [...references.map(each => key(each.capability)), ...[...taken].sort()]
            const expected = [...new Set(names)].map(
              text =>
                `${text}${(written.includes(text) && residents === 1) || (taken.includes(text) && inherit?.resident === true) ? '!' : ''}`,
            )
            const said = got.map(
              each => `${key(each.capability)}${each.resident === true ? '!' : ''}`,
            )
            if (JSON.stringify(said) !== JSON.stringify(expected))
              wrong.push(JSON.stringify({ written, residents, there, inherit, said, expected }))
            checked += 1
          }
    expect(wrong.slice(0, 3)).toEqual([])
    expect(checked).toBe(32 * 2 * 32 * inherits.length)
  })
})

describe('the order of what is inherited', () => {
  it('is that of category and name, whatever order the official layer gives', () => {
    const sorted = ['skill/a', 'skill/b', 'tool/a', 'tool/b', 'tool/c']
    const inherit: Inheritance = { from: 'official', categories: ['tool', 'skill'] }
    for (const turn of sorted.keys())
      for (const given of [sorted, sorted.toReversed()]) {
        const official = [...given.slice(turn), ...given.slice(0, turn)].map(at)
        const got = adoptedReferences({ references: [], inherit }, official)
        expect(got.map(each => key(each.capability))).toEqual(sorted)
      }
  })
})

describe('what a definition may write of its default model and of what it inherits', () => {
  it('keeps both as written', async () => {
    const written = {
      defaultModel: { name: 'openai/gpt-6-luna', reasoningEffort: 'high' },
      inherit: { from: 'official', categories: ['tool', 'skill'], resident: true },
    }
    expect(await judgeAgentDefinition({ ...base, ...written })).toMatchObject({
      kind: 'accepted',
      value: written,
    })
  })

  it.each([
    [
      { inherit: { from: 'workspace', categories: ['tool'] } },
      'inherit.from is "workspace"; it is one of official, tenant',
    ],
    [{ inherit: { from: 'official', categories: [] } }, 'inherit.categories names nothing'],
    [
      { inherit: { from: 'official', categories: ['Plugin'] } },
      'inherit.categories has "Plugin"; it is one of tool, skill, mcp',
    ],
    [
      { inherit: { from: 'official', categories: ['tool', 'tool'] } },
      'inherit.categories names tool twice',
    ],
    [
      { inherit: { from: 'official', categories: ['tool'], except: ['Shell'] } },
      'inherit has except, which is no field of it',
    ],
    [
      { inherit: { from: 'official', categories: ['tool'], resident: 'yes' } },
      'inherit.resident is not true or false',
    ],
    [{ inherit: 'official' }, 'inherit is not {from, categories, resident?}'],
    [{ defaultModel: 'openai/gpt-6-luna' }, 'defaultModel is not {name, reasoningEffort?}'],
    [{ defaultModel: { name: '' } }, 'defaultModel.name is missing or is not text'],
    [
      { defaultModel: { name: 'x', reasoningEffort: 3 } },
      'defaultModel.reasoningEffort is 3; it is one of low, medium, high, xhigh, max',
    ],
    [
      { defaultModel: { name: 'x', effort: 'high' } },
      'defaultModel has effort, which is no field of it',
    ],
  ])('refuses %j and says why', async (written, detail) => {
    expect(await judgeAgentDefinition({ ...base, ...written })).toEqual({
      kind: 'refused',
      reason: 'malformed',
      detail,
    })
  })
})

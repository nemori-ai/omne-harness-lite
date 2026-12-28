import { describe, expect, it } from 'vitest'
import { SettingDefinitionsSchema, settingsIdentity } from '@omne-harness/settings'
import {
  categoryGateIdentity,
  categoryGateRelease,
  categoryGateTemplatesSchema,
  gateOfItem,
  gatedCategoryContract,
  gatedSettings,
  storedCategoryGateRelease,
  storedCategoryGateTemplate,
  templateNamed,
  type CategoryGateTemplate,
} from '../../src/entry/category-gates.ts'
import { resolvePermissionInterpretation } from '../../src/rows/governance/permission-interpretation.ts'

const TEMPLATE: CategoryGateTemplate = {
  category: 'probe',
  ownerId: 'test.probe-gates',
  gates: [
    {
      id: 'invoke',
      title: '调用',
      description: '{name} 的每个动作都按这一项放行。',
      default: 'ask',
    },
  ],
}
const OWN = SettingDefinitionsSchema.parse({
  providerId: 'probe',
  definitionId: 'preferences',
  version: '1',
  groups: [{ id: 'general', parentId: null, title: '常用', description: '设置', order: 0 }],
  items: [
    {
      id: 'region',
      groupId: 'general',
      category: 'preference',
      presentation: {
        title: '区域',
        description: '请求发到哪个区域',
        impact: '下一次读取时生效',
        clear: '回到缺省',
        adoption: 'next-read',
      },
      valueSchema: { type: 'string' },
      default: { kind: 'value', value: 'east' },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
})
const publication = (name: string, version = '1') => ({
  assetRef: `asset-${name}`,
  category: 'probe',
  name,
  version,
  source: 'tenant',
  bodyDigest: 'a'.repeat(64),
})

describe('the settings of a gated category', () => {
  it('carry the own items and one governance item for each gate, under the identity of the capability', () => {
    const settings = gatedSettings(TEMPLATE, 'alpha', OWN)
    expect([settings.providerId, settings.definitionId]).toEqual([
      'test.probe-gates',
      'probe.alpha',
    ])
    expect(settings.items.map(item => [item.id, item.category])).toEqual([
      ['region', 'preference'],
      ['invoke', 'governance'],
    ])
    expect(settings.items[1]?.default).toEqual({
      kind: 'value',
      value: { pick: 'ask', allowedSet: null },
    })
  })

  it('are the same bytes for the same input, and another version when the own settings mean something else', () => {
    expect(gatedSettings(TEMPLATE, 'alpha', OWN)).toEqual(gatedSettings(TEMPLATE, 'alpha', OWN))
    expect(gatedSettings(TEMPLATE, 'alpha', null).version).not.toBe(
      gatedSettings(TEMPLATE, 'alpha', OWN).version,
    )
    const region = { ...OWN.items[0]!, default: { kind: 'value' as const, value: 'west' } }
    expect(gatedSettings(TEMPLATE, 'alpha', { ...OWN, items: [region] }).version).not.toBe(
      gatedSettings(TEMPLATE, 'alpha', OWN).version,
    )
  })

  it('keep their version and meaning when only the wording changes', () => {
    const reworded = {
      ...TEMPLATE,
      gates: [
        { ...TEMPLATE.gates[0]!, title: '调用它的工具', description: '用 {name} 之前问你。' },
      ],
    }
    const before = gatedSettings(TEMPLATE, 'alpha', OWN)
    const after = gatedSettings(reworded, 'alpha', { ...OWN, version: 'relabelled' })
    expect(after.items.map(item => item.presentation.title)).toEqual(['区域', '调用它的工具'])
    expect(after.items[1]?.presentation.description).toBe('用 alpha 之前问你。')
    expect(after.version).toBe(before.version)
    expect(settingsIdentity(after)).toEqual(settingsIdentity(before))
    expect(categoryGateIdentity(reworded)).toEqual(categoryGateIdentity(TEMPLATE))
    const asked = { ...TEMPLATE, gates: [{ ...TEMPLATE.gates[0]!, default: 'deny' as const }] }
    expect(gatedSettings(asked, 'alpha', OWN).version).not.toBe(before.version)
    expect(categoryGateIdentity(asked)).not.toEqual(categoryGateIdentity(TEMPLATE))
  })

  it('come from the wrapped contract, which refuses a template of another category', () => {
    const contract = {
      category: 'probe',
      schema: { kind: 'object' as const, entries: [] },
      judge: () => ({ ok: true as const }),
      deriveDeclarations: () => ({ entries: [] }),
      references: () => [],
      settings: () => OWN,
    }
    const gated = gatedCategoryContract(contract, TEMPLATE)
    expect(
      gated.settings?.({ kind: 'null' }, { capabilityName: 'alpha', definition: '1' }),
    ).toEqual(gatedSettings(TEMPLATE, 'alpha', OWN))
    expect(() => gatedCategoryContract({ ...contract, category: 'other' }, TEMPLATE)).toThrow()
  })
})

describe('the declaration of one held capability of a gated category', () => {
  it('names the capability and the gate, and its interpretation resolves', () => {
    const release = categoryGateRelease({
      template: TEMPLATE,
      publication: publication('alpha'),
      settings: gatedSettings(TEMPLATE, 'alpha', OWN),
    })
    expect(release?.declaration.reference).toMatchObject({
      ownerId: 'test.probe-gates',
      definitionId: 'probe.alpha',
    })
    expect(release?.declaration.enforcementBindings).toMatchObject([
      { capabilityId: 'probe.alpha', enforcementKey: 'probe.invoke', action: 'invoke' },
    ])
    expect(release?.declaration.origin).toEqual({
      kind: 'asset',
      assetId: 'asset-alpha',
      releaseRef: 'asset-alpha/1',
    })
    const [interpretation] = release?.interpretations ?? []
    expect(
      resolvePermissionInterpretation(interpretation, release!.declaration.enforcementBindings[0]!)
        .kind,
    ).toBe('supported')
  })

  it('is the same for the same facts and another version for another publication or settings', () => {
    const settings = gatedSettings(TEMPLATE, 'alpha', OWN)
    const one = categoryGateRelease({
      template: TEMPLATE,
      publication: publication('alpha'),
      settings,
    })
    expect(
      categoryGateRelease({ template: TEMPLATE, publication: publication('alpha'), settings }),
    ).toEqual(one)
    const next = categoryGateRelease({
      template: TEMPLATE,
      publication: publication('alpha', '2'),
      settings,
    })
    expect(next?.declaration.reference.version).not.toBe(one?.declaration.reference.version)
    const bare = categoryGateRelease({
      template: TEMPLATE,
      publication: publication('alpha'),
      settings: gatedSettings(TEMPLATE, 'alpha', null),
    })
    expect(bare?.declaration.reference.version).not.toBe(one?.declaration.reference.version)
  })

  it('keeps two capabilities of one category apart', () => {
    const of = (name: string) =>
      categoryGateRelease({
        template: TEMPLATE,
        publication: publication(name),
        settings: gatedSettings(TEMPLATE, name, OWN),
      })
    expect(of('alpha')?.declaration.enforcementBindings[0]?.capabilityId).toBe('probe.alpha')
    expect(of('beta')?.declaration.enforcementBindings[0]?.capabilityId).toBe('probe.beta')
    expect(of('alpha')?.declaration.settings[0]?.definitionId).not.toBe(
      of('beta')?.declaration.settings[0]?.definitionId,
    )
  })

  it.each([
    ['settings without the gate item', OWN],
    ['settings of another capability', gatedSettings(TEMPLATE, 'beta', OWN)],
    [
      'a gate item that is not the projected one',
      (() => {
        const settings = gatedSettings(TEMPLATE, 'alpha', OWN)
        return {
          ...settings,
          items: settings.items.map(item =>
            item.id === 'invoke'
              ? { ...item, default: { kind: 'value', value: { pick: 'auto', allowedSet: null } } }
              : item,
          ),
        }
      })(),
    ],
  ])('has no declaration for %s', (_name, settings) => {
    expect(
      categoryGateRelease({
        template: TEMPLATE,
        publication: publication('alpha'),
        settings: SettingDefinitionsSchema.parse(settings),
      }),
    ).toBeUndefined()
  })

  it('is found again from the stored settings alone, with the template the category named', () => {
    const settings = gatedSettings(TEMPLATE, 'alpha', OWN)
    const stored = {
      ...TEMPLATE,
      gates: [{ ...TEMPLATE.gates[0]!, description: 'alpha 的每个动作都按这一项放行。' }],
    }
    expect(storedCategoryGateTemplate(publication('alpha'), settings)).toEqual(stored)
    expect(categoryGateIdentity(stored)).toEqual(categoryGateIdentity(TEMPLATE))
    expect(storedCategoryGateRelease(publication('alpha'), settings)).toEqual({
      template: stored,
      release: categoryGateRelease({
        template: stored,
        publication: publication('alpha'),
        settings,
      }),
    })
    expect(storedCategoryGateRelease(publication('alpha'), OWN)).toBeUndefined()
  })

  it('is found again from settings stored with older words for the values and the effect', () => {
    const settings = gatedSettings(TEMPLATE, 'alpha', OWN)
    const older = {
      ...settings,
      items: settings.items.map(item =>
        item.category !== 'governance'
          ? item
          : {
              ...item,
              presentation: {
                ...item.presentation,
                impact: '旧的效果',
                enumLabels: item.presentation.enumLabels?.map(label => ({
                  ...label,
                  description: `旧的${String(label.value)}`,
                })),
              },
            },
      ),
    }
    const found = storedCategoryGateRelease(publication('alpha'), older)
    expect(found?.release.declaration.permissions.map(p => [p.approvalEffect, p.values])).toEqual([
      [
        '旧的效果',
        [
          { id: 'deny', title: '不允许', description: '旧的deny', permitsOperation: false },
          { id: 'ask', title: '询问', description: '旧的ask', permitsOperation: true },
          { id: 'auto', title: '自动', description: '旧的auto', permitsOperation: true },
        ],
      ],
    ])
  })

  it('has no declaration for a publication of another category', () => {
    expect(
      categoryGateRelease({
        template: TEMPLATE,
        publication: { ...publication('alpha'), category: 'other' },
        settings: gatedSettings(TEMPLATE, 'alpha', OWN),
      }),
    ).toBeUndefined()
  })
})

describe('a gate nobody is asked at', () => {
  const standing = {
    id: 'use-models',
    title: '用你启用的模型',
    description: '{name} 用你的模型。',
    default: 'deny' as const,
    standing: true as const,
  }
  const NAMED = { ...TEMPLATE, declared: { default: 'ask' as const } }
  const template = { ...TEMPLATE, gates: [...TEMPLATE.gates, standing] }

  it('is allowed or not, never asked, and is found again as such from what was stored', () => {
    const settings = gatedSettings(template, 'alpha', null)
    const item = settings.items.find(({ id }) => id === 'use-models')
    expect(item?.default).toEqual({ kind: 'value', value: { pick: 'deny', allowedSet: null } })
    expect(item?.presentation.enumLabels?.map(({ value, title }) => [value, title])).toEqual([
      ['deny', '不允许'],
      ['auto', '允许'],
    ])
    const found = storedCategoryGateRelease(publication('alpha'), settings)
    expect(found?.template.gates[1]).toEqual({ ...standing, description: 'alpha 用你的模型。' })
    expect(found?.release.declaration.permissions[1]?.values.map(({ id }) => id)).toEqual([
      'deny',
      'auto',
    ])
  })

  it('is one the category names when it starts as not allowed, and no gate that starts wider is', () => {
    const named = new Map([[NAMED.category, NAMED]])
    expect(templateNamed(named, template)).toBe(true)
    const wide = {
      ...template,
      gates: [...TEMPLATE.gates, { ...standing, default: 'auto' as const }],
    }
    expect(templateNamed(named, wide)).toBe(false)
    const { standing: _standing, ...asked } = standing
    expect(templateNamed(named, { ...template, gates: [...TEMPLATE.gates, asked] })).toBe(false)
  })
})

describe('the templates an assembly names', () => {
  it('are one for each category and owner', () => {
    expect(categoryGateTemplatesSchema.safeParse([TEMPLATE]).success).toBe(true)
    expect(categoryGateTemplatesSchema.safeParse([TEMPLATE, TEMPLATE]).success).toBe(false)
    expect(
      categoryGateTemplatesSchema.safeParse([TEMPLATE, { ...TEMPLATE, category: 'other' }]).success,
    ).toBe(false)
  })

  it('take the default of the gates a capability declares for itself as deny, ask or auto alone', () => {
    const parsed = (declared: unknown) =>
      categoryGateTemplatesSchema.safeParse([{ ...TEMPLATE, declared }]).success
    expect(['deny', 'ask', 'auto'].map(value => parsed({ default: value }))).toEqual([
      true,
      true,
      true,
    ])
    expect(
      [{ default: 'allow' }, { default: '' }, {}, { default: 'ask', more: 1 }].map(parsed),
    ).toEqual([false, false, false, false])
  })
})

describe('a capability that carries the gates of its members', () => {
  const CARRIER: CategoryGateTemplate = {
    category: 'bundle',
    ownerId: 'test.bundle-gates',
    gates: [{ id: 'invoke', title: '调用工具', description: '{name} 的工具。', default: 'ask' }],
  }
  const named = new Map([TEMPLATE, CARRIER].map(template => [template.category, template]))
  const member = (id: string, pick: 'deny' | 'ask' | 'auto' = 'ask') => ({
    id,
    title: 'mail：调用',
    description: 'mail 的每个动作都按这一项放行。',
    default: pick,
  })
  const carrying = (...more: ReturnType<typeof member>[]): CategoryGateTemplate => ({
    ...CARRIER,
    gates: [...CARRIER.gates, ...more],
  })
  const body = { kind: 'object', entries: [] } as never

  it('declares one more gate for each the wrapper is given for the body, after the gates of its own category, and is found again from what was stored', async () => {
    const contract = gatedCategoryContract(
      { category: 'bundle', judge: async () => ({ ok: true }) } as never,
      CARRIER,
      async () => [member('probe-mail-invoke'), member('probe-docs-invoke', 'deny')],
    )
    const settings = await contract.settings?.(body, { capabilityName: 'platform' })
    expect(settings?.items.map(item => [item.id, item.category, item.presentation.title])).toEqual([
      ['invoke', 'governance', '调用工具'],
      ['probe-mail-invoke', 'governance', 'mail：调用'],
      ['probe-docs-invoke', 'governance', 'mail：调用'],
    ])
    const stored = storedCategoryGateRelease(
      { ...publication('platform'), category: 'bundle' },
      settings!,
    )
    expect(stored?.template.gates.map(gate => [gate.id, gate.default])).toEqual([
      ['invoke', 'ask'],
      ['probe-mail-invoke', 'ask'],
      ['probe-docs-invoke', 'deny'],
    ])
    expect(
      stored?.release.declaration.enforcementBindings.map(binding => binding.enforcementKey),
    ).toEqual(['bundle.invoke', 'bundle.probe-mail-invoke', 'bundle.probe-docs-invoke'])
    // More gates than a template once held: a plugin is given no bound on what it brings.
    const many = Array.from({ length: 40 }, (_, index) => member(`probe-m${String(index)}-invoke`))
    const wide = await gatedCategoryContract(
      { category: 'bundle', judge: async () => ({ ok: true }) } as never,
      CARRIER,
      () => many,
    ).settings?.(body, { capabilityName: 'platform' })
    expect(
      storedCategoryGateRelease({ ...publication('platform'), category: 'bundle' }, wide!)?.release
        .declaration.enforcementBindings,
    ).toHaveLength(41)
  })

  it('a gate the body puts under a ceiling offers no value wider than asking, also when it is the gate of the template, and is found again so from what was stored', async () => {
    const contract = gatedCategoryContract(
      { category: 'bundle', judge: async () => ({ ok: true }) } as never,
      CARRIER,
      () => [
        { ...member('probe-mail-invoke'), ceiling: 'ask' },
        member('probe-docs-invoke'),
        { ...CARRIER.gates[0]!, title: '下单', ceiling: 'ask' },
      ],
    )
    const settings = await contract.settings?.(body, { capabilityName: 'platform' })
    const offered = settings?.items.map(item => [
      item.id,
      item.presentation.title,
      item.presentation.enumLabels?.map(label => label.value),
    ])
    expect(offered).toEqual([
      ['invoke', '下单', ['deny', 'ask']],
      ['probe-mail-invoke', 'mail：调用', ['deny', 'ask']],
      ['probe-docs-invoke', 'mail：调用', ['deny', 'ask', 'auto']],
    ])
    const stored = storedCategoryGateRelease(
      { ...publication('platform'), category: 'bundle' },
      settings!,
    )
    expect(stored?.template.gates.map(gate => gate.ceiling)).toEqual(['ask', 'ask', undefined])
    // The bound is read from what the value takes, not from how it is shown; a value that is no gate's is no gate.
    const [first] = settings!.items
    const { enumLabels: _shown, ...presentation } = first!.presentation
    const read = (item: object) => gateOfItem('invoke', 'x', { ...first!, ...item } as never)
    expect(read({ presentation })?.ceiling).toBe('ask')
    expect(read({ valueSchema: { type: 'string' } })).toBeUndefined()
    expect(templateNamed(named, { ...stored!.template })).toBe(true)
  })

  it('is named by the assembly when its own gates are the template of its category and every further gate is a gate another named category has, by its id and its default', () => {
    expect(templateNamed(named, CARRIER)).toBe(true)
    expect(templateNamed(named, carrying(member('probe-mail-invoke')))).toBe(true)
    expect(
      templateNamed(named, carrying(member('probe-mail-invoke'), member('probe-team-mail-invoke'))),
    ).toBe(true)
    const refused: readonly CategoryGateTemplate[] = [
      carrying(member('probe-mail-invoke', 'auto')),
      carrying(member('probe-mail-write')),
      carrying(member('other-mail-invoke')),
      carrying(member('probe--invoke')),
      carrying(member('probe-invoke')),
      carrying(member('bundle-mail-invoke')),
      { ...carrying(member('probe-mail-invoke')), ownerId: 'someone.else' },
      { ...carrying(member('probe-mail-invoke')), gates: [member('probe-mail-invoke')] },
      { ...CARRIER, gates: [{ ...CARRIER.gates[0]!, default: 'auto' }] },
      { ...TEMPLATE, category: 'unnamed' },
    ]
    expect(refused.map(template => templateNamed(named, template))).toEqual(
      refused.map(() => false),
    )
  })

  it('is named with the default for one that only reads where the assembly gives one, and with no other', () => {
    const [invoke] = CARRIER.gates
    const reading = new Map([
      [CARRIER.category, { ...CARRIER, gates: [{ ...invoke!, readingDefault: 'auto' as const }] }],
    ])
    const having = (pick: 'ask' | 'auto' | 'deny') => ({
      ...CARRIER,
      gates: [{ ...invoke!, default: pick }],
    })
    expect(templateNamed(reading, having('auto'))).toBe(true)
    expect(templateNamed(reading, having('ask'))).toBe(true)
    expect(templateNamed(reading, having('deny'))).toBe(false)
    expect(templateNamed(named, having('auto'))).toBe(false)
  })

  it('is named with a gate an asset declares for itself only when its category says assets may, and with the default the category gives', () => {
    const declaring = new Map([
      [TEMPLATE.category, TEMPLATE],
      [CARRIER.category, { ...CARRIER, declared: { default: 'ask' as const } }],
    ])
    const send = {
      id: 'send',
      title: '发通知',
      description: '发通知的工具。',
      default: 'ask' as const,
    }
    expect(templateNamed(declaring, carrying(send))).toBe(true)
    expect(templateNamed(declaring, carrying(member('probe-mail-invoke'), send))).toBe(true)
    expect(templateNamed(declaring, carrying({ ...send, default: 'auto' }))).toBe(false)
    expect(templateNamed(named, carrying(send))).toBe(false)
    // What was stored carries no word of declared: the assembly's template says it, not the stored copy.
    const stored = storedCategoryGateTemplate(
      { ...publication('platform'), category: 'bundle' },
      gatedSettings(carrying(send), 'platform', null),
    )
    expect(stored?.gates.map(gate => [gate.id, gate.default])).toEqual([
      ['invoke', 'ask'],
      ['send', 'ask'],
    ])
    expect(stored).not.toHaveProperty('declared')
    expect(templateNamed(declaring, stored!)).toBe(true)
  })

  it('reads a governance item of a member as a gate with the default its category gave, and nothing else as one', () => {
    const [item] = gatedSettings(TEMPLATE, 'mail', null).items
    expect(gateOfItem('probe-mail-invoke', 'mail：调用', item!)).toEqual({
      id: 'probe-mail-invoke',
      title: 'mail：调用',
      description: 'mail 的每个动作都按这一项放行。',
      default: 'ask',
    })
    expect(gateOfItem('probe-mail-region', 'mail：区域', OWN.items[0]!)).toBeUndefined()
  })
})

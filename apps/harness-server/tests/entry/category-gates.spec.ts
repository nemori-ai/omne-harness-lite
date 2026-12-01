import { describe, expect, it } from 'vitest'
import { SettingDefinitionsSchema, settingsIdentity } from '@omne-harness/settings'
import {
  categoryGateIdentity,
  categoryGateRelease,
  categoryGateTemplatesSchema,
  gatedCategoryContract,
  gatedSettings,
  storedCategoryGateRelease,
  storedCategoryGateTemplate,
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

describe('the templates an assembly names', () => {
  it('are one for each category and owner', () => {
    expect(categoryGateTemplatesSchema.safeParse([TEMPLATE]).success).toBe(true)
    expect(categoryGateTemplatesSchema.safeParse([TEMPLATE, TEMPLATE]).success).toBe(false)
    expect(
      categoryGateTemplatesSchema.safeParse([TEMPLATE, { ...TEMPLATE, category: 'other' }]).success,
    ).toBe(false)
  })
})

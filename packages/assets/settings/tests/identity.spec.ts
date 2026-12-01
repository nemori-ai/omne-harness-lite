import { describe, expect, it } from 'vitest'
import { settingsIdentity, type SettingDefinitions } from '../src/index.ts'

const definition: SettingDefinitions = {
  providerId: 'example',
  definitionId: 'preferences',
  version: '1',
  groups: [
    { id: 'general', parentId: null, title: '通用', description: '服务的通用行为', order: 0 },
  ],
  items: [
    {
      id: 'mode',
      groupId: 'general',
      category: 'preference',
      presentation: {
        title: '模式',
        description: '用哪一种模式',
        impact: '后续操作读取时生效',
        clear: '恢复上层值',
        adoption: 'next-read',
        enumLabels: [
          { value: 'fast', title: '快', description: '少想' },
          { value: 'deep', title: '深', description: '多想' },
        ],
      },
      valueSchema: { enum: ['fast', 'deep'] },
      default: { kind: 'value', value: 'fast' },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
}
const [group] = definition.groups
const [item] = definition.items

describe('settingsIdentity', () => {
  it('is what the definition means: the version label and the presentation are not in it', () => {
    const reworded: SettingDefinitions = {
      ...definition,
      version: '2',
      groups: [{ ...group!, title: '一般', description: '另一句', order: 3 }],
      items: [
        {
          ...item!,
          presentation: {
            ...item!.presentation,
            title: '工作模式',
            description: '换了说法',
            enumLabels: [
              { value: 'fast', title: '快速', description: '少想一点' },
              { value: 'deep', title: '深入', description: '多想一点' },
            ],
          },
        },
      ],
    }
    expect(settingsIdentity(reworded)).toEqual(settingsIdentity(definition))
    expect(settingsIdentity(definition)).toEqual({
      providerId: 'example',
      definitionId: 'preferences',
      groups: [{ id: 'general', parentId: null }],
      items: [
        {
          id: 'mode',
          groupId: 'general',
          category: 'preference',
          valueSchema: { enum: ['fast', 'deep'] },
          default: { kind: 'value', value: 'fast' },
          merge: 'override',
          sensitivity: 'ordinary',
          adoption: 'next-read',
        },
      ],
    })
  })

  it.each([
    ['the default', { default: { kind: 'value', value: 'deep' } }],
    ['the value rule', { valueSchema: { enum: ['fast', 'deep', 'slow'] } }],
    ['the item id', { id: 'style' }],
    ['when a change applies', { presentation: { ...item!.presentation, adoption: 'reload' } }],
  ] as const)('changes with %s', (_name, change) => {
    const changed = { ...definition, items: [{ ...item!, ...change }] } as SettingDefinitions
    expect(settingsIdentity(changed)).not.toEqual(settingsIdentity(definition))
  })
})

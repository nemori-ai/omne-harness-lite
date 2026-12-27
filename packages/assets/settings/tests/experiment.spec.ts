import { describe, expect, it } from 'vitest'
import {
  defineSettings,
  evaluateSettings,
  settingsIdentity,
  type SettingDefinitions,
} from '../src/index.ts'

const FACE = { consequence: '用得更久，也更贵', owner: '会话', review: '0.2.0' }
type Item = SettingDefinitions['items'][number]
const item: Item = {
  id: 'unlimited',
  groupId: 'handoffs',
  category: 'preference',
  presentation: {
    title: '不限交接次数',
    description: '交接多少次都行',
    impact: '下一次准备压缩时生效',
    clear: '回到至多 5 次',
    adoption: 'next-boundary',
  },
  valueSchema: { type: 'boolean' },
  default: { kind: 'value', value: false },
  merge: 'override',
  sensitivity: 'ordinary',
}
const plain: SettingDefinitions = {
  providerId: 'session',
  definitionId: 'handoffs',
  version: '1',
  groups: [{ id: 'handoffs', parentId: null, title: '交接', description: '怎样交接', order: 0 }],
  items: [item],
}
const withFace = (experiment: unknown, more: Partial<Item> = {}) => ({
  ...plain,
  items: [{ ...item, ...more, presentation: { ...item.presentation, experiment } }],
})

describe('the experiment face of a setting', () => {
  it('is what it may lead to, who answers for it, and the release that looks at it again', () => {
    const defined = defineSettings(withFace(FACE))
    if (defined.kind !== 'defined') throw new Error(defined.kind)
    expect(defined.definition.items[0]?.presentation.experiment).toEqual(FACE)
  })

  it('needs all three, and a release that can be compared', () => {
    for (const left of Object.keys(FACE)) {
      const two = Object.fromEntries(Object.entries(FACE).filter(([key]) => key !== left))
      expect(defineSettings(withFace(two))).toEqual({ kind: 'invalid_input' })
    }
    for (const review of ['next', '0.2', 'v0.2.0', '0.2.0-beta', '0.02.0', ''])
      expect(defineSettings(withFace({ ...FACE, review }))).toEqual({ kind: 'invalid_input' })
  })

  it('takes any release of three numbers', () => {
    for (const review of ['0.0.1', '10.20.30', '123456.0.99'])
      expect(defineSettings(withFace({ ...FACE, review })).kind).toBe('defined')
    expect(defineSettings(withFace({ ...FACE, review: '1234567.0.0' }))).toEqual({
      kind: 'invalid_input',
    })
  })

  it('is no part of what the setting means: a value set before it, or after it is gone, stays', () => {
    const [bare, faced, moved] = [plain, withFace(FACE), withFace({ ...FACE, review: '0.3.0' })]
    expect(settingsIdentity(faced as SettingDefinitions)).toEqual(settingsIdentity(bare))
    expect(settingsIdentity(moved as SettingDefinitions)).toEqual(settingsIdentity(bare))
  })

  it('is refused where a person cannot opt in, or where nobody said what holds without it', () => {
    const wrong: Partial<Item>[] = [
      { category: 'governance' },
      { default: { kind: 'absent' } },
      { sensitivity: 'secret', default: { kind: 'absent' } },
    ]
    for (const more of wrong) {
      expect(defineSettings(withFace(FACE, more))).toEqual({ kind: 'invalid_input' })
      expect(defineSettings({ ...plain, items: [{ ...item, ...more }] }).kind).toBe('defined')
    }
  })
})

describe('an item that was given up', () => {
  const GONE = { reason: '贵而没人用', now: '至多交接 5 次' }
  const left = (more: Partial<Item['presentation']> = {}) => ({
    ...plain,
    items: [{ ...item, presentation: { ...item.presentation, retired: GONE, ...more } }],
  })
  const under = (definition: unknown) =>
    evaluateSettings({
      definition,
      sources: [
        { id: 'organization', values: [] },
        {
          id: 'tenant',
          values: [{ itemId: item.id, value: { kind: 'value', value: true }, locked: true }],
        },
      ],
    })

  it('says why, and what holds now; it is no experiment any more', () => {
    expect(defineSettings(left()).kind).toBe('defined')
    expect(defineSettings(left({ experiment: FACE }))).toEqual({ kind: 'invalid_input' })
    for (const key of ['reason', 'now'])
      expect(defineSettings(left({ retired: { ...GONE, [key]: '' } }))).toEqual({
        kind: 'invalid_input',
      })
  })

  it('means the same, so what was set of it is kept, and has no effect: the default holds', () => {
    expect(settingsIdentity(left())).toEqual(settingsIdentity(plain))
    expect(under(plain)).toMatchObject({
      entries: [{ value: { value: true }, source: 'tenant', lockedBy: 'tenant' }],
    })
    expect(under(left())).toMatchObject({
      entries: [{ value: { value: false }, source: 'default', lockedBy: null }],
    })
  })

  it('is refused where no person had a say, or where nothing is said to hold now', () => {
    const [gone] = left().items
    for (const more of [{ category: 'governance' }, { default: { kind: 'absent' } }])
      expect(defineSettings({ ...plain, items: [{ ...gone, ...more }] })).toEqual({
        kind: 'invalid_input',
      })
  })

  it('leaves its id to nothing else', () => {
    const [gone] = left().items
    expect(defineSettings({ ...plain, items: [gone, item] })).toEqual({ kind: 'invalid_input' })
  })
})

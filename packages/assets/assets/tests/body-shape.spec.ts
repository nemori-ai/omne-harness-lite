import type { Shape } from '@omne-harness/shape'
import { describe, expect, it } from 'vitest'
import { bodyMisfit, type SyncBodyContract } from '@omne-harness/assets'

const shape: Shape = {
  kind: 'object',
  fields: {
    name: { shape: { kind: 'text' } },
    permissionBounds: {
      optional: true,
      shape: {
        kind: 'array',
        item: {
          kind: 'object',
          fields: {
            enforcementKey: { shape: { kind: 'text' } },
            allowedSet: { shape: { kind: 'array', item: { kind: 'text' } } },
          },
        },
      },
    },
  },
}

const contract = (over: Partial<SyncBodyContract> = {}): SyncBodyContract => ({
  category: 'AgentDefinition',
  schema: { kind: 'null' },
  shape,
  judge: () => ({ ok: true }),
  deriveDeclarations: () => ({ entries: [] }),
  references: () => [],
  ...over,
})

describe('一份正文合不合这一类的声明形状，判在类别自己的 judge 之前', () => {
  it('合的答没有不合之处', () => {
    expect(bodyMisfit(contract(), { name: 'reviewer' })).toBeNull()
    expect(
      bodyMisfit(contract(), {
        name: 'reviewer',
        permissionBounds: [{ enforcementKey: 'tool.Files', allowedSet: ['read'] }],
      }),
    ).toBeNull()
  })

  it('写错的那一栏指得到，带给了什么与允许什么', () => {
    expect(
      bodyMisfit(contract(), {
        name: 'reviewer',
        permissionBounds: [{ enforcementKey: 'tool.Files', allowedSet: 'read' }],
      }),
    ).toEqual({
      at: ['permissionBounds', 0, 'allowedSet'],
      given: 'the text "read"',
      allows: 'a list',
    })
  })

  it('多出来的一栏也不合：形状说得出哪些名字收得下', () => {
    expect(bodyMisfit(contract(), { name: 'reviewer', mystery: 1 })).toEqual({
      at: ['mystery'],
      given: 'the number 1',
      allows: 'no field of this name',
    })
  })

  it('没有声明形状的这一类照旧放行，由它自己的 judge 判', () => {
    const { shape: _shape, ...plain } = contract()
    expect(bodyMisfit(plain as SyncBodyContract, { anything: true })).toBeNull()
  })
})

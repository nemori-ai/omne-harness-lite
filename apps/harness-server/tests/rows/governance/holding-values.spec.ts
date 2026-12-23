import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SettingsViewRequest } from '@omne-harness/settings'
import {
  declaredHoldingOf,
  holdingValuesOf,
} from '../../../src/rows/governance/tenant-settings-service.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const HOLDING = 'harness.preinstalled.tool.Shell'
const encoded = tenantCodec.encode(TENANT)
if (!encoded.ok) throw new Error('the tenant has no text')
const scopeRef = encoded.value

const item = (id: string) => ({
  id,
  groupId: 'time',
  category: 'preference',
  presentation: {
    title: id,
    description: `The ${id}.`,
    impact: 'Read again at the next call.',
    clear: 'Back to the default.',
    adoption: 'next-read',
    unit: 'ms',
  },
  valueSchema: { type: 'integer' },
  default: { kind: 'value', value: 60 },
  merge: 'override',
  sensitivity: 'ordinary',
})
const definition = {
  providerId: 'shell',
  definitionId: 'settings',
  version: '1',
  groups: [{ id: 'time', parentId: null, title: 'Time', description: 'How long.', order: 0 }],
  items: ['after', 'foreground', 'kept'].map(item),
}
const source = (id: string, values: Readonly<Record<string, number>>) => ({
  id,
  values: Object.entries(values).map(([itemId, value]) => ({
    itemId,
    value: { kind: 'value', value },
    locked: false,
  })),
})
const heldWith = (...sources: readonly ReturnType<typeof source>[]) => ({
  completeness: 'complete',
  views: [
    { target: { kind: 'asset', holdingRef: HOLDING, scopeRef }, definition, state: { sources } },
  ],
})

function reading(answer: unknown) {
  const asked: SettingsViewRequest[] = []
  const settings = {
    async read(request: SettingsViewRequest) {
      asked.push(request)
      if (answer instanceof Error) throw answer
      return answer
    },
  }
  const values = holdingValuesOf({
    host: { settings: async () => (answer === undefined ? undefined : settings) as never },
    scope: { deploymentId: 'deployment' },
  })
  return { asked, values: () => values(TENANT, HOLDING) }
}

describe('what is set for one holding', () => {
  it('is one read of that holding: the last layer that set an item gives it, and a default is no value', async () => {
    const { asked, values } = reading(
      heldWith(
        source('organization', { after: 30, foreground: 40 }),
        source('tenant', { after: 5 }),
      ),
    )
    expect(await values()).toEqual({ after: 5, foreground: 40 })
    expect(asked.map(request => request.targets)).toEqual([
      [{ kind: 'asset', holdingRef: HOLDING, scopeRef }],
    ])
  })

  it('is empty where the tenant does not hold it', async () => {
    expect(await reading({ completeness: 'complete', views: [] }).values()).toEqual({})
  })

  it.each([
    ['the settings are not open', undefined],
    ['the read is refused', { kind: 'rejected', reason: 'unavailable' }],
    ['the read is not whole', { ...heldWith(), completeness: 'partial' }],
    ['a value does not fit its item', heldWith(source('tenant', { gone: 1 }))],
    ['the read throws', new Error('closed')],
  ])('is not known where %s', async (_case, answer) => {
    expect(await reading(answer).values()).toBe('unknown')
  })
})

describe('the settings declaration of one held asset', () => {
  const asset = { category: 'tool', name: 'Shell' }
  function declaring(held: 'held' | 'absent' | 'unreadable') {
    const asked: unknown[] = []
    const declared = declaredHoldingOf({
      host: {
        assets: async () =>
          ({
            async readHeldCapability(input: unknown) {
              asked.push(input)
              if (held === 'unreadable') return { kind: 'rejected', reason: 'unavailable' }
              if (held === 'absent') return { kind: 'absent' }
              return {
                kind: 'holding',
                holding: { holdingRef: HOLDING, scopeRef, state: 'held' },
                selected: { definitionRef: { providerId: 'shell', definitionId: 'settings' } },
              }
            },
          }) as never,
        settings: async () =>
          ({
            async read(request: SettingsViewRequest) {
              asked.push(request.targets)
              return heldWith()
            },
          }) as never,
      },
      scope: { deploymentId: 'deployment' },
    })
    return { asked, declared: () => declared(TENANT, asset) }
  }

  it('finds the holding by its capability and reads that holding alone', async () => {
    const { asked, declared } = declaring('held')
    expect(await declared()).toEqual({
      ref: { asset, holding: { providerId: 'shell', definitionId: 'settings' } },
      definition,
      holdingRef: HOLDING,
    })
    expect(asked).toEqual([
      { capability: asset },
      [{ kind: 'asset', holdingRef: HOLDING, scopeRef }],
    ])
  })

  it('is nothing for an asset not held, and not known while the holding cannot be read', async () => {
    const absent = declaring('absent')
    expect(await absent.declared()).toBeUndefined()
    expect(absent.asked).toEqual([{ capability: asset }])
    expect(await declaring('unreadable').declared()).toBe('unknown')
  })
})

import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SettingsViewRequest } from '@omne-harness/settings'
import {
  declaredHoldingOf,
  holdingValuesOf,
} from '../../../src/rows/governance/tenant-settings-service.ts'
import { setValuesIn } from '../../../src/rows/governance/tenant-settings-write.ts'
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
const setIn = (...sources: readonly ReturnType<typeof source>[]) =>
  setValuesIn({ definition, sources } as never)

type Holding = Readonly<{ kind: 'absent' }> | Readonly<{ kind: 'holding'; holding: object }>
const HELD: Holding = {
  kind: 'holding',
  holding: { state: 'held', category: 'tool', name: 'Shell' },
}
const REMOVED: Holding = {
  kind: 'holding',
  holding: { state: 'removed', category: 'tool', name: 'Shell' },
}

function reading(holding: Holding, answer: unknown) {
  const asked: unknown[] = []
  const settings = {
    async layersOf(target: unknown) {
      asked.push(target)
      if (answer instanceof Error) throw answer
      return answer
    },
  }
  const values = holdingValuesOf({
    host: {
      assets: async () => ({ readHolding: async () => holding }) as never,
      settings: async () => (answer === undefined ? undefined : settings) as never,
    },
  })
  return { asked, values: () => values(TENANT, HOLDING) }
}

describe('what is set for one holding', () => {
  it('is from the last layer that set an item, and a default is no value', () => {
    expect(
      setIn(source('organization', { after: 30, foreground: 40 }), source('tenant', { after: 5 })),
    ).toEqual({ after: 5, foreground: 40 })
  })

  it('is not known where a value does not fit its item', () => {
    expect(setIn(source('tenant', { gone: 1 }))).toBe('unknown')
  })

  it('is one read of that holding', async () => {
    const { asked, values } = reading(HELD, {
      definition,
      sources: [source('tenant', { after: 5 })],
    })
    expect(await values()).toEqual({ after: 5 })
    expect(asked).toEqual([{ kind: 'asset', holdingRef: HOLDING, scopeRef }])
  })

  it.each([
    ['never held it', { kind: 'absent' } as const],
    ['removed it', REMOVED],
  ])('is empty where the tenant %s, and nothing is read', async (_case, holding) => {
    const { asked, values } = reading(holding, { after: 5 })
    expect(await values()).toEqual({})
    expect(asked).toEqual([])
  })

  it.each([
    ['the settings are not open', undefined],
    ['the read does not tell', 'unknown'],
    ['the read throws', new Error('closed')],
  ])('is not known where %s', async (_case, answer) => {
    expect(await reading(HELD, answer).values()).toBe('unknown')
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
              return {
                completeness: 'complete',
                views: [
                  {
                    target: { kind: 'asset', holdingRef: HOLDING, scopeRef },
                    definition,
                    state: { sources: [] },
                  },
                ],
              }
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

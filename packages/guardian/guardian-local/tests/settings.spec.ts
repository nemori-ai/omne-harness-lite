import { evaluateSettings } from '@omne-harness/settings'
import { describe, expect, it } from 'vitest'
import {
  GUARDIAN_MODEL_ITEM,
  GUARDIAN_MODELS,
  guardianModelOf,
  guardianPolicySchema,
  guardianSettings,
} from '../src/index.ts'

const read = (...given: readonly unknown[]) => ({
  views: [
    {
      definition: guardianSettings,
      state: {
        sources: [
          {
            id: 'tenant',
            values: given.map(value => ({
              itemId: GUARDIAN_MODEL_ITEM,
              value: { kind: 'value', value },
              locked: false,
            })),
          },
        ],
      },
    },
  ],
})

describe('the model a tenant has its actions reviewed by', () => {
  it('is one of those that were measured, each told with what its provider keeps', () => {
    expect(evaluateSettings({ definition: guardianSettings, sources: [] }).kind).toBe('complete')
    expect(GUARDIAN_MODELS[0]).toBe('typesafe/jev-1.16')
    const [item] = guardianSettings.items
    const labels = item?.presentation.enumLabels ?? []
    expect(labels.map(({ value }) => value)).toEqual(GUARDIAN_MODELS)
    for (const { description } of labels) expect(description).toMatch(/不留存/u)
  })

  it('is what the tenant set, the default where it set none, and nothing where the read is of no use', () => {
    for (const value of GUARDIAN_MODELS) expect(guardianModelOf(read(value))).toBe(value)
    expect(guardianModelOf(read())).toBe('typesafe/jev-1.16')
    const useless = [null, undefined, {}, { views: [] }, { views: [{}, {}] }, { views: [{}] }]
    for (const basis of [...useless, read('some/chat-model')])
      expect(guardianModelOf(basis)).toBeNull()
  })
})

describe('what a deployment sets of its reviews', () => {
  it('has every number where none is given, and refuses one that is none', () => {
    expect(guardianPolicySchema.parse({})).toEqual({
      actionMs: 15_000,
      connectionMs: 10_000,
      attempts: 3,
      heldInARow: 3,
      failedInARow: 3,
      pauseMs: 300_000,
      saidCharacters: 12_000,
      argumentCharacters: 12_000,
    })
    for (const wrong of [{ attempts: 0 }, { heldInARow: 31 }, { actionMs: 1.5 }, { more: 1 }])
      expect(guardianPolicySchema.safeParse(wrong).success).toBe(false)
  })
})

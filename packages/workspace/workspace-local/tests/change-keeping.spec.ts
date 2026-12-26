import { expect, it } from 'vitest'
import {
  changeKeepMsOf,
  DEFAULT_CHANGE_KEEP_MS,
  workspaceChangeKeepingSettings,
  DEFAULT_MENTION_SEARCH_MS,
  mentionSearchMsOf,
  workspaceMentionSearchSettings,
} from '../src/index.ts'

const DAY = 24 * 60 * 60 * 1_000

const read = (value?: unknown) => ({
  views: [
    {
      definition: workspaceChangeKeepingSettings,
      state: {
        sources:
          value === undefined
            ? []
            : [
                {
                  id: 'tenant',
                  values: [{ itemId: 'days', value: { kind: 'value', value }, locked: false }],
                },
              ],
      },
    },
  ],
})

it('gives the days a tenant set, fourteen when none are set, and nothing from a read it cannot use', () => {
  expect(DEFAULT_CHANGE_KEEP_MS).toBe(14 * DAY)
  expect(changeKeepMsOf(read(3))).toBe(3 * DAY)
  expect(changeKeepMsOf(read())).toBe(14 * DAY)
  for (const wrong of [read(0), read(366), read('3'), { views: [] }, null])
    expect(changeKeepMsOf(wrong)).toBeNull()
})

it('gives how long one search may take, a second when none is set, and nothing from a read it cannot use', () => {
  const set = (value?: unknown) => {
    const sources = [
      {
        id: 'tenant',
        values: [{ itemId: 'within', value: { kind: 'value', value }, locked: false }],
      },
    ]
    const state = { sources: value === undefined ? [] : sources }
    return { views: [{ definition: workspaceMentionSearchSettings, state }] }
  }
  expect(mentionSearchMsOf(set())).toBe(DEFAULT_MENTION_SEARCH_MS)
  expect(mentionSearchMsOf(set(250))).toBe(250)
  for (const wrong of [set(99), set(2_001), set('250'), null])
    expect(mentionSearchMsOf(wrong)).toBeNull()
})

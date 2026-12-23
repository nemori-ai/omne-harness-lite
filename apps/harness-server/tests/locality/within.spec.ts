import { describe, expect, it } from 'vitest'
import type { Asked } from '../../src/locality/index.ts'
import { within } from '../../src/locality/within.ts'

const UNKNOWN = { kind: 'unknown', diagnostic: 'ask_deadline' }

describe('an answer that is waited for', () => {
  it.each<[string, () => Promise<Asked<number>>, object]>([
    ['comes', async () => ({ kind: 'answered', answer: 1 }), { kind: 'answered', answer: 1 }],
    ['never comes', () => new Promise(() => undefined), UNKNOWN],
    ['throws', () => Promise.reject(new Error('the line broke')), UNKNOWN],
  ])('is what it says, or not known, when it %s', async (_, ask, answer) => {
    expect(await within(ask(), 20)).toEqual(answer)
  })
})

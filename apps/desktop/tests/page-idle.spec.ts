import { describe, expect, it } from 'vitest'
import { lookForIdle, type IdleWatch } from '../src/main/page-idle.ts'

function watch(input: Partial<Omit<IdleWatch, 'idle'>> = {}) {
  const idled: string[] = []
  const given: IdleWatch = {
    thresholdMs: 300_000,
    idleSeconds: () => 301,
    pageBusy: async () => false,
    waiting: () => true,
    ...input,
    idle: () => void idled.push('idle'),
  }
  return { given, idled }
}

describe('when a waiting version is switched to: at idle', () => {
  it('a version waits, the system has had no input past the threshold, and the page has no turn running and no words unsent', async () => {
    const { given, idled } = watch()
    expect(await lookForIdle(given)).toBe(true)
    expect(idled).toEqual(['idle'])
  })

  const cases: readonly (readonly [string, Partial<Omit<IdleWatch, 'idle'>>])[] = [
    ['nothing waits', { waiting: () => false }],
    ['the person used the system within the threshold', { idleSeconds: () => 299 }],
    [
      'the page has a turn running or words unsent',
      { pageBusy: async (): Promise<boolean> => true },
    ],
    [
      'the page cannot say',
      { pageBusy: (): Promise<boolean> => Promise.reject(new Error('gone')) },
    ],
  ]
  it.each(cases)('not idle when %s', async (_what, input) => {
    const { given, idled } = watch(input)
    expect(await lookForIdle(given)).toBe(false)
    expect(idled).toEqual([])
  })
})

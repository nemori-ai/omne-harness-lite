import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { settingsSettling } from '../../../src/rows/governance/settings-settling.ts'

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
afterEach(() => void vi.useRealTimers())

function world() {
  const answers: ('unknown' | 'throws')[] = []
  const warnings: string[] = []
  let passes = 0
  let running = 0
  let overlapped = false
  const held = settingsSettling({
    tenantRef: 'tenant-a',
    warn: message => warnings.push(message),
    previous: async () => ({ kind: 'absent' }),
    releaseSettings: {
      async unsettled() {
        passes += 1
        running += 1
        overlapped ||= running > 1
        await Promise.resolve()
        running -= 1
        const answer = answers.shift()
        if (answer === 'throws') throw new Error('fixture')
        return answer ?? []
      },
      rebase: async () => ({ kind: 'current' }),
    },
  })
  return { held, answers, warnings, passes: () => passes, overlapped: () => overlapped }
}

it('changes that come together are one pass, one that comes while it runs is another, and no two run side by side', async () => {
  const w = world()
  w.held.changed()
  w.held.changed()
  await w.held.pass()
  expect(w.passes()).toBe(2)
  const first = w.held.pass()
  w.held.changed()
  await first
  await w.held.pass()
  expect(w.passes()).toBe(5)
  expect(w.overlapped()).toBe(false)
})

it.each(['unknown', 'throws'] as const)(
  'a pass whose read answers %s is tried again after a pause, and no more once nothing is left',
  async answer => {
    const w = world()
    w.answers.push(answer)
    await w.held.pass()
    expect(w.warnings).toHaveLength(1)
    await vi.advanceTimersToNextTimerAsync()
    await w.held.close()
    expect(w.passes()).toBe(2)
    expect(vi.getTimerCount()).toBe(0)
  },
)

it('closing ends it: the pass in hand finishes, and no other begins', async () => {
  const w = world()
  w.answers.push('unknown')
  const running = w.held.pass()
  await w.held.close()
  await running
  w.held.changed()
  await w.held.pass()
  await vi.runAllTimersAsync()
  expect(w.passes()).toBe(0)
})

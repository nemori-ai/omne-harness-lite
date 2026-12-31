import { describe, expect, it } from 'vitest'
import { createBehind } from '../src/behind.ts'

/** Rounds that go as told, one after another, and what is waited between them. */
function world(goes: readonly ('through' | 'fails' | 'asked meanwhile')[]) {
  const stop = new AbortController()
  const waits: number[] = []
  let rounds = 0
  const behind = createBehind({
    stopped: stop.signal,
    async round() {
      const how = goes[rounds] ?? 'through'
      rounds += 1
      if (how === 'asked meanwhile') void behind.looks()
      if (how === 'fails') throw new Error('it could not be fetched')
    },
    async pause(ms) {
      waits.push(ms)
      if (waits.length === 20) stop.abort()
    },
  })
  return { behind, stop, waits, rounds: () => rounds }
}

describe('what may be missing', () => {
  it('is nothing until it is looked for, and nothing again once a round went through', async () => {
    const { behind, rounds, waits } = world([])
    expect(behind.isBehind()).toBe(false)
    const looking = behind.looks()
    expect(behind.isBehind()).toBe(true)
    await looking
    expect([behind.isBehind(), rounds(), waits]).toEqual([false, 1, []])
    await behind.looks()
    expect(rounds()).toBe(2)
  })

  it('is looked for further and further apart while that fails, up to a minute', async () => {
    const { behind, rounds, waits } = world(Array.from({ length: 8 }, () => 'fails'))
    await behind.looks()
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000])
    expect([behind.isBehind(), rounds()]).toEqual([false, 9])
  })

  it('is looked for once more, at once, where something was missed meanwhile', async () => {
    const { behind, rounds, waits } = world(['asked meanwhile'])
    await behind.looks()
    expect([rounds(), waits, behind.isBehind()]).toEqual([2, [], false])
  })

  it('is still missing where it was cut short, and nothing goes on after that', async () => {
    const { behind, stop, rounds } = world(Array.from({ length: 50 }, () => 'fails'))
    await behind.looks()
    expect(stop.signal.aborted).toBe(true)
    expect([behind.isBehind(), rounds()]).toEqual([true, 20])
  })

  it('is looked for by one at a time, whoever asks', async () => {
    const { behind, rounds } = world([])
    await Promise.all([behind.looks(), behind.looks()])
    expect(rounds()).toBeLessThanOrEqual(2)
  })
})

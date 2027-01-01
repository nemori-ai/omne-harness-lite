import { describe, expect, it } from 'vitest'
import { StopRequests } from '../src/stop-requests.ts'

type Step = 'SIGINT' | 'SIGTERM' | 'closed' | 'now'
const after = (steps: readonly Step[]): readonly [stop: boolean, now: boolean] => {
  const requests = new StopRequests()
  for (const step of steps)
    if (step === 'closed') requests.begin('stdin closed')
    else if (step === 'now') requests.now('asked again')
    else requests.signalled(step)
  return [requests.stop.aborted, requests.stopNow.aborted]
}

describe('which request of a stop is the second one', () => {
  it.each<readonly [readonly Step[], boolean, boolean]>([
    [[], false, false],
    [['SIGINT'], true, false],
    [['SIGTERM'], true, false],
    [['closed'], true, false],
    [['closed', 'closed'], true, false],
    // One press in a terminal: `supervise` closes the standard input, and the signal comes as well.
    [['closed', 'SIGINT'], true, false],
    [['SIGINT', 'closed'], true, false],
    [['SIGTERM', 'closed'], true, false],
    [['SIGINT', 'SIGINT'], true, true],
    [['SIGINT', 'SIGTERM'], true, true],
    [['SIGTERM', 'SIGINT'], true, true],
    [['SIGTERM', 'SIGTERM'], true, true],
    [['closed', 'SIGINT', 'SIGINT'], true, true],
    [['closed', 'now'], true, true],
    [['now'], true, true],
  ])('%j', (steps, stop, now) => {
    expect(after(steps)).toEqual([stop, now])
  })

  it('a third adds nothing, and the reason stays that of the first', () => {
    const requests = new StopRequests()
    let told = 0
    requests.stopNow.addEventListener('abort', () => (told += 1))
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGINT', 'SIGINT'] as const)
      requests.signalled(signal)
    expect([told, requests.stop.reason]).toEqual([1, 'SIGINT'])
  })
})

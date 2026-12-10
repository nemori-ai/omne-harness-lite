import { describe, expect, it } from 'vitest'
import { Liveness } from '../src/daemon-liveness.ts'

function clocked(bound = 5_000): { liveness: Liveness; pass: (ms: number) => void } {
  let now = 1_000_000
  return {
    liveness: new Liveness(bound, () => now),
    pass: ms => {
      now += ms
    },
  }
}

describe('what the daemon knows of a worker by its answers', () => {
  it('neither serves nor is silent before the worker said it accepts, whatever it answered', () => {
    const { liveness, pass } = clocked()
    expect([liveness.live(1), liveness.silent(1)]).toEqual([false, false])
    liveness.answered(1)
    pass(60_000)
    expect([liveness.live(1), liveness.silent(1)]).toEqual([false, false])
  })

  it('serves from the moment it accepts, however long its start took', () => {
    const { liveness, pass } = clocked()
    pass(60_000)
    liveness.ready(1)
    expect([liveness.live(1), liveness.silent(1)]).toEqual([true, false])
    pass(4_999)
    expect([liveness.live(1), liveness.silent(1)]).toEqual([true, false])
  })

  it('is silent, and serves no more, once it stopped answering for the bound', () => {
    const { liveness, pass } = clocked()
    liveness.ready(1)
    pass(5_000)
    expect([liveness.live(1), liveness.silent(1)]).toEqual([false, true])
    liveness.answered(1)
    expect([liveness.live(1), liveness.silent(1)]).toEqual([true, false])
    pass(3_000)
    liveness.answered(1)
    pass(4_999)
    expect([liveness.live(1), liveness.silent(1)]).toEqual([true, false])
  })

  it('forgets a worker that fell: the one that takes its slot starts over', () => {
    const { liveness, pass } = clocked()
    liveness.ready(1)
    liveness.ready(2)
    pass(6_000)
    liveness.fell(1)
    expect([liveness.live(1), liveness.silent(1)]).toEqual([false, false])
    expect([liveness.live(2), liveness.silent(2)]).toEqual([false, true])
    liveness.ready(1)
    expect([liveness.live(1), liveness.silent(1)]).toEqual([true, false])
  })
})

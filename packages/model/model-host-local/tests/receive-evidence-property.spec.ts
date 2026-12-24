import { isDeepStrictEqual } from 'node:util'
import { expect, it } from 'vitest'
import type { TransportFact } from '@omne-harness/model-contract/provider'
import { createReceiveRecord } from '../src/receive-evidence.ts'

function generator(seed: number) {
  let state = seed >>> 0
  return (bound: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state % bound
  }
}

function fact(index: number, kind: 'plain' | 'content' | 'ended'): TransportFact {
  if (kind === 'ended') return { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }
  return { kind: 'block-delta', index: String(index), delta: kind === 'content' ? 'd' : '' }
}

it('P and Q hold for random orders of yield, body claim, proof and replay', () => {
  let proofs = 0
  let late = 0
  for (let seed = 1; seed <= 4000; seed++) {
    const next = generator(seed)
    const record = createReceiveRecord()
    const yielded: TransportFact[] = []
    const asked: TransportFact[] = []
    let bodyRead = false
    let ended = false
    let voided = false
    let deferred = false
    let last: { window: string; batch: TransportFact[]; answer: boolean } | null = null
    let windows = 0
    for (let step = 0; step < 24; step++) {
      const action = next(10)
      if (action < 4 && !ended) {
        const drawn = next(24)
        const made = fact(yielded.length, drawn < 4 ? 'ended' : drawn === 4 ? 'content' : 'plain')
        if (made.kind === 'ended') ended = true
        record.yielded(made)
        yielded.push(made)
      } else if (action === 4) {
        record.bodyClaimed()
        bodyRead = true
      } else if (action < 8) {
        const since = yielded.slice(asked.length)
        const shape = next(12)
        const batch =
          shape < 8
            ? since
            : shape < 10
              ? since.slice(0, -1)
              : shape === 10
                ? since.slice(1)
                : [...since, fact(999, 'plain')]
        const window = `w${++windows}`
        const answer = record.prove(window, batch)
        if (!isDeepStrictEqual(since.slice(0, batch.length), batch)) voided = true
        const whole = batch.length === since.length
        const provable = whole && (!bodyRead || ended)
        if (!provable && batch.some(one => one.kind === 'block-delta' && one.delta !== ''))
          voided = true
        expect(answer, `seed ${seed} step ${step}`).toBe(!voided && provable)
        if (!voided) {
          asked.push(...batch)
          last = { window, batch, answer }
        }
        if (answer) {
          proofs++
          if (deferred) late++
          expect(asked, `seed ${seed} step ${step}: P`).toEqual(yielded)
          expect(!bodyRead || ended, `seed ${seed} step ${step}: Q`).toBe(true)
        } else deferred = true
      } else if (last !== null) {
        const same = next(6) !== 0
        const answer = record.prove(last.window, same ? last.batch : [fact(998, 'plain')])
        if (!same) voided = true
        expect(answer, `seed ${seed} step ${step}: replay`).toBe(!voided && last.answer)
      }
    }
  }
  expect(proofs).toBeGreaterThan(1000)
  expect(late).toBeGreaterThan(200)
})

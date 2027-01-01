import type { FileComparer, FileComparison } from '@omne-harness/tool-contract/provider'
import { createFileComparers, type FileComparersSource } from '@omne-harness/tool-host-local'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'

const SAME: FileComparison = { kind: 'same' }

/** A comparer whose answers wait to be given, and what was lent of it. */
function stand(over: Partial<FileComparersSource> = {}) {
  const withdrawal = new AbortController()
  const asked: { signal: AbortSignal; answer(given: FileComparison): void; fail(): void }[] = []
  const lent = { now: 0, gone: false }
  const time = simulatedTime()
  const comparer: FileComparer = {
    extension: 'xlsx',
    maxBytes: 10,
    meant: 'cells',
    compare: ({ signal }) =>
      new Promise((resolve, reject) => {
        asked.push({ signal, answer: resolve, fail: () => reject(new Error('broken')) })
      }),
  }
  const comparers = createFileComparers({
    extensions: ['xlsx', 'docx'],
    lend(extension) {
      if (extension !== 'xlsx' || lent.gone) return null
      lent.now += 1
      return { comparer, withdrawn: withdrawal.signal, release: () => void (lent.now -= 1) }
    },
    concurrent: 1,
    waitMs: 10_000,
    timeMs: 20_000,
    time: time.source,
    ...over,
  })
  const ask = (signal = new AbortController().signal) => {
    const borrowed = comparers.borrow('xlsx')
    if (typeof borrowed === 'string') throw new Error(borrowed)
    return borrowed.compare({ now: new Uint8Array(), isNew: false, meant: [], at: 0, signal })
  }
  const begun = (count: number) => expect.poll(() => asked.length).toBe(count)
  return { comparers, asked, lent, time, withdrawal, ask, begun }
}

describe('who compares a file about to be handed over', () => {
  it('tells a file nobody means to compare from one that nobody can compare now', () => {
    const { comparers, lent } = stand()
    expect(comparers.borrow('pdf')).toBe('none')
    expect(comparers.borrow('docx')).toBe('absent')
    expect(comparers.borrow('xlsx')).toMatchObject({ maxBytes: 10, meant: 'cells' })
    expect(lent.now).toBe(0)
  })

  it('gives the answer of the comparer and gives it back', async () => {
    const { ask, asked, begun, lent } = stand()
    const answer = ask()
    await begun(1)
    expect(lent.now).toBe(1)
    asked[0]!.answer(SAME)
    expect(await answer).toEqual(SAME)
    expect(lent.now).toBe(0)
  })

  it('compares so many at once, and the next takes its turn when one is done', async () => {
    const { ask, asked, begun } = stand()
    const answers = [ask(), ask()]
    await begun(1)
    asked[0]!.answer(SAME)
    await begun(2)
    asked[1]!.answer(SAME)
    expect(await Promise.all(answers)).toEqual([SAME, SAME])
  })

  it('does not compare one that gets no turn in time, and its turn goes to another', async () => {
    const { ask, asked, begun, time } = stand()
    const first = ask()
    await begun(1)
    const second = ask()
    time.advance(10_000)
    expect(await second).toEqual({
      kind: 'not-compared',
      why: 'too many files are compared at this moment',
    })
    asked[0]!.answer(SAME)
    await first
    const third = ask()
    await begun(2)
    asked[1]!.answer(SAME)
    expect(await third).toEqual(SAME)
  })

  it('does not wait for an answer longer than it may, and tells the comparer to stop', async () => {
    const { ask, asked, begun, lent, time } = stand()
    const answer = ask()
    await begun(1)
    time.advance(20_000)
    expect(await answer).toEqual({ kind: 'not-compared', why: 'it took too long' })
    expect(asked[0]!.signal.aborted).toBe(true)
    expect([lent.now, time.pending()]).toEqual([0, 0])
  })

  it('answers at once when the comparer is taken away, before its turn and in it', async () => {
    const { ask, begun, withdrawal, lent } = stand()
    const answers = [ask(), ask()]
    await begun(1)
    lent.gone = true
    withdrawal.abort()
    const gone = { kind: 'not-compared', why: 'what compares such files was taken away' }
    expect(await Promise.all(answers)).toEqual([gone, gone])
    expect(lent.now).toBe(0)
  })

  it('stops with the call, in its turn, while it waits and before it asks', async () => {
    const { ask, asked, begun, lent } = stand()
    const stops = [new AbortController(), new AbortController()]
    const answers = stops.map(stop => ask(stop.signal))
    await begun(1)
    stops[1]!.abort()
    const stopped = { kind: 'not-compared', why: 'the call was stopped' }
    expect(await answers[1]).toEqual(stopped)
    stops[0]!.abort()
    expect(await answers[0]).toEqual(stopped)
    expect(await ask(AbortSignal.abort())).toEqual(stopped)
    expect(asked).toHaveLength(1)
    expect(lent.now).toBe(0)
  })

  it('keeps no listener on the signal of the call', async () => {
    const { ask, asked, begun } = stand()
    const { signal } = new AbortController()
    let held = 0
    const on = signal.addEventListener.bind(signal)
    const off = signal.removeEventListener.bind(signal)
    signal.addEventListener = ((...given: Parameters<typeof on>) => {
      held += 1
      on(...given)
    }) as typeof on
    signal.removeEventListener = ((...given: Parameters<typeof off>) => {
      held -= 1
      off(...given)
    }) as typeof off
    const first = ask()
    await begun(1)
    const second = ask(signal)
    asked[0]!.answer(SAME)
    await begun(2)
    asked[1]!.answer(SAME)
    await Promise.all([first, second])
    expect(held).toBe(0)
  })

  it('gives the turn and the comparer back when it throws', async () => {
    const { ask, asked, begun, lent } = stand()
    const broken = ask()
    await begun(1)
    asked[0]!.fail()
    await expect(broken).rejects.toThrow('broken')
    const next = ask()
    await begun(2)
    asked[1]!.answer(SAME)
    expect(await next).toEqual(SAME)
    expect(lent.now).toBe(0)
  })
})

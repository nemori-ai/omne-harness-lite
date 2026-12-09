import { readFileSync } from 'node:fs'
import { createUpstreamCache } from '@omne-harness/pi-ai-transport/simulated'
import { describe, expect, it } from 'vitest'
import { reconcileSurvey } from '../live-matrix/reconcile.ts'
import type { Survey } from '../live-matrix/upstream-survey.ts'

// What the real upstream answered to the survey of the live matrix on 2026-12-09. To record again, run the
// `upstream` cell of the live matrix and copy the `upstream-survey.json` it leaves in its output directory.
const RECORDING = JSON.parse(
  readFileSync(new URL('./fixtures/upstream-cache-survey.json', import.meta.url), 'utf8'),
) as Survey

const with_ = (id: string, change: Partial<Survey['exchanges'][number]>): Survey => ({
  ...RECORDING,
  exchanges: RECORDING.exchanges.map(each => (each.id === id ? { ...each, ...change } : each)),
})
const read = (id: string): number => RECORDING.exchanges.find(each => each.id === id)?.read ?? -1

describe('the cache simulation of the scripted gateway, on the requests a real upstream answered', () => {
  it('holds a recording of every request of the survey, each answered', () => {
    expect(RECORDING.exchanges.map(each => each.id).toSorted()).toEqual(
      'a1 a2 a3 b1 b2 b3 c1 c2 c3 d1 d3'.split(' '),
    )
    expect(RECORDING.exchanges.map(each => each.status)).toEqual(Array(11).fill(200))
    // The two semantics the survey is there for showed in this recording.
    expect([read('a3') > 0, read('b3'), read('c3') > 0, read('d3')]).toEqual([true, 0, true, 0])
  })

  it('reads and writes every request as the upstream reported', () => {
    expect(reconcileSurvey(RECORDING)).toEqual([])
  })

  it('differs from the upstream once a read no longer renews the entries it passes', () => {
    const forgetful = () => createUpstreamCache({ renewOnRead: false })
    expect(reconcileSurvey(RECORDING, forgetful)).toEqual([
      `c3: the upstream read ${String(read('c3'))}, the simulation 0 at block 0`,
    ])
  })

  it('names the request an upstream that answered otherwise would have differed at', () => {
    expect(reconcileSurvey(with_('b3', { read: read('a3') }))).toHaveLength(1)
    expect(reconcileSurvey(with_('a2', { read: read('a2') - 1 }))[0]).toMatch(/^a2: /u)
    expect(reconcileSurvey(with_('d3', { write: 0 }))[0]).toMatch(/^d3: the upstream wrote 0/u)
  })

  it('names a request the survey no longer builds as it was recorded', () => {
    expect(reconcileSurvey(with_('a1', { digest: '0'.repeat(64) }))[0]).toBe(
      'a1: the survey no longer builds the request that was recorded',
    )
  })
})

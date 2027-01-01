// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { succeed } from '@omne-harness/operation-result'
import { appendedTo, cancelRun, openLoop } from './loop-world.ts'
import { hostService, replyText, type W2Options, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const talker = straightLoop(['take', 'model'], { finish: 'said' })

const BASIS = { owner: 'test', record: 'enabled', revision: '1', digest: 'test:enabled' }
const FIRST = 'the conditions record is damaged'

describe('a node fault of the new loop (Agent SPEC 182)', () => {
  it('stays the fault the execution ends on through a temporary failure while it closes', async () => {
    let down = false
    let downs = 0
    const enabled: W2Options['enabledExtensions'] = {
      async read(input) {
        if (down && input.position === 'before_terminal') {
          down = false
          downs += 1
          return { failure: { kind: 'unavailable', owner: 'extensions', diagnostic: 'loading' } }
        }
        return succeed({ members: [], basis: BASIS })
      },
    }
    const w = await openLoop(worlds, talker, {
      model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' }),
      tool: () => ({ content: [] }),
      enabledExtensions: enabled,
    })
    const conditions = hostService(w, 'conditions')
    const read = conditions.read.bind(conditions)
    let faulted = false
    conditions.read = input => {
      if (faulted) return read(input)
      faulted = true
      down = true
      return Promise.resolve({
        failure: { kind: 'invalid', field: 'conditions', reason: 'private', disclosed: FIRST },
      })
    }
    const landed = appendedTo(w)
    await w.createSession('loop-first-fault')
    await w.accept('in-1', 'say something')
    await w.until(async () => (await w.lastOutcome()) === 'failed')
    expect(downs).toBe(1)
    expect(landed.filter(entry => entry.kind === 'finished')).toMatchObject([
      {
        outcome: {
          kind: 'fail',
          failure: {
            kind: 'node-failed',
            category: 'rejected',
            failureKind: 'invalid',
            diagnostic: FIRST,
          },
        },
      },
    ])
    expect(w.modelCalls).toHaveLength(0)
    expect(landed.some(entry => entry.kind === 'asked')).toBe(false)
  })
})

describe('the reason a node fault leaves (Agent SPEC 215, #2399)', () => {
  it('names the field and the reason of an answer that disclosed nothing in the end and the host log', async () => {
    const w = await openLoop(worlds, talker, {
      model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' }),
      tool: () => ({ content: [] }),
    })
    const conditions = hostService(w, 'conditions')
    const read = conditions.read.bind(conditions)
    let faulted = false
    conditions.read = input => {
      if (faulted) return read(input)
      faulted = true
      return Promise.resolve({
        failure: { kind: 'invalid', field: 'meter.image 0', reason: 'unsupported-format' },
      })
    }
    const landed = appendedTo(w)
    await w.createSession('loop-fault-reason')
    await w.accept('in-1', 'say something')
    await w.until(async () => (await w.lastOutcome()) === 'failed')
    const said = 'field meter.image 0: unsupported-format'
    expect(landed.filter(entry => entry.kind === 'finished')).toMatchObject([
      { outcome: { kind: 'fail', failure: { kind: 'node-failed', diagnostic: said } } },
    ])
    await w.until(() => w.endedRuns().length > 0)
    const [run] = w.endedRuns()
    if (run === undefined) throw new Error('the Run did not end')
    expect((await w.runEnd(run.run))?.failure).toMatchObject({
      kind: 'node-failed',
      category: 'rejected',
      failureKind: 'invalid',
      diagnostic: said,
    })
    const ended = w.warnings.filter(line => line.startsWith('agent run ended with a failure'))
    expect(ended).toHaveLength(1)
    expect(ended[0]).toContain('failure=node-failed category=rejected kind=invalid')
    expect(ended[0]).toContain(`diagnostic=${said}`)
  })
})

describe('a request Model can make nothing of (#2873 N4-14)', () => {
  const ORPHAN = {
    kind: 'invalid',
    field: '/messages/1/blocks/0',
    reason: 'orphan-tool-call',
  } as const

  it('ends the Run as a rejected request, and the end holds what Model said', async () => {
    const w = await openLoop(worlds, talker, {
      model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' }),
      tool: () => ({ content: [] }),
      measure: () => ORPHAN,
    })
    const landed = appendedTo(w)
    await w.createSession('loop-request-rejected')
    await w.accept('in-1', 'say something')
    await w.until(async () => (await w.lastOutcome()) === 'failed')
    const diagnostic = 'field meter./messages/1/blocks/0: orphan-tool-call'
    const rejected = {
      kind: 'request-rejected',
      field: 'meter./messages/1/blocks/0',
      reason: 'orphan-tool-call',
      diagnostic,
    }
    expect(landed.filter(entry => entry.kind === 'finished')).toMatchObject([
      { outcome: { kind: 'fail', failure: rejected } },
    ])
    expect(w.modelCalls).toHaveLength(0)
    await w.until(() => w.endedRuns().length > 0)
    const [run] = w.endedRuns()
    if (run === undefined) throw new Error('the Run did not end')
    expect((await w.runEnd(run.run))?.failure).toEqual(rejected)
    const ended = w.warnings.filter(line => line.startsWith('agent run ended with a failure'))
    expect(ended).toHaveLength(1)
    expect(ended[0]).toContain(`failure=request-rejected diagnostic=${diagnostic}`)
  })

  it('waits for a Model that cannot measure now, and sends the request once it can', async () => {
    let away = 2
    const w = await openLoop(worlds, talker, {
      model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' }),
      tool: () => ({ content: [] }),
      measure: () =>
        away-- > 0 ? { kind: 'unavailable', dependency: 'meter', diagnostic: 'loading' } : 1,
    })
    await w.createSession('loop-request-later')
    await w.accept('in-1', 'say something')
    await w.until(async () => {
      if (w.clock.pending().length > 0)
        w.clock.advanceTo(new Date(Date.parse(w.clock.now()) + 1_000).toISOString())
      return (await w.lastOutcome()) !== null
    })
    expect(await w.lastOutcome()).toBe('completed')
    expect(away).toBeLessThan(0)
    expect(w.modelCalls).toHaveLength(1)
  })
})

describe('a cancel that takes effect after a node fault (Agent SPEC 169, 178)', () => {
  it('ends the execution cancelled, not failed: an effective cancel comes before the fault', async () => {
    let faulted = false
    const enabled: W2Options['enabledExtensions'] = {
      // The fault's end cannot pass before_terminal: the extensions it reads stay away.
      async read(input) {
        if (faulted && input.position === 'before_terminal')
          return { failure: { kind: 'unavailable', owner: 'extensions', diagnostic: 'loading' } }
        return succeed({ members: [], basis: BASIS })
      },
    }
    const w = await openLoop(worlds, talker, {
      model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' }),
      tool: () => ({ content: [] }),
      enabledExtensions: enabled,
    })
    const conditions = hostService(w, 'conditions')
    const read = conditions.read.bind(conditions)
    conditions.read = input => {
      if (faulted) return read(input)
      faulted = true
      return Promise.resolve({
        failure: { kind: 'invalid', field: 'conditions', reason: 'private', disclosed: FIRST },
      })
    }
    const landed = appendedTo(w)
    await w.createSession('loop-fault-then-cancel')
    await w.accept('in-1', 'say something')
    await w.until(() => faulted)
    await cancelRun(w, 'cancel-1')
    await w.until(async () => {
      if (w.clock.pending().length > 0)
        w.clock.advanceTo(new Date(Date.parse(w.clock.now()) + 1_000).toISOString())
      return landed.some(entry => entry.kind === 'finished')
    })
    // The input was never taken, so Session opens the next Run for it once this one ends: only this execution is judged.
    const own = landed.slice(0, landed.findIndex(entry => entry.kind === 'finished') + 1)
    expect(own.filter(entry => entry.kind === 'finished')).toEqual([
      { kind: 'finished', outcome: { kind: 'cancelled' }, standing: expect.any(Object) },
    ])
    expect(own.some(entry => entry.kind === 'asked')).toBe(false)
    await w.until(async () => {
      if (w.clock.pending().length > 0)
        w.clock.advanceTo(new Date(Date.parse(w.clock.now()) + 1_000).toISOString())
      return w.endedRuns().length > 0
    })
    expect(w.endedRuns()[0]).toMatchObject({ outcome: 'cancelled' })
  })
})

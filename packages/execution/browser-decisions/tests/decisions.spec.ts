import { describe, expect, it } from 'vitest'
import type { ModelCallId, ResultVersion } from '@omne-harness/model-contract'
import {
  BROWSER_DECISIONS_CONSUMER,
  BROWSER_DECISIONS_SOURCE,
  rankedRefs,
  rerankAsk,
  rerankCompletion,
  verifyRerankHandoff,
} from '../src/index.ts'
import { CANDIDATES, MODEL, PRINCIPAL, rerank, SCOPE, sealed, TENANT, world } from './world.ts'

describe('one rerank of a browser step', () => {
  it('is prepared for its model, admitted as the work of the session that owns the scope, read and acknowledged', async () => {
    const w = world()
    expect(await w.decisions.rerank(rerank())).toEqual(['1.1~0~2', '1.1~0~1'])
    expect(w.scopes).toEqual([SCOPE])
    expect(w.log).toEqual(['prepare', 'admit', 'inspect', 'beginRead', 'closeRead', 'acknowledge'])
    expect(w.prepared).toEqual([
      {
        principal: PRINCIPAL,
        tenant: TENANT,
        model: MODEL,
        ask: rerankAsk(rerank()).ask,
        source: BROWSER_DECISIONS_SOURCE,
      },
    ])
    const [id] = [...w.calls.keys()]
    expect(id).toMatch(/^mcall_browser_[0-9a-f]{40}$/u)
    const consumer = w.only().consumer as { position: string }
    expect(consumer).toEqual({
      owner: BROWSER_DECISIONS_CONSUMER,
      work: 'session-1',
      position: consumer.position,
      purpose: 'rerank',
    })
    expect(consumer.position).toMatch(/^[0-9a-f]{32}$/u)
    expect(w.only().acknowledged).toEqual([
      {
        result: 'v1',
        evidence: {
          kind: 'processed',
          completion: rerankCompletion(id as ModelCallId, 'v1' as ResultVersion),
        },
      },
    ])
  })

  it('makes a call of its own each time it is asked', async () => {
    const w = world()
    await w.decisions.rerank(rerank())
    await w.decisions.rerank(rerank())
    expect(w.calls.size).toBe(2)
    expect(new Set(w.operations).size).toBe(w.operations.length)
  })

  it('makes no call for fewer than two candidates, while Model is away, or for a scope no session owns', async () => {
    const one = world()
    expect(
      await one.decisions.rerank({ ...rerank(), candidates: CANDIDATES.slice(0, 1) }),
    ).toBeNull()
    const away = world()
    away.state.modelAway = true
    expect(await away.decisions.rerank(rerank())).toBeNull()
    const unowned = world()
    unowned.state.owned = false
    expect(await unowned.decisions.rerank(rerank())).toBeNull()
    for (const w of [one, away, unowned]) expect(w.calls.size).toBe(0)
    expect(one.scopes).toEqual([])
  })

  it('makes no call when the preparation is away or refuses the model, nor when the admission is refused', async () => {
    const gone = world()
    gone.state.preparationAway = true
    const refused = world()
    refused.state.fail.add('prepare')
    const denied = world()
    denied.state.fail.add('admit')
    for (const w of [gone, refused, denied]) expect(await w.decisions.rerank(rerank())).toBeNull()
    expect([gone, refused, denied].map(w => w.calls.size)).toEqual([0, 0, 0])
    expect(denied.log).toEqual(['prepare', 'admit'])
  })

  it('answers null past the deadline, cancels the call, and acknowledges its result once it settles', async () => {
    const w = world()
    w.state.next.looks = null
    expect(await w.decisions.rerank(rerank())).toBeNull()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(w.only().cancelled).toBe(true)
    expect(w.only().acknowledged).toHaveLength(1)
    expect(w.log.slice(-3)).toEqual(['cancel', 'inspect', 'acknowledge'])
  })

  it('acknowledges a call that did not complete without reading it, and answers null', async () => {
    const w = world()
    w.state.next.termination = { kind: 'failed', cause: 'upstream', diagnostic: 'x' } as never
    expect(await w.decisions.rerank(rerank())).toBeNull()
    expect(w.log).toEqual(['prepare', 'admit', 'inspect', 'acknowledge'])
  })

  it('reads every page of a result', async () => {
    const w = world()
    w.state.next.pages = [[], sealed({ best: { type: 'choice', choice: 'e1' } })]
    expect(await w.decisions.rerank(rerank(1))).toEqual(['1.1~0~1'])
    expect(w.log).toContain('readNext')
  })

  it('answers null and still acknowledges when the result cannot be read', async () => {
    const w = world()
    w.state.fail.add('beginRead')
    expect(await w.decisions.rerank(rerank())).toBeNull()
    expect(w.only().acknowledged).toHaveLength(1)
  })
})

describe('the ranking an answer gives', () => {
  const { refById } = rerankAsk(rerank())
  it('orders by probability, leaves out none, and keeps to the limit', () => {
    const answer = {
      type: 'choice',
      choice: 'e2',
      probabilities: { e1: 0.3, none: 0.5, e2: 0.2 },
    } as const
    expect(rankedRefs(answer, refById, 2)).toEqual(['1.1~0~1', '1.1~0~2'])
    expect(rankedRefs(answer, refById, 1)).toEqual(['1.1~0~1'])
  })
  it('takes the choice when there are no probabilities; none is no ref; not a choice is null', () => {
    expect(rankedRefs({ type: 'choice', choice: 'e2' }, refById, 3)).toEqual(['1.1~0~2'])
    expect(rankedRefs({ type: 'choice', choice: 'none' }, refById, 3)).toEqual([])
    expect(rankedRefs({ type: 'refusal' }, refById, 3)).toBeNull()
    expect(rankedRefs(undefined, refById, 3)).toBeNull()
  })
  it('asks about at most 32 candidates, each under an id of its own, and offers none', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      ref: `r${String(i)}`,
      role: 'link',
      name: `n${String(i)}`,
      states: [],
    }))
    const { ask, refById: ids } = rerankAsk({ ...rerank(), candidates: many })
    const best = ask.questions['best']
    expect(ids.size).toBe(32)
    expect(best?.type === 'choice' && Object.keys(best.criteria)).toHaveLength(33)
    expect(best?.type === 'choice' && best.criteria['none']).toBe('None matches the query')
  })
})

describe('the proof of a handoff', () => {
  const call = 'mcall_browser_x' as ModelCallId
  const result = 'v1' as ResultVersion
  const consumer = {
    owner: BROWSER_DECISIONS_CONSUMER,
    work: 's',
    position: 'p',
    purpose: 'rerank',
  }
  it('holds only for this owner, a processed acknowledgement and the completion of that call and version', () => {
    const completion = rerankCompletion(call, result)
    expect(
      verifyRerankHandoff({ call, result, consumer, evidence: { kind: 'processed', completion } }),
    ).toEqual(completion)
    expect(
      verifyRerankHandoff({
        call,
        result,
        consumer: { ...consumer, owner: 'other' },
        evidence: { kind: 'processed', completion },
      }),
    ).toBeNull()
    expect(
      verifyRerankHandoff({ call, result, consumer, evidence: { kind: 'retained', completion } }),
    ).toBeNull()
    expect(
      verifyRerankHandoff({
        call,
        result: 'v2' as ResultVersion,
        consumer,
        evidence: { kind: 'processed', completion },
      }),
    ).toBeNull()
  })
})

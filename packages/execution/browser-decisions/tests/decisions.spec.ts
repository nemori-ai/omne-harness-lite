import { createHash } from 'node:crypto'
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

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
const OWNER = '@omne-harness/browser-decisions'
const flush = () => new Promise(resolve => setTimeout(resolve, 0))
const ASK = {
  state: {
    task: 'Select the best matching web UI element for the user query.',
    query: 'persist profile changes',
    preferred_role: 'button',
    candidates: [
      { id: 'e1', role: 'button', name: 'Cancel' },
      { id: 'e2', role: 'button', name: 'Save' },
    ],
  },
  questions: {
    best: {
      type: 'choice',
      instructions:
        'Select the candidate element id that best matches query "persist profile changes".',
      criteria: { e1: 'button: Cancel', e2: 'button: Save', none: 'None matches the query' },
    },
  },
}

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
        ask: ASK,
        source: BROWSER_DECISIONS_SOURCE,
      },
    ])
    const consumer = w.only().consumer as { position: string }
    expect(consumer).toEqual({
      owner: OWNER,
      work: 'session-1',
      position: consumer.position,
      purpose: 'rerank',
    })
    expect(consumer.position).toMatch(/^[0-9a-f]{32}$/u)
    const key = sha256(`session-1/${consumer.position}`).slice(0, 40)
    const id = `mcall_browser_${key}` as ModelCallId
    expect([...w.calls.keys()]).toEqual([id])
    expect(w.operations).toEqual(
      ['admit', 'read', 'acknowledge'].map(stage => `mop_browser_${key}_${stage}`),
    )
    expect(w.closed).toEqual([{ principal: PRINCIPAL, tenant: TENANT, call: id, read: 'read-1' }])
    expect(w.only().acknowledged).toEqual([
      {
        result: 'v1',
        evidence: { kind: 'processed', completion: rerankCompletion(id, 'v1' as ResultVersion) },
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
    const single = { ...rerank(), candidates: CANDIDATES.slice(0, 1) }
    expect(await one.decisions.rerank(single)).toBeNull()
    const away = world()
    away.state.modelAway = true
    expect(await away.decisions.rerank(rerank())).toBeNull()
    const unowned = world()
    unowned.state.owned = false
    expect(await unowned.decisions.rerank(rerank())).toBeNull()
    expect([one, away, unowned].map(w => [w.scopes, w.log])).toEqual([
      [[], []],
      [[], []],
      [[SCOPE], []],
    ])
  })

  it('makes no call when the preparation is away or refuses the model, nor when the admission is refused', async () => {
    const gone = world()
    gone.state.preparationAway = true
    const refused = world()
    refused.state.fail.add('prepare')
    const denied = world()
    denied.state.fail.add('admit')
    for (const w of [gone, refused, denied]) expect(await w.decisions.rerank(rerank())).toBeNull()
    expect([gone, refused, denied].map(w => w.log)).toEqual([[], ['prepare'], ['prepare', 'admit']])
  })

  it('answers null and cancels the call when Model cannot say or has no record of it', async () => {
    const blind = world()
    blind.state.fail.add('inspect')
    const lost = world()
    lost.state.lose = true
    for (const w of [blind, lost]) {
      await expect(w.decisions.rerank(rerank())).resolves.toBeNull()
      await flush()
      expect(w.log).toEqual(['prepare', 'admit', 'inspect', 'cancel', 'inspect'])
    }
  })

  it('waits for the call until its deadline and no longer', async () => {
    const inTime = world()
    inTime.state.next.looks = 10
    expect(await inTime.decisions.rerank(rerank())).toEqual(['1.1~0~2', '1.1~0~1'])
    expect(inTime.state.time).toBe(100)
    const late = world()
    late.state.next.looks = 11
    expect(await late.decisions.rerank(rerank())).toBeNull()
    expect(late.state.time).toBe(100)
  })

  it('cancels a call past its deadline and acknowledges its result once it settles', async () => {
    const w = world()
    w.state.next.looks = null
    w.state.cancelLooks = 5
    expect(await w.decisions.rerank(rerank())).toBeNull()
    await flush()
    expect(w.only().cancelled).toBe(true)
    expect(w.only().acknowledged).toHaveLength(1)
    const key = [...w.calls.keys()][0]?.slice('mcall_browser_'.length)
    expect(w.operations).toEqual([
      `mop_browser_${String(key)}_admit`,
      `mop_browser_${String(key)}_cancel`,
      `mop_browser_${String(key)}_acknowledge`,
    ])
    expect(w.state.time).toBe(150)
  })

  it('gives up on a cancelled call that does not settle in ten deadlines', async () => {
    const w = world()
    w.state.next.looks = null
    w.state.cancelLooks = 200
    expect(await w.decisions.rerank(rerank())).toBeNull()
    await flush()
    expect(w.only().acknowledged).toEqual([])
    expect(w.state.time).toBe(1100)
  })

  it('acknowledges a call that did not complete without reading it, and answers null', async () => {
    const w = world()
    w.state.next.termination = { kind: 'failed', cause: 'upstream', diagnostic: 'x' } as never
    expect(await w.decisions.rerank(rerank())).toBeNull()
    expect(w.log).toEqual(['prepare', 'admit', 'inspect', 'acknowledge'])
  })

  it('reads up to 64 pages of a result and no more', async () => {
    const answer = sealed({ best: { type: 'choice', choice: 'e1' } })
    const fits = world()
    fits.state.next.pages = [...Array.from({ length: 63 }, () => []), answer]
    expect(await fits.decisions.rerank(rerank(1))).toEqual(['1.1~0~1'])
    const over = world()
    over.state.next.pages = [...Array.from({ length: 64 }, () => []), answer]
    expect(await over.decisions.rerank(rerank(1))).toBeNull()
    expect(over.log.filter(step => step === 'readNext')).toHaveLength(64)
    expect(over.only().acknowledged).toHaveLength(1)
  })

  it('answers null, closes the read and acknowledges when a read fails, ends early, or was taken before', async () => {
    const pages = [[], sealed({ best: { type: 'choice', choice: 'e1' } })]
    const failing = world()
    failing.state.next.pages = pages
    failing.state.fail.add('readNext')
    const ended = world()
    ended.state.next.pages = pages
    ended.state.endsAt = 1
    const unopened = world()
    unopened.state.fail.add('beginRead')
    for (const w of [failing, ended, unopened]) {
      await expect(w.decisions.rerank(rerank())).resolves.toBeNull()
      expect(w.only().acknowledged).toHaveLength(1)
    }
    expect([failing, ended].map(w => w.closed.length)).toEqual([1, 1])
    const taken = world()
    taken.state.acknowledgedBefore = true
    await expect(taken.decisions.rerank(rerank())).resolves.toBeNull()
    expect(taken.log).toEqual(['prepare', 'admit', 'inspect', 'beginRead', 'acknowledge'])
  })
})

describe('the question a rerank asks', () => {
  it('names each candidate by an id of its own, offers none, and asks for any role when none is given', () => {
    expect(rerankAsk(rerank()).ask).toEqual(ASK)
    expect(rerankAsk({ ...rerank(), role: null }).ask.state).toEqual({
      ...ASK.state,
      preferred_role: 'any',
    })
  })

  it('asks about at most 32 candidates', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      ref: `r${String(i)}`,
      role: 'link',
      name: `n${String(i)}`,
      states: [],
    }))
    const { ask, refById } = rerankAsk({ ...rerank(), candidates: many })
    expect(refById.size).toBe(32)
    expect(refById.get('e32')).toBe('r31')
    const best = ask.questions['best']
    expect(best?.type === 'choice' && Object.keys(best.criteria)).toHaveLength(33)
  })
})

describe('the ranking an answer gives', () => {
  it('orders by probability, leaves out none and ids it never asked about, and keeps to the limit', () => {
    const { refById } = rerankAsk(rerank())
    const answer = {
      type: 'choice',
      choice: 'e2',
      probabilities: { e1: 0.3, none: 0.5, e2: 0.2 },
    } as const
    expect(rankedRefs(answer, refById, 2)).toEqual(['1.1~0~1', '1.1~0~2'])
    expect(rankedRefs(answer, refById, 1)).toEqual(['1.1~0~1'])
    expect(rankedRefs(answer, refById, 0)).toEqual(['1.1~0~1'])
    const stray = { type: 'choice', choice: 'e9', probabilities: { e9: 0.9, e2: 0.1 } } as const
    expect(rankedRefs(stray, refById, 2)).toEqual(['1.1~0~2'])
  })

  it('takes the choice when there are no probabilities; none is no ref; not a choice is null', () => {
    const { refById } = rerankAsk(rerank())
    expect(rankedRefs({ type: 'choice', choice: 'e2' }, refById, 3)).toEqual(['1.1~0~2'])
    expect(rankedRefs({ type: 'choice', choice: 'none' }, refById, 3)).toEqual([])
    expect(rankedRefs({ type: 'refusal' }, refById, 3)).toBeNull()
    expect(rankedRefs(undefined, refById, 3)).toBeNull()
  })
})

describe('the consumer, the source and the proof of a handoff', () => {
  const call = 'mcall_browser_x' as ModelCallId
  const result = 'v1' as ResultVersion
  const consumer = { owner: OWNER, work: 's', position: 'p', purpose: 'rerank' }

  it('are named after this member', () => {
    expect(BROWSER_DECISIONS_CONSUMER).toBe(OWNER)
    expect(BROWSER_DECISIONS_SOURCE).toEqual({
      owner: OWNER,
      name: 'rerank-request',
      revision: '1',
      digest: sha256(`${OWNER}:rerank-request/1`),
    })
    expect(rerankCompletion(call, result)).toEqual({
      owner: OWNER,
      record: call,
      revision: '1',
      digest: sha256(`${call}/${result}`),
    })
  })

  it('holds only for this owner, a processed acknowledgement and the completion of that call and version', () => {
    const completion = rerankCompletion(call, result)
    const processed = { kind: 'processed', completion }
    expect(verifyRerankHandoff({ call, result, consumer, evidence: processed })).toEqual(completion)
    const other = { ...consumer, owner: 'other' }
    expect(verifyRerankHandoff({ call, result, consumer: other, evidence: processed })).toBeNull()
    const retained = { kind: 'retained', completion }
    expect(verifyRerankHandoff({ call, result, consumer, evidence: retained })).toBeNull()
    const v2 = 'v2' as ResultVersion
    expect(verifyRerankHandoff({ call, result: v2, consumer, evidence: processed })).toBeNull()
    expect(
      verifyRerankHandoff({ call, result, consumer, evidence: { kind: 'processed' } }),
    ).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import type { ModelCallId, ResultVersion } from '@omne-harness/model-contract'
import {
  decisionCompletion,
  GOAL_DECISIONS_CONSUMER,
  GOAL_DECISIONS_SOURCE,
  verifyDecisionHandoff,
} from '../src/index.ts'
import { ANSWERS, ask, PRINCIPAL, TENANT, world } from './world.ts'

describe('one decision call of a judging', () => {
  it('is prepared for its model, admitted under identities derived from what is asked, read and acknowledged', async () => {
    const w = world()
    expect(await w.decisions.ask(ask())).toEqual(ANSWERS)
    expect(w.log).toEqual([
      'inspect',
      'prepare',
      'admit',
      'inspect',
      'beginRead',
      'closeRead',
      'acknowledge',
    ])
    const [prepared] = w.prepared
    expect(prepared).toMatchObject({
      principal: PRINCIPAL,
      model: 'openai/gpt-6-luna-decisions',
      ask: ask().request,
      source: GOAL_DECISIONS_SOURCE,
    })
    const [id] = [...w.calls.keys()]
    expect(id).toMatch(/^mcall_goal_[0-9a-f]{40}$/u)
    expect(w.only().consumer).toEqual({
      owner: GOAL_DECISIONS_CONSUMER,
      work: 'session-1',
      position: '1.1.0/0/0/0',
      purpose: 'judge',
    })
    expect(w.only().acknowledged).toEqual([
      {
        result: 'v1',
        evidence: {
          kind: 'processed',
          completion: decisionCompletion(id as ModelCallId, 'v1' as ResultVersion),
        },
      },
    ])
  })

  it('is another call under another identity, another session or another tenant', async () => {
    const w = world()
    await w.decisions.ask(ask())
    await w.decisions.ask(ask({ identity: '1.1.0/0/0/1' }))
    await w.decisions.ask(ask({ session: 'session-2' }))
    expect(w.calls.size).toBe(3)
  })
})

describe('what a decision call stands on', () => {
  it('gives no answer for a text that names no tenant, or a caller that is no principal of Model: nothing is asked', async () => {
    const w = world()
    const caller = { tenant: 'not-a-tenant', subject: PRINCIPAL }
    expect(await w.decisions.ask(ask({ caller }))).toBeNull()
    const stranger = { tenant: TENANT, subject: { subject: 'somebody else' } }
    expect(await w.decisions.ask(ask({ caller: stranger }))).toBeNull()
    expect(w.log).toEqual([])
  })
})

describe('the proof of a handoff', () => {
  const call = 'mcall_goal_0123456789abcdef0123456789abcdef01234567' as ModelCallId
  const result = 'v1' as ResultVersion
  const consumer = { owner: GOAL_DECISIONS_CONSUMER, work: 's', position: 'p', purpose: 'judge' }
  const completion = decisionCompletion(call, result)
  const given = { call, result, consumer, evidence: { kind: 'processed', completion } }

  it('names the call under the owner of the decisions, and the source of a request by its name and revision', () => {
    expect(completion).toMatchObject({
      owner: '@omne-harness/goal-decisions',
      record: call,
      revision: '1',
    })
    expect(completion.digest).toMatch(/^[0-9a-f]{64}$/u)
    expect(decisionCompletion(call, 'v2' as ResultVersion).digest).not.toBe(completion.digest)
    expect(GOAL_DECISIONS_SOURCE).toMatchObject({
      owner: '@omne-harness/goal-decisions',
      name: 'judge-request',
      revision: '1',
    })
    expect(GOAL_DECISIONS_SOURCE.digest).toMatch(/^[0-9a-f]{64}$/u)
  })

  it('is accepted for the call and the result it names', () => {
    expect(verifyDecisionHandoff(given)).toEqual(completion)
  })

  it('is refused for another owner, another kind of evidence, another call or another result', () => {
    const other = { ...consumer, owner: '@omne-harness/agent' }
    expect(verifyDecisionHandoff({ ...given, consumer: other })).toBeNull()
    expect(verifyDecisionHandoff({ ...given, evidence: { kind: 'retained' } })).toBeNull()
    expect(
      verifyDecisionHandoff({ ...given, evidence: { kind: 'retained', completion } }),
    ).toBeNull()
    expect(verifyDecisionHandoff({ ...given, result: 'v2' as ResultVersion })).toBeNull()
    const another = `${call.slice(0, -1)}8` as ModelCallId
    expect(verifyDecisionHandoff({ ...given, call: another })).toBeNull()
  })
})

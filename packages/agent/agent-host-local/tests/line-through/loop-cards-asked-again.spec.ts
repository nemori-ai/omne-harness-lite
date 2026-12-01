// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AdmissionDecision,
  DecisionCardDraft,
  ExtensionInvocationMode,
  LoopData,
  LoopExtensionDeclaration,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import { testEvidence } from '@omne-harness/agent/testing'
import { succeed } from '@omne-harness/operation-result'
import { answered, appendedTo, openLoop, PENDING, seatPerson, waitingOn } from './loop-world.ts'
import {
  replyText,
  toolCallBlock,
  type ModelScript,
  type W2Options,
  type W2World,
} from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const reads = () => ({ content: [replyText('readme', 'the readme says hello')] })

type Reply = Readonly<{ actions: readonly Readonly<{ id: string }>[] }>
const heard: LoopData[] = []
const worker: LoopScript = async call => {
  heard.splice(0)
  await call('take')
  let reply = (await call('model')) as Reply
  while (reply.actions.length > 0) {
    heard.push(await call('act', { ids: reply.actions.map(action => action.id) }))
    reply = (await call('model')) as Reply
  }
  return call('finish')
}

const calling =
  (...ids: string[]): ModelScript =>
  input =>
    input.index === 0
      ? { parts: ids.map(id => toolCallBlock(id)), reason: 'tool-suggestions' }
      : { parts: [replyText('said', 'done')], reason: 'stop' }

const RELEASE: DecisionCardDraft = {
  explanation: 'read the readme?',
  options: [{ id: 'allow-once', label: 'Allow once' }],
  about: { position: 'before_action' },
}
const GO_ON: DecisionCardDraft = {
  explanation: 'go on?',
  options: [
    { id: 'go', label: 'Go on' },
    { id: 'block', label: 'Stop it' },
  ],
  about: { position: 'before_action' },
}
const allow: AdmissionDecision = { kind: 'allow', evidence: testEvidence('admission/allow') }
const ask: AdmissionDecision = {
  kind: 'need-decision',
  card: RELEASE,
  evidence: testEvidence('admission/ask'),
}

const GUARD: LoopExtensionDeclaration = {
  name: 'guard',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'guard' },
}
const VERSION = { owner: 'test', name: 'member', revision: '1', digest: 'test:member' }
const BASIS = { owner: 'test', record: 'enabled', revision: '1', digest: 'test:enabled' }
const guardAtBeforeAction: W2Options['enabledExtensions'] = {
  async read(input) {
    const members =
      input.position === 'before_action' ? [{ declaration: GUARD, implementation: VERSION }] : []
    return succeed({ members, basis: BASIS })
  },
}

/** A member before each action: fresh it asks `GO_ON`; replayed with the answer, `replayed` says what it concludes. */
async function openGuarded(replayed: () => LoopData) {
  const w = await openLoop(worlds, worker, {
    model: calling('call-read'),
    tool: reads,
    enabledExtensions: guardAtBeforeAction,
  })
  seatPerson(w, { presented: new Map(), reply: PENDING })
  const modes: ExtensionInvocationMode['kind'][] = []
  w.extensions.always(async () =>
    succeed({
      implementation: VERSION,
      invoke: async (_input: unknown, _signal: AbortSignal, mode: ExtensionInvocationMode) => {
        modes.push(mode.kind)
        const value = mode.kind === 'fresh' ? { kind: 'ask', card: GO_ON } : replayed()
        return { kind: 'output' as const, value }
      },
    }),
  )
  return { w, modes, landed: appendedTo(w) }
}

const isAdmission = (passage: unknown) => String(passage).endsWith('/admission')
const kinds = (landed: readonly LoopRecordEntry[], kind: LoopRecordEntry['kind']) =>
  landed.filter(entry => entry.kind === kind)

describe('a batch whose answer asks the actions still waiting again (Agent SPEC 242)', () => {
  it('asks them again in one pass of their own, apart from the pass that carried the answer', async () => {
    const w = await openLoop(worlds, worker, {
      model: calling('call-a', 'call-b', 'call-c'),
      tool: reads,
    })
    const landed = appendedTo(w)
    seatPerson(w, { presented: new Map(), reply: PENDING })
    let released = false
    w.admission.always(async input => {
      if (input.decision !== null) released = true
      return succeed(released ? allow : ask)
    })
    w.cards.invalidate.always(async input =>
      succeed(
        input.cards.map(card => ({
          card,
          reply: { kind: 'invalidated' as const, evidence: input.reason },
        })),
      ),
    )
    let spoke = false
    w.cards.read.always(async input =>
      succeed(
        spoke && String(input.card.record).includes('/0/admission/')
          ? answered('allow-once')
          : PENDING,
      ),
    )
    await w.createSession('loop-batch-asked-again')
    const round = w.runRound(1, 'read three times', 30_000)
    await w.until(async () => (await waitingOn(w)).length === 3, 15_000)
    const before = w.admission.calls.length
    spoke = true
    w.cards.changes.emit()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(3)
    const asked = w.admission.calls.slice(before)
    const carried = asked.filter(input => input.decision !== null)
    const again = asked.filter(input => input.decision === null)
    expect(carried.map(input => String(input.action).slice(-1))).toEqual(['0'])
    expect(again.map(input => String(input.action).slice(-1))).toEqual(['1', '2'])
    const passes = again.map(input => input.batch?.pass)
    expect(passes[0]).toEqual(expect.any(String))
    expect(new Set(passes).size).toBe(1)
    expect(passes[0]).not.toBe(carried[0]?.batch?.pass)
    expect(new Set(w.admission.calls.map(input => input.batch?.id)).size).toBe(1)
    expect(kinds(landed, 'card-closed')).toMatchObject([
      { why: 'superseded' },
      { why: 'superseded' },
    ])
  })
})

describe('a member replayed with the answer that asks the same card again (Agent SPEC 303)', () => {
  it('is shown no second card: its call ends errored, and as its veto the action is denied', async () => {
    const { w, modes, landed } = await openGuarded(() => ({ kind: 'ask', card: GO_ON }))
    w.cards.read.always(async () => succeed(answered('go')))
    w.admission.always(async () => succeed(allow))
    await w.createSession('loop-member-asks-again')
    await w.runRound(1, 'what does the readme say', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.cards.present.calls).toHaveLength(1)
    expect(modes).toEqual(['fresh', 'replay'])
    const concluded = kinds(landed, 'agent-member').map(entry =>
      entry.kind === 'agent-member' ? entry.conclusion : null,
    )
    expect(concluded).toContainEqual(
      expect.objectContaining({ skipped: 'errored', error: 'replayInconsistent' }),
    )
    expect(w.admission.calls).toHaveLength(0)
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(heard).toMatchObject([
      { outcomes: [{ id: 'call-read', kind: 'denied', text: 'replayInconsistent' }] },
    ])
  })
})

describe("a person who agreed on a member's card is no release (Agent SPEC 238)", () => {
  async function agreed(name: string, judge: (answered: boolean) => AdmissionDecision) {
    const { w, modes } = await openGuarded(() => ({ kind: 'observed' }))
    w.cards.read.always(async input =>
      succeed(
        answered(String(input.card.record).includes('/admission/round/') ? 'allow-once' : 'go'),
      ),
    )
    w.admission.always(async input => succeed(judge(input.decision !== null)))
    await w.createSession(name)
    await w.runRound(1, 'what does the readme say', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(modes).toEqual(['fresh', 'replay'])
    expect(w.admission.calls[0]?.decision).toBeNull()
    return w
  }

  it('admission still asks for its release card, and the call runs once the person answers that one', async () => {
    const w = await agreed('loop-member-agreed-release', decided => (decided ? allow : ask))
    expect(w.cards.present.calls.map(input => isAdmission(input.passage))).toEqual([false, true])
    expect(w.admission.calls).toMatchObject([
      { decision: null },
      { decision: { answer: { kind: 'chosen', option: 'allow-once' } } },
    ])
    expect(w.tools.invoke.calls).toHaveLength(1)
  })

  it('a capability admission prohibits is still denied', async () => {
    const w = await agreed('loop-member-agreed-prohibited', () => ({
      kind: 'deny',
      category: 'prohibited',
      reason: 'the tenant prohibits this tool',
      evidence: testEvidence('admission/prohibited'),
    }))
    expect(w.cards.present.calls).toHaveLength(1)
    expect(w.admission.calls).toHaveLength(1)
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(heard).toMatchObject([{ outcomes: [{ id: 'call-read', kind: 'denied' }] }])
  })
})

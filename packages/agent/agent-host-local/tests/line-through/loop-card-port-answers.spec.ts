// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import {
  decodeAgentOperationId,
  type AdmissionDecision,
  type CardReply,
  type DecisionCardDraft,
  type DurableEvidence,
  type Failure,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { reactLoop } from '@omne-harness/agent-contract/testing'
import { testEvidence } from '@omne-harness/agent/testing'
import type { AgentExecutionId } from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  answered,
  appendedTo,
  askingAdmission,
  cancelRun,
  entriesOf,
  loopJournal,
  openLoop,
  PENDING,
  seatPerson,
  waitingOn,
  type Person,
  heardBy,
} from './loop-world.ts'
import { ok } from './world.ts'
import { replyText, toolCallBlock, type ModelScript, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const QUESTION = 'what does the readme say'
const reads = () => ({ content: [replyText('readme', 'the readme says hello')] })

const worker = reactLoop({ hear: 'act' })

const calling =
  (...ids: string[]): ModelScript =>
  input =>
    input.index === 0
      ? { parts: ids.map(id => toolCallBlock(id)), reason: 'tool-suggestions' }
      : { parts: [replyText('said', 'done')], reason: 'stop' }

const LICENSE = JSON.stringify({ path: 'LICENSE' })
const RELEASE: DecisionCardDraft = {
  explanation: 'read the readme?',
  options: [
    { id: 'allow-once', label: 'Allow once' },
    { id: 'narrow', label: 'Read the licence instead' },
  ],
  about: { position: 'before_action' },
  proposedRewrite: { option: 'narrow', effectiveArguments: LICENSE },
}
const RULE =
  'The tool call did not run: a rule or a prohibition does not allow it. Making it again will not help: take another way, or tell the person what you need it for.'
const CLOSED =
  'The tool call did not run: its approval card was closed before the person answered. Nobody refused it: say in your reply what you wanted to do, and ask whether to go on.'

const seated = (reply: CardReply = PENDING): Person => ({ presented: new Map(), reply })
const operation = (name: string) => ok(decodeAgentOperationId(name))
const LOST = fail<Failure>({ kind: 'commit-unknown', operation: operation('present-lost') })
const cardsOf = (input: Readonly<{ requests: readonly Readonly<{ identity: string }>[] }>) =>
  input.requests.map(request => testEvidence(`card/${request.identity}`))
const ofFirst = (passage: unknown) => String(passage).endsWith('/0/admission')
const withdrawing = (w: W2World) =>
  w.cards.invalidate.always(async input =>
    succeed(
      input.cards.map(card => ({
        card,
        reply: { kind: 'invalidated' as const, evidence: input.reason },
      })),
    ),
  )

async function openWorker(model: ModelScript, person: Person) {
  const w = await openLoop(worlds, worker, { model, tool: reads })
  seatPerson(w, person)
  return { w, landed: appendedTo(w) }
}

const kinds = (landed: readonly LoopRecordEntry[], ...wanted: LoopRecordEntry['kind'][]) =>
  landed.filter(entry => wanted.includes(entry.kind))

/** Each tool message the model reads, by the call it answers: its blocks as kinds, the texts as said. */
async function toolTexts(w: W2World): Promise<Record<string, readonly string[]>> {
  return Object.fromEntries(
    (await w.modelView()).flatMap(message => {
      if (message.role !== 'tool') return []
      const call = message.blocks.flatMap(block =>
        block.kind === 'tool_result' ? [block.callId] : [],
      )
      return [
        [
          String(call[0]),
          message.blocks.map(block => (block.kind === 'text' ? block.text : block.kind)),
        ],
      ]
    }),
  )
}

describe('the tool message of a denial, fixed by its category (Agent SPEC 244)', () => {
  it('says a rule denial and a card closed unanswered each in its own words, and carries no words of the person', async () => {
    const remark: CardReply = {
      kind: 'remark',
      text: 'Use port 8081.',
      evidence: testEvidence('remark'),
    }
    const { w } = await openWorker(calling('call-a', 'call-b'), seated())
    w.cards.read.always(async input =>
      succeed(
        String(input.card.record).includes('/0/admission/')
          ? remark
          : { kind: 'invalidated', evidence: testEvidence('closed') },
      ),
    )
    w.admission.always(async input =>
      succeed(
        input.decision === null
          ? { kind: 'need-decision', card: RELEASE, evidence: testEvidence('admission/asks') }
          : {
              kind: 'deny',
              category: 'rule',
              reason: 'not here',
              evidence: testEvidence('admission/rule'),
            },
      ),
    )
    await w.createSession('loop-denial-words')
    await w.runRound(1, QUESTION, 60_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(0)
    const decided = w.admission.calls.filter(input => input.decision !== null)
    expect(decided.map(input => input.decision?.answer)).toEqual([remark])
    expect(await toolTexts(w)).toEqual({
      'call-a': ['tool_result', RULE],
      'call-b': ['tool_result', CLOSED],
    })
  })
})

describe('a person who chooses an option the rewrite is not bound to (Agent SPEC 241)', () => {
  it('leaves the effective arguments as they were: for admission and for the call that goes out', async () => {
    const { w } = await openWorker(calling('call-read'), seated(answered('allow-once')))
    askingAdmission(w, RELEASE)
    await w.createSession('loop-card-unbound-option')
    await w.runRound(1, QUESTION, 60_000)
    expect(await w.lastOutcome()).toBe('completed')
    const [first, second] = w.admission.calls
    expect(second).toMatchObject({ decision: { answer: { kind: 'chosen', option: 'allow-once' } } })
    expect(second?.effectiveArguments).toBe(first?.effectiveArguments)
    expect(second?.effectiveArguments).not.toBe(LICENSE)
    expect(w.toolRequests.map(request => request.arguments.effective)).toEqual([
      first?.effectiveArguments,
    ])
    expect(w.tools.invoke.calls).toHaveLength(1)
  })
})

describe('a present whose result is not known (Agent SPEC 303)', () => {
  const sameRequest = (w: W2World) => {
    const [presented] = w.cards.present.calls
    return {
      passage: presented?.passage,
      round: presented?.round,
      original: presented?.original,
      requests: presented?.requests,
    }
  }

  it('is looked up by its saved round and whole request, not presented again, and the person is waited for', async () => {
    const person = seated()
    const { w } = await openWorker(calling('call-read'), person)
    askingAdmission(w, RELEASE)
    w.cards.present.always(async () => LOST)
    w.cards.lookup.always(async input => succeed({ kind: 'presented', cards: cardsOf(input) }))
    await w.createSession('loop-card-present-lost')
    const round = w.runRound(1, QUESTION, 60_000)
    await w.until(async () => (await waitingOn(w)).length === 1)
    expect(w.cards.present.calls).toHaveLength(1)
    expect(w.cards.lookup.calls).toEqual([
      expect.objectContaining({ execution: await w.execution(), ...sameRequest(w) }),
    ])
    person.reply = answered('allow-once')
    w.cards.changes.emit()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.cards.present.calls).toHaveLength(1)
    expect(w.tools.invoke.calls).toHaveLength(1)
  })

  it('waits on the card port while the lookup does not know either: no person is asked, nothing is presented again', async () => {
    const { w, landed } = await openWorker(calling('call-read'), seated(answered('allow-once')))
    askingAdmission(w, RELEASE)
    let known = false
    w.cards.present.always(async () => LOST)
    w.cards.lookup.always(async input =>
      succeed(known ? { kind: 'presented', cards: cardsOf(input) } : { kind: 'unknown' }),
    )
    await w.createSession('loop-card-lookup-unknown')
    const round = w.runRound(1, QUESTION, 60_000)
    await w.until(() => w.cards.lookup.calls.length >= 3)
    expect(w.cards.present.calls).toHaveLength(1)
    expect(w.cards.read.calls).toHaveLength(0)
    expect(await waitingOn(w)).toEqual([])
    expect(kinds(landed, 'card-presented', 'card-closed', 'finished')).toEqual([])
    for (const looked of w.cards.lookup.calls) expect(looked).toMatchObject(sameRequest(w))
    known = true
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.cards.present.calls).toHaveLength(1)
    expect(w.tools.invoke.calls).toHaveLength(1)
  })

  it('presents the same request again once the lookup finds the cards were never presented', async () => {
    const { w } = await openWorker(calling('call-read'), seated(answered('allow-once')))
    askingAdmission(w, RELEASE)
    w.cards.present.once(async () => LOST)
    await w.createSession('loop-card-not-presented')
    await w.runRound(1, QUESTION, 60_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.cards.lookup.calls).toHaveLength(1)
    expect(w.cards.present.calls).toHaveLength(2)
    expect(w.cards.present.calls[1]).toMatchObject(sameRequest(w))
    expect(w.tools.invoke.calls).toHaveLength(1)
  })
})

describe('a card port that is not there when a round is presented', () => {
  const DOWN = fail<Failure>({
    kind: 'unavailable',
    owner: 'agentDecisionCards',
    diagnostic: 'stopping',
  })

  it('is handed the same round again once it is back: nothing was presented, so nothing is looked up', async () => {
    const { w } = await openWorker(calling('call-read'), seated(answered('allow-once')))
    askingAdmission(w, RELEASE)
    let isDown = true
    w.cards.present.always(async input => (isDown ? DOWN : succeed(cardsOf(input))))
    await w.createSession('loop-card-port-down')
    const round = w.runRound(1, QUESTION, 60_000)
    await w.until(() => w.cards.present.calls.length >= 3)
    isDown = false
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.cards.lookup.calls).toHaveLength(0)
    expect(new Set(w.cards.present.calls.map(input => String(input.round))).size).toBe(1)
    expect(w.tools.invoke.calls).toHaveLength(1)
  })

  it('leaves nothing to withdraw when the run is cancelled meanwhile', async () => {
    const { w, landed } = await openWorker(calling('call-read'), seated())
    askingAdmission(w, RELEASE)
    w.cards.present.always(async () => DOWN)
    await w.createSession('loop-card-port-down-cancel')
    await w.accept('in-1', QUESTION)
    await w.until(() => w.cards.present.calls.length >= 1)
    await cancelRun(w, 'cancel-1')
    await w.until(() => kinds(landed, 'finished').length === 1)
    expect(w.cards.invalidate.calls).toHaveLength(0)
    expect(kinds(landed, 'card-closed')).toMatchObject([{ why: 'cancelled' }])
  })
})

describe('a batch while one of its rounds has no certain result (Agent SPEC 239, 303)', () => {
  it('judges and sends nothing, and presents that round no second time; both go out once it is known', async () => {
    const { w, landed } = await openWorker(
      calling('call-a', 'call-b'),
      seated(answered('allow-once')),
    )
    const allow: AdmissionDecision = { kind: 'allow', evidence: testEvidence('admission/allow') }
    w.admission.always(async input =>
      succeed(
        input.decision === null
          ? { kind: 'need-decision', card: RELEASE, evidence: testEvidence('admission/asks') }
          : allow,
      ),
    )
    let known = false
    w.cards.present.always(async input => (ofFirst(input.passage) ? LOST : succeed(cardsOf(input))))
    w.cards.lookup.always(async input =>
      succeed(known ? { kind: 'presented', cards: cardsOf(input) } : { kind: 'unknown' }),
    )
    await w.createSession('loop-batch-card-unknown')
    const round = w.runRound(1, 'read twice', 60_000)
    await w.until(() => kinds(landed, 'card-answered').length === 1)
    const looked = w.cards.lookup.calls.length
    await w.until(() => w.cards.lookup.calls.length >= looked + 3)
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(kinds(landed, 'judged')).toEqual([])
    expect(w.cards.present.calls.filter(input => ofFirst(input.passage))).toHaveLength(1)
    known = true
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(2)
    expect(kinds(landed, 'judged')).toMatchObject([
      { verdict: { kind: 'allowed' } },
      { verdict: { kind: 'allowed' } },
    ])
    expect(w.cards.present.calls.filter(input => ofFirst(input.passage))).toHaveLength(1)
  })
})

describe('cards the port refuses for certain (Agent SPEC 243, 244)', () => {
  it.each<Failure>([
    { kind: 'conflict', operation: operation('present-conflict') },
    { kind: 'invalid', field: 'requests', reason: 'no card fits' },
    { kind: 'denied', action: 'present' },
  ])(
    'close the round refused, deny the action as closed unanswered and wait for no person ($kind)',
    async failure => {
      const { w, landed } = await openWorker(calling('call-read'), seated())
      askingAdmission(w, RELEASE)
      w.cards.present.always(async () => fail(failure))
      await w.createSession(`loop-card-refused-${failure.kind}`)
      await w.runRound(1, QUESTION, 60_000)
      expect(await w.lastOutcome()).toBe('completed')
      expect(w.admission.calls).toHaveLength(1)
      expect(w.cards.read.calls).toHaveLength(0)
      expect(w.tools.invoke.calls).toHaveLength(0)
      expect(kinds(landed, 'card-closed')).toMatchObject([{ why: 'refused' }])
      expect(kinds(landed, 'judged')).toMatchObject([
        { verdict: { kind: 'denied', category: 'card-closed' } },
      ])
      expect(heardBy(w)).toMatchObject([{ outcomes: [{ id: 'call-read', kind: 'denied' }] }])
      expect((await toolTexts(w))['call-read']).toEqual(['tool_result', CLOSED])
      expect(await waitingOn(w)).toEqual([])
    },
  )
})

describe('a cancel while a present has no certain result (Agent SPEC 243, 303)', () => {
  type Lookup = Parameters<W2World['cards']['lookup']['always']>[0]

  // The lookup does not know until the cancel is on the record; from then on it answers `atCancel`.
  async function cancelWhileUnknown(name: string, atCancel: Lookup) {
    const { w, landed } = await openWorker(calling('call-read'), seated())
    askingAdmission(w, RELEASE)
    withdrawing(w)
    const cancelled = async (input: Readonly<{ execution: AgentExecutionId }>) => {
      const read = await loopJournal(w).loadLoop({ ...w.agentAccess, execution: input.execution })
      return 'ok' in read && read.ok.controls.some(control => control.command.kind === 'cancel')
    }
    // The card owner checks the fence where it presents: after the cancel it presents nothing (Agent SPEC 316).
    let presentedBefore = 0
    w.cards.present.always(async input => {
      if (await cancelled(input.advance)) return fail({ kind: 'stale-advance' }) as never
      presentedBefore += 1
      return LOST
    })
    let afterCancel = 0
    w.cards.lookup.always(async input => {
      if (!(await cancelled(input))) return succeed({ kind: 'unknown' })
      afterCancel += 1
      return atCancel(input)
    })
    await w.createSession(name)
    await w.accept('in-1', QUESTION)
    await w.until(() => w.cards.lookup.calls.length >= 1)
    await cancelRun(w, 'cancel-1')
    return { w, landed, afterCancel: () => afterCancel, presentedBefore: () => presentedBefore }
  }

  const ended = async (w: W2World, landed: readonly LoopRecordEntry[]) => {
    await w.until(() => kinds(landed, 'finished').length === 1)
    expect(kinds(landed, 'card-closed', 'finished')).toMatchObject([
      { kind: 'card-closed', why: 'cancelled' },
      { kind: 'finished', outcome: { kind: 'cancelled' } },
    ])
  }

  it('looks the card up first and withdraws the cards it finds', async () => {
    const found: readonly DurableEvidence[] = [testEvidence('card/found')]
    const { w, landed, presentedBefore } = await cancelWhileUnknown('loop-cancel-found', async () =>
      succeed({ kind: 'presented', cards: found }),
    )
    await ended(w, landed)
    expect(w.cards.invalidate.calls.map(input => input.cards)).toEqual([found])
    expect(presentedBefore()).toBe(1)
  })

  it('withdraws nothing when the lookup finds the card was never presented, and ends cancelled', async () => {
    const { w, landed, presentedBefore } = await cancelWhileUnknown(
      'loop-cancel-absent',
      async () => succeed({ kind: 'not-presented', exclusion: testEvidence('excluded') }),
    )
    await ended(w, landed)
    expect(w.cards.invalidate.calls).toHaveLength(0)
    expect(presentedBefore()).toBe(1)
  })

  it('does not end while it cannot know whether the card exists, and ends once it can', async () => {
    let known = false
    const { w, landed, afterCancel } = await cancelWhileUnknown(
      'loop-cancel-unknown',
      async input =>
        succeed(known ? { kind: 'presented', cards: cardsOf(input) } : { kind: 'unknown' }),
    )
    await w.until(() => afterCancel() >= 3)
    expect(kinds(landed, 'cancelled', 'card-closed', 'finished')).toEqual([])
    expect(await entriesOf(w, await w.execution())).toContainEqual(
      expect.objectContaining({ kind: 'card-opened' }),
    )
    expect(w.cards.invalidate.calls).toHaveLength(0)
    known = true
    await ended(w, landed)
    expect(w.cards.invalidate.calls).toHaveLength(1)
  })
})

describe('a cancel whose card the port cannot withdraw now (Agent SPEC 243)', () => {
  it('keeps the card open on the record and ends nothing; it withdraws by the same operation once the port is back', async () => {
    const { w, landed } = await openWorker(calling('call-read'), seated())
    askingAdmission(w, RELEASE)
    let down = true
    w.cards.invalidate.always(async input =>
      down
        ? fail({ kind: 'unavailable', owner: 'agentDecisionCards', diagnostic: 'down' })
        : succeed(
            input.cards.map(card => ({
              card,
              reply: { kind: 'invalidated' as const, evidence: input.reason },
            })),
          ),
    )
    await w.createSession('loop-card-withdraw-down')
    await w.accept('in-1', QUESTION)
    await w.until(async () => (await waitingOn(w)).length === 1)
    await cancelRun(w, 'cancel-1')
    await w.until(() => w.cards.invalidate.calls.length >= 3)
    expect(kinds(landed, 'cancelled', 'card-closed', 'finished')).toEqual([])
    const open = await entriesOf(w, await w.execution())
    expect(open.filter(entry => entry.kind.startsWith('card-')).map(entry => entry.kind)).toEqual([
      'card-opened',
      'card-presented',
    ])
    down = false
    await w.until(() => kinds(landed, 'finished').length === 1)
    const operations = new Set(w.cards.invalidate.calls.map(input => String(input.operation)))
    const reasons = new Set(w.cards.invalidate.calls.map(input => JSON.stringify(input.reason)))
    expect([operations.size, reasons.size]).toEqual([1, 1])
    expect(kinds(landed, 'card-closed', 'finished')).toMatchObject([
      { kind: 'card-closed', why: 'cancelled' },
      { kind: 'finished', outcome: { kind: 'cancelled' } },
    ])
  })
})

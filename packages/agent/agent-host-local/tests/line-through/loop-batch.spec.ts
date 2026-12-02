// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AdmissionDecision,
  DecisionCardDraft,
  LoopData,
  LoopExtensionDeclaration,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import {
  createScriptedMessageHandoff,
  testAdoption,
  testEvidence,
} from '@omne-harness/agent/testing'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  answered,
  appendedTo,
  cancelRun,
  openLoop,
  PENDING,
  seatPerson,
  waitingOn,
  type Person,
} from './loop-world.ts'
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

const README = 'the readme says hello'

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

function twoCalls(): ModelScript {
  let asked = 0
  return () => {
    asked += 1
    return asked === 1
      ? { parts: [toolCallBlock('call-a'), toolCallBlock('call-b')], reason: 'tool-suggestions' }
      : { parts: [replyText('said', 'done')], reason: 'stop' }
  }
}

const CARD: DecisionCardDraft = {
  explanation: 'let it read?',
  options: [
    { id: 'allow-once', label: 'Allow once' },
    { id: 'deny-once', label: 'Deny once' },
  ],
  about: { position: 'before_action' },
}

type Admit = Parameters<W2World['admission']['always']>[0] extends (input: infer I) => unknown
  ? I
  : never
const second = (input: Admit) => String(input.action).endsWith('/1')
const allow: AdmissionDecision = { kind: 'allow', evidence: testEvidence('admission/allow') }
const ask: AdmissionDecision = {
  kind: 'need-decision',
  card: CARD,
  evidence: testEvidence('admission/ask'),
}

async function openBatch(
  person: Person,
  admit: (input: Admit) => AdmissionDecision,
  tool: () => Readonly<{ content: readonly unknown[]; delayMs?: number }> = () => ({
    content: [replyText('readme', README)],
  }),
) {
  const w = await openLoop(worlds, worker, { model: twoCalls(), tool: tool as never })
  seatPerson(w, person)
  w.admission.always(async input => succeed(admit(input)))
  return { w, landed: appendedTo(w) }
}

const judged = (landed: readonly LoopRecordEntry[]) =>
  landed.flatMap(entry =>
    entry.kind === 'judged' ? [`${entry.action.slice(-1)}:${entry.verdict.kind}`] : [],
  )

describe('a batch admission cannot judge now', () => {
  it('saves nothing from that pass: no verdict and no card, and the whole batch is asked again', async () => {
    let unavailable = 1
    const { w, landed } = await openBatch({ presented: new Map(), reply: PENDING }, input => {
      if (second(input) && unavailable > 0) {
        unavailable -= 1
        return { kind: 'unavailable', diagnostic: 'the policy is not readable now' }
      }
      return allow
    })
    await w.createSession('loop-batch-wait')
    await w.runRound(1, 'read twice', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.admission.calls.map(input => String(input.action).slice(-1))).toEqual([
      '0',
      '1',
      '0',
      '1',
    ])
    expect(judged(landed)).toEqual(['0:allowed', '1:allowed'])
    expect(w.tools.invoke.calls).toHaveLength(2)
  })
})

describe('a batch admission cannot decide', () => {
  it('refuses every action of the batch and withdraws the card a person still has', async () => {
    const person: Person = { presented: new Map(), reply: PENDING }
    const { w, landed } = await openBatch(person, input =>
      input.decision === null
        ? ask
        : second(input)
          ? { kind: 'undecidable', diagnostic: 'no rule matches this deployment' }
          : allow,
    )
    w.cards.invalidate.always(async input =>
      succeed(
        input.cards.map(card => ({
          card,
          reply: { kind: 'invalidated' as const, evidence: input.reason },
        })),
      ),
    )
    let answeredB = false
    w.cards.read.always(async input => {
      const isB = String(input.card.record).includes('/tool/1/')
      if (isB && answeredB) return succeed(answered('allow-once'))
      return succeed(PENDING)
    })
    await w.createSession('loop-batch-undecidable')
    const round = w.runRound(1, 'read twice', 30_000)
    await w.until(async () => (await waitingOn(w)).length === 2, 15_000)
    answeredB = true
    w.cards.changes.emit()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(judged(landed)).toEqual(['0:denied', '1:denied'])
    expect(w.cards.invalidate.calls).toHaveLength(1)
    expect(landed.filter(entry => entry.kind === 'card-closed')).toMatchObject([{ why: 'refused' }])
    expect(heard).toMatchObject([{ outcomes: [{ kind: 'denied' }, { kind: 'denied' }] }])
  })
})

describe('a batch where one action is judged while another waits on a person', () => {
  it('asks the waiting one again: no longer asking, its card is withdrawn and the new verdict stands', async () => {
    const person: Person = { presented: new Map(), reply: PENDING }
    let releasedForSession = false
    const { w, landed } = await openBatch(person, input => {
      if (input.decision !== null) {
        releasedForSession = true
        return allow
      }
      return releasedForSession ? allow : ask
    })
    w.cards.invalidate.always(async input =>
      succeed(
        input.cards.map(card => ({
          card,
          reply: { kind: 'invalidated' as const, evidence: input.reason },
        })),
      ),
    )
    let answeredB = false
    w.cards.read.always(async input =>
      succeed(
        String(input.card.record).includes('/tool/1/') && answeredB
          ? answered('allow-once')
          : PENDING,
      ),
    )
    await w.createSession('loop-batch-reask')
    const round = w.runRound(1, 'read twice', 30_000)
    await w.until(async () => (await waitingOn(w)).length === 2, 15_000)
    answeredB = true
    w.cards.changes.emit()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(2)
    expect(w.cards.invalidate.calls).toHaveLength(1)
    expect(String(w.cards.invalidate.calls[0]?.round)).toContain('/tool/0/')
    expect(landed.filter(entry => entry.kind === 'card-closed')).toMatchObject([
      { why: 'superseded' },
    ])
    expect(judged(landed).sort()).toEqual(['0:allowed', '1:allowed'])
  })

  it("keeps the person's answer when the person answered the card before it was withdrawn", async () => {
    const person: Person = { presented: new Map(), reply: PENDING }
    let releasedForSession = false
    const { w, landed } = await openBatch(person, input => {
      if (input.decision !== null) {
        if (second(input)) {
          releasedForSession = true
          return allow
        }
        return {
          kind: 'deny',
          category: 'not-released',
          reason: 'deny-once',
          evidence: testEvidence('admission/deny'),
        }
      }
      return releasedForSession ? allow : ask
    })
    w.cards.invalidate.always(async input =>
      succeed(input.cards.map(card => ({ card, reply: answered('deny-once') }))),
    )
    let answeredB = false
    w.cards.read.always(async input =>
      succeed(
        String(input.card.record).includes('/tool/1/') && answeredB
          ? answered('allow-once')
          : PENDING,
      ),
    )
    await w.createSession('loop-batch-answer-wins')
    const round = w.runRound(1, 'read twice', 30_000)
    await w.until(async () => (await waitingOn(w)).length === 2, 15_000)
    answeredB = true
    w.cards.changes.emit()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(landed.filter(entry => entry.kind === 'card-closed')).toEqual([])
    expect(judged(landed).sort()).toEqual(['0:denied', '1:allowed'])
    expect(heard).toMatchObject([
      {
        outcomes: [
          { id: 'call-a', kind: 'denied' },
          { id: 'call-b', kind: 'result' },
        ],
      },
    ])
  })
})

describe('a cancel in a batch', () => {
  it('hands the sent action to the custodian and never sends the one that waits behind it', async () => {
    const { w, landed } = await openBatch(
      { presented: new Map(), reply: PENDING },
      () => allow,
      () => ({ content: [replyText('readme', README)], delayMs: 4_000 }),
    )
    await w.createSession('loop-batch-cancel')
    await w.accept('in-1', 'read twice')
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    await cancelRun(w, 'cancel-1')
    await w.until(() => landed.some(entry => entry.kind === 'finished'), 15_000)
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(landed.filter(entry => entry.kind === 'sent')).toHaveLength(1)
    expect(landed.filter(entry => entry.kind === 'custody')).toMatchObject([
      { why: 'cancel', action: expect.stringMatching(/\/0$/u) },
    ])
    expect(landed.at(-1)).toMatchObject({ kind: 'finished', outcome: { kind: 'cancelled' } })
  })
})

describe('what admission answered goes with the action', () => {
  const ONCE = 'This permission counts for this call only.'
  const OWNER = 'Ask the owner to allow it.'
  // The last words of the tool message answering each call the model made, by its call id.
  const endings = async (w: W2World) =>
    Object.fromEntries(
      (await w.modelView()).flatMap(message => {
        const answers = message.blocks.flatMap(block =>
          block.kind === 'tool_result' ? [block.callId] : [],
        )
        const words = message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : []))
        return message.role === 'tool' ? [[answers[0], words.at(-1)]] : []
      }),
    )

  it('keeps the evidence admission judged by and ends each tool message with its notice', async () => {
    const released = testEvidence('admission/released-once')
    const denied = testEvidence('admission/denied')
    const { w, landed } = await openBatch({ presented: new Map(), reply: PENDING }, input =>
      second(input)
        ? { kind: 'deny', category: 'rule', reason: 'not here', evidence: denied, notice: OWNER }
        : { kind: 'allow', evidence: released, notice: ONCE },
    )
    await w.createSession('loop-batch-notice')
    await w.runRound(1, 'read twice', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    const admissions = landed.flatMap(entry =>
      entry.kind === 'judged' ? [entry.verdict.admission] : [],
    )
    expect(admissions).toEqual([
      { evidence: released, notice: ONCE },
      { evidence: denied, notice: OWNER },
    ])
    expect(await endings(w)).toEqual({ 'call-a': ONCE, 'call-b': OWNER })
  })

  it('ends the denial with the words a person answered the card with', async () => {
    const WORDS = 'Read the changelog instead.'
    const { w } = await openBatch({ presented: new Map(), reply: PENDING }, input =>
      !second(input)
        ? allow
        : input.decision === null
          ? ask
          : {
              kind: 'deny',
              category: 'guidance',
              reason: 'the person gave guidance',
              evidence: testEvidence('admission/guided'),
            },
    )
    let spoke = false
    w.cards.read.always(async () =>
      succeed(spoke ? { kind: 'remark', text: WORDS, evidence: testEvidence('remark') } : PENDING),
    )
    await w.createSession('loop-batch-guidance')
    const round = w.runRound(1, 'read twice', 30_000)
    await w.until(async () => (await waitingOn(w)).length === 1, 15_000)
    spoke = true
    w.cards.changes.emit()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect((await endings(w))['call-b']).toContain(WORDS)
  })
})

describe('a batch admission cannot decide after a pass allowed an action', () => {
  const closing = (w: W2World) =>
    w.cards.invalidate.always(async input =>
      succeed(
        input.cards.map(card => ({
          card,
          reply: { kind: 'invalidated' as const, evidence: input.reason },
        })),
      ),
    )
  const reads = (w: W2World, answeredAt: (record: string) => boolean) =>
    w.cards.read.always(async input =>
      succeed(answeredAt(String(input.card.record)) ? answered('allow-once') : PENDING),
    )

  it('sends nothing: the action allowed while another waited on a person is refused with the batch', async () => {
    const { w, landed } = await openBatch({ presented: new Map(), reply: PENDING }, input =>
      !second(input)
        ? allow
        : input.decision === null
          ? ask
          : { kind: 'undecidable', diagnostic: 'no rule matches this deployment' },
    )
    closing(w)
    let spoke = false
    reads(w, () => spoke)
    await w.createSession('loop-batch-late-undecidable')
    const round = w.runRound(1, 'read twice', 30_000)
    await w.until(async () => (await waitingOn(w)).length === 1, 15_000)
    spoke = true
    w.cards.changes.emit()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(judged(landed)).toEqual(['0:denied', '1:denied'])
  })

  it('keeps the reason of a denial the same pass reached; only the rest is undecided', async () => {
    const { w, landed } = await openBatch({ presented: new Map(), reply: PENDING }, input =>
      second(input)
        ? { kind: 'undecidable', diagnostic: 'no rule matches this deployment' }
        : { kind: 'deny', category: 'rule', reason: 'not here', evidence: testEvidence('d') },
    )
    await w.createSession('loop-batch-pass-denial')
    await w.runRound(1, 'read twice', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    const verdicts = landed.flatMap(entry => (entry.kind === 'judged' ? [entry.verdict] : []))
    expect(verdicts).toMatchObject([
      { kind: 'denied', category: 'rule', reason: 'not here' },
      { kind: 'denied', category: null, reason: 'no rule matches this deployment' },
    ])
  })

  it('asks again an action whose card a re-ask superseded while the pass left another undecided', async () => {
    const third = (input: Admit) => String(input.action).endsWith('/2')
    let firstAnswered = false
    const threeCalls: ModelScript = (() => {
      let asked = 0
      return () =>
        ++asked === 1
          ? {
              parts: [toolCallBlock('call-a'), toolCallBlock('call-b'), toolCallBlock('call-c')],
              reason: 'tool-suggestions',
            }
          : { parts: [replyText('said', 'done')], reason: 'stop' }
    })()
    const w = await openLoop(worlds, worker, {
      model: threeCalls,
      tool: () => ({ content: [replyText('readme', README)] }) as never,
    })
    seatPerson(w, { presented: new Map(), reply: PENDING })
    w.admission.always(async input => {
      if (input.decision !== null) {
        if (!second(input) && !third(input)) firstAnswered = true
        return succeed(allow)
      }
      return succeed(second(input) && firstAnswered ? allow : ask)
    })
    closing(w)
    let lastAnswered = false
    reads(w, record => record.includes('/tool/0/') || (lastAnswered && record.includes('/tool/2/')))
    const landed = appendedTo(w)
    await w.createSession('loop-batch-superseded-undecided')
    const round = w.runRound(1, 'read three', 30_000)
    await w.until(
      async () => landed.some(entry => entry.kind === 'card-closed' && entry.why === 'superseded'),
      15_000,
    )
    lastAnswered = true
    w.cards.changes.emit()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(judged(landed).sort()).toEqual(['0:allowed', '1:allowed', '2:allowed'])
    expect(w.tools.invoke.calls).toHaveLength(3)
  })
})

describe('the tool messages of a batch', () => {
  const toolMessages = async (w: W2World) =>
    (await w.modelView()).flatMap(message =>
      message.role === 'tool'
        ? message.blocks.flatMap(block => (block.kind === 'tool_result' ? [block.callId] : []))
        : [],
    )

  it('go into history only once every slot is filled, in the order the calls were named', async () => {
    const later = Promise.withResolvers<void>()
    let ran = 0
    const { w, landed } = await openBatch(
      { presented: new Map(), reply: PENDING },
      () => allow,
      () =>
        ran++ === 0
          ? { content: [replyText('readme', README)] }
          : ({ content: [replyText('again', 'again')], hold: later.promise } as never),
    )
    await w.createSession('loop-batch-messages-at-once')
    const round = w.runRound(1, 'read twice', 30_000)
    await w.until(() => w.tools.invoke.calls.length === 2, 15_000)
    await w.until(async () => landed.some(entry => entry.kind === 'slot'), 15_000)
    expect(await toolMessages(w)).toEqual([])
    later.resolve()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(await toolMessages(w)).toEqual(['call-a', 'call-b'])
  })

  it('end the execution as failed when message admission rejects one: an Agent message that cannot be kept', async () => {
    const w = await openLoop(worlds, worker, {
      model: twoCalls(),
      tool: (() => ({ content: [replyText('readme', README)] })) as never,
      handoff: 'scripted',
    })
    w.admission.always(async () => succeed(allow))
    const fallback = createScriptedMessageHandoff<unknown>().port.prepare
    w.handoff.prepare.always(async input => {
      const { request } = input
      if (request.kind !== 'execution' || request.source.kind !== 'tool-result')
        return fallback(input)
      return succeed({
        request,
        origin: null,
        provider: testAdoption('message-handoff'),
        qualification: testEvidence('qualification/tool'),
        record: testEvidence('handoff-record/tool'),
        decision: { kind: 'rejected', reason: 'shape', evidence: testEvidence('rejected/tool') },
      })
    })
    await w.createSession('loop-batch-message-rejected')
    await w.accept('in-1', 'read twice')
    await w.until(async () => (await w.lastOutcome()) === 'failed', 15_000)
    const [ended] = w.endedRuns()
    if (ended === undefined) throw new Error('the Run did not end')
    expect(await w.runEnd(ended.run)).toMatchObject({
      conclusion: 'fail',
      failure: { kind: 'message-rejected' },
    })
    // Session pairs the calls with its own words when the run fails; the rejected results never got in.
    expect(JSON.stringify(await w.modelView())).not.toContain(README)
  })

  it("hand a denied action's message to the pass after the action, as a result's is", async () => {
    const SEEN: LoopExtensionDeclaration = {
      name: 'seen',
      position: 'after_action',
      dimension: { scope: 'each' },
      power: 'rewrite',
      implementation: { kind: 'builtin', builtinName: 'seen' },
    }
    const SEEN_VERSION = { owner: 'test', name: 'seen', revision: '1', digest: 'test:seen' }
    const BASIS = { owner: 'test', record: 'enabled', revision: '1', digest: 'test:enabled' }
    const enabled: W2Options['enabledExtensions'] = {
      async read(input) {
        const members =
          input.position === 'after_action'
            ? [{ declaration: SEEN, implementation: SEEN_VERSION }]
            : []
        return succeed({ members, basis: BASIS })
      },
    }
    const w = await openLoop(worlds, worker, {
      model: twoCalls(),
      tool: (() => ({ content: [replyText('readme', README)] })) as never,
      enabledExtensions: enabled,
    })
    w.admission.always(async input =>
      succeed(
        second(input)
          ? { kind: 'deny', category: 'rule', reason: 'not here', evidence: testEvidence('d') }
          : allow,
      ),
    )
    const outcomes: string[] = []
    w.extensions.always(async () =>
      succeed({
        implementation: SEEN_VERSION,
        invoke: async (input: unknown) => {
          const subject = (input as { subject?: { outcome?: { kind?: string } } }).subject
          outcomes.push(String(subject?.outcome?.kind))
          return { kind: 'output' as const, value: { kind: 'observed' } }
        },
      }),
    )
    await w.createSession('loop-batch-denied-pass')
    await w.runRound(1, 'read twice', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(outcomes.sort()).toEqual(['denied', 'executed'])
  })
})

describe('a node fault while a card is open', () => {
  it('invalidates the card and ends the execution failed, not left waiting on a person', async () => {
    const { w, landed } = await openBatch({ presented: new Map(), reply: PENDING }, input =>
      input.decision === null ? ask : allow,
    )
    w.cards.invalidate.always(async input =>
      succeed(
        input.cards.map(card => ({
          card,
          reply: { kind: 'invalidated' as const, evidence: input.reason },
        })),
      ),
    )
    let broken = false
    w.cards.read.always(async () =>
      broken
        ? fail({ kind: 'invalid', field: 'card', reason: 'a reply the card cannot hold' })
        : succeed(PENDING),
    )
    await w.createSession('loop-batch-fault-card')
    await w.accept('in-1', 'read twice')
    await w.until(async () => (await waitingOn(w)).length > 0, 15_000)
    broken = true
    w.cards.changes.emit()
    await w.until(async () => (await w.lastOutcome()) === 'failed', 15_000)
    const closed = landed.flatMap(entry => (entry.kind === 'card-closed' ? [entry.why] : []))
    expect(closed).toEqual(['invalidated', 'invalidated'])
    expect(w.tools.invoke.calls).toHaveLength(0)
  })
})

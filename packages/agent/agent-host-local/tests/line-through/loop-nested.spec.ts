// @module-tag slow
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createAgentActionQualification } from '@omne-harness/agent'
import type {
  ActionAdmission,
  ActionId,
  AgentExecutionId,
  AgentLoopJournal,
  DecisionCardDraft,
  LoopExtensionDeclaration,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import {
  agentExecutionRecoveryKey,
  agentJournalEntriesKey,
  agentLoopJournalKey,
  agentMaterialsKey,
  agentNestedActionsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { testAdoption, testEvidence } from '@omne-harness/agent/testing'
import { succeed } from '@omne-harness/operation-result'
import { decodeToolDeliveryId, decodeToolResultVersion } from '@omne-harness/tool-contract/provider'
import {
  answered,
  appendedTo,
  loopJournal,
  askingAdmission,
  cancelRun,
  entriesOf,
  openLoop,
  PENDING,
  seatPerson,
  waitingOn,
  type Person,
} from './loop-world.ts'
import { TENANT, ok } from './world.ts'
import {
  evidenceOf,
  nextCheck,
  replyText,
  toolCallBlock,
  type W2Options,
  type W2World,
} from './w2-world.ts'

const worlds: W2World[] = []
const roots: string[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

function recoveryOf(w: W2World) {
  const recovery = w.ctx.get(agentExecutionRecoveryKey)
  if (recovery === undefined) throw new Error('no execution recovery is assembled')
  return recovery
}

// The model proposes one call to a program; the program, while it runs, asks to make calls of its own.
const coder = straightLoop(['take', 'model', ['if-actions', 'act'], 'model'], { finish: 'done' })

type Members = Readonly<{ power: 'veto' | 'rewrite'; once: boolean }>

async function codeWorld(members?: Members) {
  const program = Promise.withResolvers<void>()
  const later = Promise.withResolvers<void>()
  const w = await openLoop(worlds, coder, {
    model: a =>
      a.index === 0
        ? { parts: [toolCallBlock('call-code', 'Code')], reason: 'tool-suggestions' }
        : { parts: [replyText('done', 'done')], reason: 'stop', hold: later.promise },
    tool: () => ({ content: [replyText('ran', 'the program ran')], hold: program.promise }),
    ...(members === undefined ? {} : { enabledExtensions: enabledAtBeforeAction(members) }),
  })
  if (members !== undefined) memberOf(w, members.power)
  const landed = appendedTo(w)
  await w.createSession('loop-nested')
  await w.accept('in-1', 'run the program')
  await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
  const execution = await w.execution()
  const parent = (await entriesOf(w, execution)).flatMap(entry =>
    entry.kind === 'asked' && entry.target.kind === 'act' ? entry.target.actions : [],
  )[0]
  if (parent === undefined) throw new Error('the execution acted no batch')
  const release = () => {
    program.resolve()
    later.resolve()
  }
  return { w, landed, execution, parent, program, later, release }
}

function asker(w: W2World, execution: AgentExecutionId, parent: ActionId) {
  const port = w.ctx.get(agentNestedActionsKey)
  if (port === undefined) throw new Error('no nested action admission is assembled')
  return (ordinal: number, signal = new AbortController().signal, asking = true) =>
    port.admit({
      ...w.agentAccess,
      execution,
      parent,
      ordinal,
      target: {
        definition: testAdoption('w2-read_file'),
        name: 'read_file',
        command: null,
        arguments: JSON.stringify({ path: 'README.md' }),
      },
      relation: 'foreground',
      asking,
      signal,
    })
}

const nestedOf = (landed: readonly LoopRecordEntry[]) =>
  landed.filter(entry => entry.kind === 'nested-asked' || entry.kind === 'nested-judged')

const ADMIT: DecisionCardDraft = {
  explanation: 'let the program read?',
  options: [{ id: 'allow-once', label: 'Allow once' }],
  about: { position: 'before_action' },
}

describe('a program that asks for an action under a waiting call of the batch', () => {
  it('is answered by admission once a position: the request is kept first, the same position asked again hears the same', async () => {
    const { w, landed, execution, parent, release } = await codeWorld()
    const ask = asker(w, execution, parent)
    expect(await ask(1)).toEqual({ kind: 'allowed' })
    expect(await ask(1)).toEqual({ kind: 'allowed' })
    expect(nestedOf(landed)).toMatchObject([
      { kind: 'nested-asked', parent, ordinal: 1, request: { name: 'read_file' } },
      { kind: 'nested-judged', parent, ordinal: 1, verdict: { kind: 'allowed' } },
    ])
    expect(w.admission.calls.map(input => input.nested)).toContainEqual({ parent, ordinal: 1 })
    release()
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  })

  it('hears at once that admission cannot answer now when its port is away, and is concluded only later', async () => {
    const { w, landed, execution, parent, release } = await codeWorld()
    const ask = asker(w, execution, parent)
    w.admission.always(async () => ({
      failure: { kind: 'unavailable', owner: 'admission', diagnostic: 'away' },
    }))
    const away = new AbortController()
    const hung = new Promise(resolve => setTimeout(() => resolve('hung'), 3_000))
    expect(await Promise.race([ask(1, away.signal), hung])).toMatchObject({ kind: 'unanswerable' })
    away.abort()
    expect(nestedOf(landed).filter(entry => entry.kind === 'nested-judged')).toEqual([])
    w.admission.always(async () =>
      succeed({ kind: 'allow', evidence: testEvidence('admission/allow') }),
    )
    expect(await ask(1)).toEqual({ kind: 'allowed' })
    release()
    await w.until(() => w.endedRuns().length === 1, 30_000)
  })

  it("is qualified as the Agent's own action while admission judges it; other arguments and a concluded position are not", async () => {
    const { w, execution, parent, release } = await codeWorld()
    const port = <T>(value: T | undefined): T => {
      if (value === undefined) throw new Error('a port the qualification reads is not assembled')
      return value
    }
    const qualifier = createAgentActionQualification({
      entries: port(w.ctx.get(agentJournalEntriesKey)),
      materials: port(w.ctx.get(agentMaterialsKey)),
      loops: port(w.ctx.get(agentLoopJournalKey)),
      toolRequests: w.toolRequestSource,
    })
    const seen: Record<string, unknown>[] = []
    const judged: Parameters<ActionAdmission<unknown>['admit']>[0][] = []
    w.admission.once(async (input: Parameters<ActionAdmission<unknown>['admit']>[0]) => {
      judged.push(input)
      const other = JSON.stringify({ path: 'LICENSE' })
      seen.push({
        asked: await qualifier.qualify(input),
        other: await qualifier.qualify({ ...input, effectiveArguments: other }),
      })
      return { ok: { kind: 'allow', evidence: testEvidence('admission/nested') } }
    })
    expect(await asker(w, execution, parent)(1)).toEqual({ kind: 'allowed' })
    expect(seen).toHaveLength(1)
    expect(seen[0]?.['asked']).toMatchObject({ ok: { version: 1, request: { execution } } })
    expect(seen[0]?.['other']).toEqual({ failure: { kind: 'denied', action: 'qualify-action' } })
    expect(await qualifier.qualify(judged[0]!)).toEqual({
      failure: { kind: 'denied', action: 'qualify-action' },
    })
    release()
    await w.until(() => w.endedRuns().length === 1, 30_000)
  })

  it('can ask a person: the card waits in the session, and the answer goes back to admission', async () => {
    const { w, execution, parent, release } = await codeWorld()
    const person: Person = { presented: new Map(), reply: PENDING }
    seatPerson(w, person)
    askingAdmission(w, ADMIT)
    const verdict = asker(w, execution, parent)(1)
    await w.until(async () => (await waitingOn(w)).length === 1, 15_000)
    person.reply = answered('allow-once')
    w.cards.changes.emit()
    expect(await verdict).toEqual({ kind: 'allowed' })
    expect(w.cards.present.calls).toHaveLength(1)
    release()
    await w.until(() => w.endedRuns().length === 1, 30_000)
  })

  it('TL-87 puts no card out for a position its caller has not marked: it hears that the position asks, and the card goes out when it asks again marked', async () => {
    const { w, landed, execution, parent, release } = await codeWorld()
    const person: Person = { presented: new Map(), reply: PENDING }
    seatPerson(w, person)
    askingAdmission(w, ADMIT)
    const ask = asker(w, execution, parent)
    expect(await ask(1, undefined, false)).toEqual({ kind: 'asks' })
    expect(await ask(1, undefined, false)).toEqual({ kind: 'asks' })
    expect(landed.filter(entry => entry.kind === 'card-opened')).toEqual([])
    expect(w.cards.present.calls).toHaveLength(0)
    expect(await waitingOn(w)).toHaveLength(0)
    const verdict = ask(1)
    await w.until(async () => (await waitingOn(w)).length === 1, 15_000)
    person.reply = answered('allow-once')
    w.cards.changes.emit()
    expect(await verdict).toEqual({ kind: 'allowed' })
    expect(landed.filter(entry => entry.kind === 'card-opened')).toHaveLength(1)
    release()
    await w.until(() => w.endedRuns().length === 1, 30_000)
  })

  it('TL-87 answers an unmarked position that needs no person as it answers any other', async () => {
    const { w, execution, parent, release } = await codeWorld()
    expect(await asker(w, execution, parent)(1, undefined, false)).toEqual({ kind: 'allowed' })
    release()
    await w.until(() => w.endedRuns().length === 1, 30_000)
  })

  it("goes through the parent batch's own chain: its veto refuses the action, the batch call itself went out", async () => {
    // The member is enabled for the batch's own pass only: the nested action keeps that chain, it reads none anew.
    const { w, landed, execution, parent, release } = await codeWorld({ power: 'veto', once: true })
    expect(await asker(w, execution, parent)(1)).toEqual({
      kind: 'denied',
      reason: 'no calls of its own',
    })
    expect(nestedOf(landed)).toMatchObject([
      { kind: 'nested-asked' },
      { kind: 'nested-judged', verdict: { kind: 'denied', by: 'extension' } },
    ])
    const before = (await entriesOf(w, execution)).flatMap(entry =>
      entry.kind === 'agent-pass' && entry.point === 'before_action' ? [entry] : [],
    )
    expect(before.map(entry => entry.action)).toEqual([parent, `${parent}/nested/1`])
    expect(before[1]?.chain).toEqual(before[0]?.chain)
    release()
    await w.until(() => w.endedRuns().length === 1, 30_000)
  })

  it('is refused when an extension rewrites it: a call the program fixed is not changed behind its back', async () => {
    const { w, execution, parent, release } = await codeWorld({ power: 'rewrite', once: false })
    expect(await asker(w, execution, parent)(1)).toEqual({
      kind: 'denied',
      reason: 'an extension rewrote an action the program fixed',
    })
    expect(w.admission.calls.map(input => input.nested ?? null)).toEqual([null])
    release()
    await w.until(() => w.endedRuns().length === 1, 30_000)
  })

  it('is refused with no card once its parent has its result, or once the run is cancelled', async () => {
    const { w, execution, parent, program, later } = await codeWorld()
    program.resolve()
    // The batch has its slots and the loop asks the model again: the execution runs on, the parent is done.
    await w.until(() => w.modelCalls.length === 2, 30_000)
    expect(await asker(w, execution, parent)(2)).toEqual({
      kind: 'denied',
      reason: 'the tool call that made this action is no longer waiting',
    })
    later.resolve()

    const cancelled = await codeWorld()
    await cancelRun(cancelled.w, 'cancel-1')
    await cancelled.w.until(async () => (await cancelled.w.lastOutcome()) === 'cancelled', 15_000)
    expect(await asker(cancelled.w, cancelled.execution, cancelled.parent)(1)).toEqual({
      kind: 'denied',
      reason: 'the run was cancelled',
    })
    expect([w, cancelled.w].map(each => each.cards.present.calls.length)).toEqual([0, 0])
    cancelled.release()
  })

  it('is refused with no record once a node fault ended the business: the execution only closes', async () => {
    const { w, landed, execution, parent, release } = await codeWorld()
    const entries = w.ctx.get('agentJournalEntries') as {
      receivedOf: (input: unknown) => Promise<unknown>
    }
    const receivedOf = entries.receivedOf.bind(entries)
    let faulted = false
    entries.receivedOf = input => {
      if (faulted) return receivedOf(input)
      faulted = true
      return Promise.resolve({
        failure: { kind: 'invalid', field: 'consumption', reason: 'damaged' },
      })
    }
    await nextCheck(w)
    await w.until(() => faulted, 15_000)
    expect(await asker(w, execution, parent)(1)).toEqual({
      kind: 'denied',
      reason: 'the execution is ending after a fault',
    })
    expect(nestedOf(landed)).toEqual([])
    release()
    await w.until(async () => (await w.lastOutcome()) === 'failed', 30_000)
  })

  it('withdrawn by the program while a person has its card: the card is closed and no conclusion is given', async () => {
    const { w, landed, execution, parent, release } = await codeWorld()
    const person: Person = { presented: new Map(), reply: PENDING }
    seatPerson(w, person)
    askingAdmission(w, ADMIT)
    w.cards.invalidate.always(async input =>
      succeed(
        input.cards.map(card => ({
          card,
          reply: { kind: 'invalidated' as const, evidence: input.reason },
        })),
      ),
    )
    // What the closing commit tells Session the execution waits on now.
    const told: unknown[] = []
    const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
    const append = journal.appendLoop.bind(journal)
    journal.appendLoop = async input => {
      const answer = await append(input)
      if ('ok' in answer && input.append.some(entry => entry.kind === 'card-closed'))
        told.push(...input.events)
      return answer
    }
    const stop = new AbortController()
    const verdict = asker(w, execution, parent)(1, stop.signal)
    await w.until(async () => (await waitingOn(w)).length === 1, 15_000)
    stop.abort()
    expect(await verdict).toMatchObject({ kind: 'unanswerable' })
    expect(landed).toContainEqual(
      expect.objectContaining({ kind: 'card-closed', why: 'withdrawn' }),
    )
    expect(landed.filter(entry => entry.kind === 'nested-judged')).toEqual([])
    expect(told).toEqual([
      { kind: 'waiting', waits: [expect.objectContaining({ kind: 'producer' })] },
    ])
    release()
    await w.until(() => w.endedRuns().length === 1, 30_000)
  })
})

describe('a nested position whose drive is lost', () => {
  it('is answered from the record by the next drive: admission is not asked again, a new position is', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-nested-')))
    roots.push(root)
    const program = Promise.withResolvers<void>()
    const first = await openLoop([], coder, {
      model: () => ({ parts: [toolCallBlock('call-code', 'Code')], reason: 'tool-suggestions' }),
      tool: () => ({ content: [replyText('ran', 'ran')], hold: program.promise }),
      root,
    })
    await first.createSession('loop-nested-lost')
    await first.accept('in-1', 'run the program')
    await first.until(() => first.tools.invoke.calls.length === 1, 15_000)
    const execution = await first.execution()
    const parent = (await entriesOf(first, execution)).flatMap(entry =>
      entry.kind === 'asked' && entry.target.kind === 'act' ? entry.target.actions : [],
    )[0]
    if (parent === undefined) throw new Error('the execution acted no batch')
    expect(await asker(first, execution, parent)(1)).toEqual({ kind: 'allowed' })
    const lost = ok(
      await recoveryOf(first).status({ ...first.agentAccess, execution }),
    ).executionAttachment
    if (lost === null) throw new Error('the execution has no attachment')
    await first.close()

    const w = await openLoop(worlds, coder, {
      model: () => ({ parts: [replyText('done', 'done')], reason: 'stop' }),
      tool: () => ({ content: [] }),
      root,
      lostContact: instance => (instance === lost.instance ? evidenceOf('w2/process-gone') : null),
      deployedTenants: [TENANT],
    })
    // The program goes on running in Tool: asked about its call, Tool says it still holds it.
    w.tools.queries.contact.always(async () => ({ ok: { kind: 'holding' as const } }))
    await w.until(async () => {
      const status = await recoveryOf(w).status({ ...w.agentAccess, execution })
      const now = 'ok' in status ? status.ok.executionAttachment : null
      return now !== null && now.instance !== lost.instance
    }, 30_000)
    const ask = asker(w, execution, parent)
    expect(await ask(1)).toEqual({ kind: 'allowed' })
    expect(w.admission.calls).toHaveLength(0)
    expect(await ask(2)).toEqual({ kind: 'allowed' })
    expect(w.admission.calls.map(input => input.nested)).toEqual([{ parent, ordinal: 2 }])
  }, 150_000)
})

const GUARD: LoopExtensionDeclaration = {
  name: 'guard',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'guard' },
}
const VERSION = { owner: 'test', name: 'member', revision: '1', digest: 'test:member' }
const BASIS = { owner: 'test', record: 'enabled', revision: '1', digest: 'test:enabled' }

function enabledAtBeforeAction({ power, once }: Members): W2Options['enabledExtensions'] {
  let reads = 0
  return {
    async read(input) {
      const given = input.position === 'before_action' && (!once || reads++ === 0)
      const members = given ? [{ declaration: { ...GUARD, power }, implementation: VERSION }] : []
      return succeed({ members, basis: BASIS })
    },
  }
}

// The author's member lets the batch's own calls out and vetoes or rewrites what a program asks for under them.
function memberOf(w: W2World, power: Members['power']) {
  w.extensions.always(async () =>
    succeed({
      implementation: VERSION,
      invoke: async (input: Readonly<{ subject?: unknown }>) => ({
        kind: 'output' as const,
        value: !JSON.stringify(input).includes('/nested/')
          ? { kind: 'observed' }
          : power === 'veto'
            ? { kind: 'veto', reason: 'no calls of its own' }
            : {
                kind: 'rewrite',
                subject: { ...(input.subject as object), effectiveArguments: '{"path":"LICENSE"}' },
              },
      }),
    }),
  )
}

type Admit = Parameters<W2World['admission']['always']>[0] extends (input: infer I) => unknown
  ? I
  : never
const ALLOW = { kind: 'allow', evidence: testEvidence('admission/allow') } as const
const NEED = {
  kind: 'need-decision',
  card: ADMIT,
  evidence: testEvidence('admission/asks'),
} as const
const judgedOf = (landed: readonly LoopRecordEntry[]) =>
  landed.filter(entry => entry.kind === 'nested-judged')
const within = <T>(answer: Promise<T>, ms: number) =>
  Promise.race([answer, new Promise(resolve => setTimeout(() => resolve('still waiting'), ms))])

describe('nested positions are concluded one by one (Agent SPEC 265, 268, 269)', () => {
  it('does not hold up another position: the second is allowed while a person still has the first', async () => {
    const { w, landed, execution, parent, release } = await codeWorld()
    const person: Person = { presented: new Map(), reply: PENDING }
    seatPerson(w, person)
    w.admission.always(async (input: Admit) =>
      succeed(input.nested?.ordinal === 1 && input.decision === null ? NEED : ALLOW),
    )
    const ask = asker(w, execution, parent)
    const first = ask(1)
    await w.until(async () => (await waitingOn(w)).length === 1, 15_000)
    expect(await within(ask(2), 10_000)).toEqual({ kind: 'allowed' })
    expect(judgedOf(landed)).toMatchObject([{ ordinal: 2, verdict: { kind: 'allowed' } }])
    person.reply = answered('allow-once')
    w.cards.changes.emit()
    expect(await first).toEqual({ kind: 'allowed' })
    release()
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  })

  it('is refused when its card is closed with no answer, and no card is put out again', async () => {
    const { w, landed, execution, parent, release } = await codeWorld()
    const person: Person = { presented: new Map(), reply: PENDING }
    seatPerson(w, person)
    askingAdmission(w, ADMIT)
    const verdict = asker(w, execution, parent)(1)
    await w.until(async () => (await waitingOn(w)).length === 1, 15_000)
    person.reply = { kind: 'invalidated', evidence: testEvidence('card/closed') }
    w.cards.changes.emit()
    expect(await within(verdict, 10_000)).toEqual({
      kind: 'denied',
      reason: 'the card was closed with no answer',
    })
    expect(landed).toContainEqual(
      expect.objectContaining({ kind: 'card-closed', why: 'invalidated' }),
    )
    expect(judgedOf(landed)).toMatchObject([
      { ordinal: 1, verdict: { kind: 'denied', category: 'card-closed' } },
    ])
    expect(w.cards.present.calls).toHaveLength(1)
    release()
    await w.until(() => w.endedRuns().length === 1, 30_000)
  })

  it('that admission cannot judge refuses that one only; a port that refuses to judge refuses only its own', async () => {
    const { w, landed, execution, parent, release } = await codeWorld()
    w.admission.always(async (input: Admit) =>
      input.nested?.ordinal === 1
        ? succeed({ kind: 'undecidable', diagnostic: 'no rule covers it' } as const)
        : input.nested?.ordinal === 2
          ? { failure: { kind: 'denied', action: 'admit' } }
          : succeed(ALLOW),
    )
    const ask = asker(w, execution, parent)
    expect(await ask(1)).toEqual({ kind: 'denied', reason: 'no rule covers it' })
    expect(await ask(2)).toEqual({
      kind: 'denied',
      reason: 'the port refused to judge this action',
    })
    expect(await ask(3)).toEqual({ kind: 'allowed' })
    expect(judgedOf(landed).map(entry => entry.kind === 'nested-judged' && entry.ordinal)).toEqual([
      1, 2, 3,
    ])
    release()
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  })

  it('is not judged while its request cannot be kept: admission is not asked and nothing is recorded', async () => {
    const { w, landed, execution, parent, release } = await codeWorld()
    w.admission.always(async () => succeed(ALLOW))
    const nestedAsks = () => w.admission.calls.filter(input => input.nested !== undefined)
    const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
    const append = journal.appendLoop.bind(journal)
    let down = true
    let refused = 0
    journal.appendLoop = async input => {
      if (!down || !input.append.some(entry => entry.kind === 'nested-asked')) return append(input)
      refused += 1
      return { failure: { kind: 'unavailable', owner: 'journal', diagnostic: 'full' } }
    }
    const ask = asker(w, execution, parent)
    const verdict = ask(1)
    await w.until(() => refused > 0 || nestedAsks().length > 0, 15_000)
    const meanwhile = await within(verdict, 2_000)
    const heard = meanwhile === 'still waiting' ? meanwhile : (meanwhile as { kind: string }).kind
    expect(['still waiting', 'unanswerable']).toContain(heard)
    expect(nestedAsks()).toEqual([])
    expect(nestedOf(landed)).toEqual([])
    down = false
    await nextCheck(w)
    expect(await (heard === 'still waiting' ? verdict : ask(1))).toEqual({ kind: 'allowed' })
    expect(nestedOf(landed)).toMatchObject([{ kind: 'nested-asked' }, { kind: 'nested-judged' }])
    expect(nestedAsks()).toHaveLength(1)
    release()
    await w.until(() => w.endedRuns().length === 1, 30_000)
  })
})

describe('a parent sent with another call of the same reply (Agent SPEC 267)', () => {
  it('has the actions its program makes judged after the other call has its result, and a card put out', async () => {
    const program = Promise.withResolvers<void>()
    const w = await openLoop(worlds, coder, {
      model: a =>
        a.index === 0
          ? {
              parts: [toolCallBlock('call-read'), toolCallBlock('call-code', 'Code')],
              reason: 'tool-suggestions',
            }
          : { parts: [replyText('done', 'done')], reason: 'stop' },
      tool: index =>
        index === 0
          ? { content: [replyText('read', 'read')] }
          : { content: [replyText('ran', 'ran')], hold: program.promise },
    })
    const landed = appendedTo(w)
    await w.createSession('loop-nested-beside')
    await w.accept('in-1', 'read, then run the program')
    await w.until(() => w.tools.invoke.calls.length === 2, 15_000)
    await w.until(() => landed.some(entry => entry.kind === 'slot'), 15_000)
    const execution = await w.execution()
    const parent = (await entriesOf(w, execution)).flatMap(entry =>
      entry.kind === 'asked' && entry.target.kind === 'act' ? entry.target.actions : [],
    )[1]
    if (parent === undefined) throw new Error('the batch has no second action')
    expect(landed.filter(entry => entry.kind === 'slot')).toMatchObject([
      { action: expect.not.stringMatching(parent) },
    ])
    const person: Person = { presented: new Map(), reply: PENDING }
    seatPerson(w, person)
    w.admission.always(async (input: Admit) =>
      succeed(input.nested?.ordinal === 2 && input.decision === null ? NEED : ALLOW),
    )
    const ask = asker(w, execution, parent)
    expect(await ask(1)).toEqual({ kind: 'allowed' })
    const second = ask(2)
    await w.until(async () => (await waitingOn(w)).length === 1, 15_000)
    person.reply = answered('allow-once')
    w.cards.changes.emit()
    expect(await second).toEqual({ kind: 'allowed' })
    expect(w.cards.present.calls).toHaveLength(1)
    program.resolve()
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  })
})

describe('a nested card left open when its parent call ends (Agent SPEC 268, 270, 271)', () => {
  const withdrawing = (w: W2World) =>
    w.cards.invalidate.always(async input =>
      succeed(
        input.cards.map(card => ({
          card,
          reply: { kind: 'invalidated' as const, evidence: input.reason },
        })),
      ),
    )

  it('is withdrawn at once: the program is refused, no conclusion is given and no person waits', async () => {
    const { w, landed, execution, parent, program, later } = await codeWorld()
    seatPerson(w, { presented: new Map(), reply: PENDING })
    askingAdmission(w, ADMIT)
    withdrawing(w)
    const verdict = asker(w, execution, parent)(1)
    await w.until(async () => (await waitingOn(w)).length === 1, 15_000)
    program.resolve()
    expect(await verdict).toEqual({
      kind: 'denied',
      reason: 'the tool call that made this action is no longer waiting',
    })
    await w.until(() => landed.some(entry => entry.kind === 'card-closed'), 15_000)
    expect(landed.filter(entry => entry.kind === 'card-closed')).toMatchObject([
      { why: 'withdrawn' },
    ])
    expect(judgedOf(landed)).toEqual([])
    expect(w.cards.invalidate.calls).toHaveLength(1)
    await w.until(async () => (await waitingOn(w)).length === 0, 15_000)
    later.resolve()
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  })

  it('is closed by the runtime that took the run over, when the program that asked is gone', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-nested-orphan-')))
    roots.push(root)
    const first = await openLoop([], coder, {
      model: () => ({ parts: [toolCallBlock('call-code', 'Code')], reason: 'tool-suggestions' }),
      tool: () => ({ content: [replyText('ran', 'ran')], hold: Promise.withResolvers().promise }),
      root,
    })
    await first.createSession('loop-nested-orphan')
    await first.accept('in-1', 'run the program')
    await first.until(() => first.tools.invoke.calls.length === 1, 15_000)
    const execution = await first.execution()
    const parent = (await entriesOf(first, execution)).flatMap(entry =>
      entry.kind === 'asked' && entry.target.kind === 'act' ? entry.target.actions : [],
    )[0]
    if (parent === undefined) throw new Error('the execution acted no batch')
    seatPerson(first, { presented: new Map(), reply: PENDING })
    askingAdmission(first, ADMIT)
    void asker(first, execution, parent)(1)
    await first.until(async () => (await waitingOn(first)).length === 1, 15_000)
    const lost = ok(
      await recoveryOf(first).status({ ...first.agentAccess, execution }),
    ).executionAttachment
    if (lost === null) throw new Error('the execution has no attachment')
    await first.close()

    const later = Promise.withResolvers<void>()
    const w = await openLoop(worlds, coder, {
      model: () => ({ parts: [replyText('done', 'done')], reason: 'stop', hold: later.promise }),
      tool: () => ({ content: [] }),
      root,
      lostContact: instance => (instance === lost.instance ? evidenceOf('w2/process-gone') : null),
      deployedTenants: [TENANT],
    })
    withdrawing(w)
    const landed = appendedTo(w)
    const loaded = ok(await loopJournal(w).loadLoop({ ...w.agentAccess, execution }))
    const pending = loaded.effects.find(effect => effect.pending?.kind === 'tool')?.pending
    if (pending?.kind !== 'tool' || pending.association !== 'associated')
      throw new Error('the record keeps no tool call Tool took')
    w.tools.queries.contact.always(async () => {
      void w.toolReceiver.push({
        access: w.agentAccess,
        delivery: {
          kind: 'result',
          key: {
            kind: 'result',
            producer: 'tool',
            reference: pending.reference,
            result: ok(decodeToolResultVersion('result-orphan')),
          },
          consumer: pending.position,
          delivery: ok(decodeToolDeliveryId('delivery-orphan')),
          relation: 'original',
          terminal: { kind: 'completed' },
          actualTerminal: null,
          effect: { kind: 'not-occurred', evidence: evidenceOf('w2/tool/effect/orphan') },
          source: evidenceOf('w2/tool/result/orphan'),
          value: {
            content: [replyText('ran', 'ran')],
            data: { kind: 'none' },
            original: { kind: 'none' },
            attachments: [],
          },
          account: null,
        },
        signal: new AbortController().signal,
      })
      return { ok: { kind: 'settled' as const } }
    })
    await w.until(() => landed.some(entry => entry.kind === 'card-closed'), 60_000)
    expect(landed.filter(entry => entry.kind === 'card-closed')).toMatchObject([
      { why: 'withdrawn' },
    ])
    expect(judgedOf(landed)).toEqual([])
    expect(w.cards.invalidate.calls).toHaveLength(1)
    expect(w.cards.present.calls).toHaveLength(0)
    later.resolve()
    await w.until(() => w.endedRuns().length === 1, 60_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  }, 150_000)
})

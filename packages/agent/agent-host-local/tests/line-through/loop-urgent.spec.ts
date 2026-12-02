// @module-tag slow
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AgentOperationId,
  CardAnswer,
  DecisionCardDraft,
  LoopData,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import { testEvidence } from '@omne-harness/agent/testing'
import type { ModelOperationId } from '@omne-harness/model-contract'
import { succeed } from '@omne-harness/operation-result'
import { operationId, ordinaryInput } from '@omne-harness/session-contract/testing'
import { agentExecutionRecoveryKey } from '@omne-harness/agent-cordis-contract/cordis'
import { intakeAccess, ok, TENANT } from './world.ts'
import {
  answered,
  appendedTo,
  askingAdmission,
  backgroundConsumption,
  loopJournal,
  openLoop,
  PENDING,
  seatPerson,
  type Person,
} from './loop-world.ts'
import { evidenceOf, replyText, toolCallBlock, type ModelScript, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
const roots: string[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

type Reply = Readonly<{ actions?: readonly { id: string }[] }>

// One step and the start of the next: the batch the reply proposes is acted, then the next input is taken.
const heard: LoopData[] = []
const stepping: LoopScript = async call => {
  heard.splice(0)
  heard.push(await call('take'))
  const reply = (await call('model')) as Reply
  heard.push(reply as LoopData)
  const ids = (reply.actions ?? []).map(action => action.id)
  if (ids.length > 0) heard.push(await call('act', { ids }))
  heard.push(await call('take'))
  return call('finish', 'done')
}

const URGENT = 'stop and read this'
const never = () => Promise.withResolvers<void>().promise
const readOnce: ModelScript = a =>
  a.index === 0
    ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
    : { parts: [replyText('done', 'done')], reason: 'stop' }

const interrupt = async (w: W2World, name: string) =>
  ok(
    await w.intake.management.interrupt({
      ...intakeAccess,
      operation: operationId(name),
      run: null,
      urgent: ordinaryInput(name, URGENT),
      decision: testEvidence(`interrupt/${name}`),
    }),
  )

// The calls Model is asked to stop: an interrupt goes to Model as a cancel of the call.
function cancelsOf(cancelled: Readonly<{ operation: ModelOperationId }>[]) {
  return (models: Parameters<NonNullable<Parameters<typeof openLoop>[2]['wrapModels']>>[0]) => ({
    ...models,
    calls: {
      ...models.calls,
      cancel: async (input: Parameters<typeof models.calls.cancel>[0]) => {
        cancelled.push(input)
        return models.calls.cancel(input)
      },
    },
  })
}

const ADMIT: DecisionCardDraft = {
  explanation: 'let it read?',
  options: [{ id: 'allow-once', label: 'Allow once' }],
  about: { position: 'before_action' },
}

const released = (landed: readonly LoopRecordEntry[]) =>
  landed.filter(entry => entry.kind === 'card-closed' && entry.why === 'released')

// A person has the admission card of the one action before them when the urgent input comes; `first` is what they
// answered before the card was withdrawn, if anything.
async function carded(name: string, first: CardAnswer | null) {
  const person: Person = { presented: new Map(), reply: PENDING }
  const w = await openLoop(worlds, stepping, {
    model: readOnce,
    tool: () => ({ content: [replyText('read', 'read')] }),
  })
  seatPerson(w, person)
  askingAdmission(w, ADMIT)
  w.cards.invalidate.always(async input =>
    succeed(
      input.cards.map(card => ({
        card,
        reply: first ?? { kind: 'invalidated' as const, evidence: input.reason },
      })),
    ),
  )
  const landed = appendedTo(w)
  await w.createSession(name)
  await w.accept('in-1', 'read it')
  await w.until(() => person.presented.size === 1, 15_000)
  await interrupt(w, 'urgent-1')
  await w.until(() => w.endedRuns().length === 1, 30_000)
  return { w, landed }
}

describe('an urgent input while a loop execution waits', () => {
  it('moves the foreground tool call to the background, and the next take() takes the urgent input', async () => {
    const w = await openLoop(worlds, stepping, {
      model: readOnce,
      tool: () => ({ content: [replyText('read', 'read')], movable: true, hold: never() }),
      movableTools: true,
    })
    await w.createSession('loop-urgent-tool')
    await w.accept('in-1', 'read it')
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    const first = await interrupt(w, 'urgent-1')
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(heard).toMatchObject([
      { inputs: [{ text: 'read it' }] },
      { ok: true, actions: [{ id: 'call-read' }] },
      { outcomes: [{ id: 'call-read', kind: 'background' }] },
      { inputs: [{ text: URGENT }] },
    ])
    const told = () => w.tools.commands.control.calls.map(input => input.intent)
    expect(told()).toEqual([{ kind: 'background', otherwise: 'withdraw' }])
    // The same urgent input sent again is the one already taken: no call is told twice.
    const again = await interrupt(w, 'urgent-1')
    expect(again).toEqual({ ...first, receipt: { ...first.receipt, recovered: true } })
    expect(told()).toHaveLength(1)
  })

  it('interrupts the model call it waits for; none of the reply is acted, and the next take() takes the urgent input', async () => {
    const cancelled: Readonly<{ operation: ModelOperationId }>[] = []
    const stopped = Promise.withResolvers<void>()
    const talker: LoopScript = async call => {
      heard.splice(0)
      heard.push(await call('take'))
      heard.push(await call('model'))
      heard.push(await call('take'))
      return call('finish', 'done')
    }
    const w = await openLoop(worlds, talker, {
      model: () => ({
        parts: [toolCallBlock('call-late')],
        reason: 'tool-suggestions',
        partial: [replyText('part', 'a part of the reply')],
        hold: stopped.promise,
        stoppedBy: () => cancelled[0]!.operation,
      }),
      tool: () => ({ content: [] }),
      wrapModels: cancelsOf(cancelled),
    })
    await w.createSession('loop-urgent-model')
    await w.accept('in-1', 'say something')
    await w.until(() => w.modelCalls.length === 1, 15_000)
    await interrupt(w, 'urgent-1')
    // The model engine of this world stops once told to: the call then settles as interrupted.
    await w.until(() => cancelled.length === 1, 15_000)
    stopped.resolve()
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(heard).toMatchObject([
      { inputs: [{ text: 'say something' }] },
      { ok: false, interrupted: true, actions: [] },
      { inputs: [{ text: URGENT }] },
    ])
    expect(cancelled).toHaveLength(1)
    expect(w.tools.invoke.calls).toHaveLength(0)
    // Nothing of the interrupted reply is in the history: the one assistant message is the reply the loop finished with.
    const history = JSON.stringify(await w.modelView())
    expect(history).not.toContain('a part of the reply')
    expect(history).not.toContain('call-late')
  })

  it('closes the card a person has not answered, naming the urgent input, and the action is refused', async () => {
    const { w, landed } = await carded('loop-urgent-card', null)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(heard).toMatchObject([
      { inputs: [{ text: 'read it' }] },
      { ok: true, actions: [{ id: 'call-read' }] },
      { outcomes: [{ id: 'call-read', kind: 'denied' }] },
      { inputs: [{ text: URGENT }] },
    ])
    expect(released(landed)).toEqual([
      {
        kind: 'card-closed',
        round: expect.any(String),
        why: 'released',
        control: expect.any(String),
      },
    ])
    expect(landed).toContainEqual(
      expect.objectContaining({
        kind: 'judged',
        verdict: expect.objectContaining({ kind: 'denied', category: 'card-closed' }),
      }),
    )
    expect(w.cards.invalidate.calls).toHaveLength(1)
    expect(w.tools.invoke.calls).toHaveLength(0)
  })

  it('keeps the answer a person gave before the card could be withdrawn: the action goes out', async () => {
    const { w, landed } = await carded('loop-urgent-answered', answered('allow-once'))
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(heard).toMatchObject([
      { inputs: [{ text: 'read it' }] },
      { ok: true, actions: [{ id: 'call-read' }] },
      { outcomes: [{ id: 'call-read', kind: 'result' }] },
      { inputs: [{ text: URGENT }] },
    ])
    expect(released(landed)).toEqual([])
    expect(landed.filter(entry => entry.kind === 'card-answered')).toHaveLength(1)
    expect(w.tools.invoke.calls).toHaveLength(1)
  })
})

describe('an urgent input accepted while no drive holds the execution', () => {
  it('has the release of the call it waits on in the record once it is accepted: nothing waits in a memory (Agent SPEC 313)', async () => {
    const w = await openLoop(worlds, stepping, {
      model: readOnce,
      tool: () => ({ content: [replyText('read', 'read')], movable: true, hold: never() }),
      movableTools: true,
    })
    await w.createSession('loop-urgent-no-drive')
    await w.accept('in-1', 'read it')
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    const execution = await w.execution()
    const recovery = w.ctx.get(agentExecutionRecoveryKey)
    if (recovery === undefined) throw new Error('no execution recovery is assembled')
    const { executionAttachment } = ok(await recovery.status({ ...w.agentAccess, execution }))
    ok(
      await recovery.handOver({
        ...w.agentAccess,
        execution,
        operation: 'hand-over-urgent' as AgentOperationId,
        authority: executionAttachment as never,
        reason: evidenceOf('w2/urgent/reload'),
      }),
    )
    await interrupt(w, 'urgent-1')
    const releases = async () =>
      ok(await loopJournal(w).loadLoop({ ...w.agentAccess, execution })).controls.filter(
        control => control.command.kind === 'release-tool',
      )
    await w.until(async () => (await releases()).length > 0, 10_000)
    expect(await releases()).toHaveLength(1)
  })
})

describe('an urgent input whose live drive is lost after it freed the wait', () => {
  it('is not applied again by the next drive: Tool is told once in all, and the urgent input is taken', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-urgent-')))
    roots.push(root)
    const first = await openLoop([], stepping, {
      model: readOnce,
      tool: () => ({ content: [replyText('read', 'read')], movable: true, hold: never() }),
      movableTools: true,
      root,
    })
    await first.createSession('loop-urgent-lost')
    await first.accept('in-1', 'read it')
    await first.until(() => first.tools.invoke.calls.length === 1, 15_000)
    await interrupt(first, 'urgent-1')
    await backgroundConsumption(first)
    expect(first.tools.commands.control.calls).toHaveLength(1)
    const execution = await first.execution()
    const status = await first.ctx
      .get(agentExecutionRecoveryKey)
      ?.status({ ...first.agentAccess, execution })
    const lost = status !== undefined && 'ok' in status ? status.ok.executionAttachment : null
    if (lost === null) throw new Error('the execution has no attachment')
    await first.close()

    const w = await openLoop(worlds, stepping, {
      model: readOnce,
      tool: () => ({ content: [replyText('again', 'asked again')] }),
      root,
      lostContact: instance => (instance === lost.instance ? evidenceOf('w2/process-gone') : null),
      deployedTenants: [TENANT],
    })
    await w.until(() => w.endedRuns().length === 1, 60_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(heard).toMatchObject([
      { inputs: [{ text: 'read it' }] },
      { ok: true, actions: [{ id: 'call-read' }] },
      { outcomes: [{ id: 'call-read', kind: 'background' }] },
      { inputs: [{ text: URGENT }] },
    ])
    expect(w.tools.commands.control.calls).toHaveLength(0)
    expect(w.tools.invoke.calls).toHaveLength(0)
  }, 150_000)
})

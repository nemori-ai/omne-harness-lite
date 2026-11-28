// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentExecutionId, LoopRecordEntry } from '@omne-harness/agent-contract'
import { scriptedLoops, type LoopScript } from '@omne-harness/agent-contract/testing'
import { agentLoopJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import { operationId } from '@omne-harness/session-contract/testing'
import { intakeAccess, ok } from './world.ts'
import {
  openW2World,
  replyText,
  type ModelScript,
  type W2Options,
  type W2World,
} from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const silent: ModelScript = () => {
  throw new Error('this loop asks the Model nothing')
}

async function openLoop(
  script: LoopScript,
  options: Pick<W2Options, 'model' | 'tool' | 'wrapModels'>,
): Promise<W2World> {
  const loops = scriptedLoops<unknown>({ script })
  const w = await openW2World({ reception: 'routed', ...options, loops })
  worlds.push(w)
  loops.choose('script')
  return w
}

async function cancelRun(w: W2World, name: string) {
  const { run } = ok(await w.transactions.readWork(intakeAccess))
  if (run.kind !== 'active') throw new Error(`the Run is ${run.kind}`)
  ok(
    await w.intake.work.cancelRun({
      ...intakeAccess,
      operation: operationId(name),
      run: run.run,
      urgency: 'graceful',
    }),
  )
}

function loopJournal(w: W2World) {
  const journal = w.ctx.get(agentLoopJournalKey)
  if (journal === undefined) throw new Error('no loop journal is assembled')
  return journal
}

/** The record as last read before it was settled, and whether it was settled. */
async function recordUntilSettled(w: W2World, execution: AgentExecutionId, until: number) {
  const journal = loopJournal(w)
  let last: readonly LoopRecordEntry[] = []
  const deadline = Date.now() + until
  while (Date.now() < deadline) {
    const read = await journal.loadLoop({ ...w.agentAccess, execution })
    if ('failure' in read) return { entries: last, settled: read.failure.kind === 'terminal' }
    last = read.ok.entries
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  return { entries: last, settled: false }
}

/** Where the result of the tool call this execution waits for is to be consumed. */
async function waitedConsumption(w: W2World, execution: AgentExecutionId): Promise<string> {
  const read = await loopJournal(w).loadLoop({ ...w.agentAccess, execution })
  if ('failure' in read) throw new Error(`the record is not readable: ${read.failure.kind}`)
  const pending = read.ok.effects.find(effect => effect.pending?.kind === 'tool')?.pending
  if (pending === undefined) throw new Error('the execution waits for no tool call')
  return String(pending.consumption)
}

/** Whether the custodian took the result consumed there: the session keeps it as an input. */
async function takenAsInput(w: W2World, consumption: string): Promise<boolean> {
  const { backgroundCalls } = ok(await w.probe.readWork(intakeAccess))
  return (backgroundCalls ?? []).some(
    call => call.consumption === consumption && call.settled === 'input',
  )
}

describe('a loop execution that Session cancels', () => {
  it('ends cancelled without waking its decider again; a call running in the background, as a dispatched session does, goes to the custodian and its result is taken later', async () => {
    const gate = Promise.withResolvers<void>()
    const reader: LoopScript = async call => {
      await call('take')
      await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
      await call('tool', { name: 'read_file', arguments: { path: 'LICENSE' } })
      return call('finish', 'never reached')
    }
    const w = await openLoop(reader, {
      model: silent,
      tool: index =>
        index === 0
          ? {
              content: [replyText('child', 'the child is done')],
              background: true,
              hold: gate.promise,
            }
          : { content: [replyText(`read-${index}`, 'read')] },
    })
    await w.createSession('loop-cancel')
    await w.accept('in-1', 'read it')
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    const execution = await w.execution()
    const consumption = await waitedConsumption(w, execution)
    await cancelRun(w, 'cancel-1')
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    const before = await recordUntilSettled(w, execution, 1500)
    gate.resolve()
    await w.until(async () => await takenAsInput(w, consumption), 15_000)
    await w.until(() => w.endedRuns().length === 2, 15_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['cancelled', 'completed'])
    const kinds = before.entries.map(entry => entry.kind)
    const cancelled = kinds.indexOf('cancelled')
    expect(cancelled).toBeGreaterThan(0)
    expect(kinds.slice(cancelled)).toEqual(['cancelled', 'custody', 'finished'])
    expect(before.entries.slice(cancelled)).toMatchObject([
      { kind: 'cancelled' },
      { kind: 'custody', call: 2, why: 'cancel' },
      { kind: 'finished', outcome: { kind: 'cancelled' } },
    ])
  })

  it('does not end while a model call it waits for was taken or not is unknown, though the Run is cancelled', async () => {
    const never = Promise.withResolvers<void>()
    const talker: LoopScript = async call => {
      await call('take')
      await call('model')
      return call('finish', 'never reached')
    }
    const w = await openLoop(talker, {
      model: () => ({ parts: [replyText('r', 'too late')], reason: 'stop', hold: never.promise }),
      tool: () => ({ content: [] }),
      wrapModels: models => ({
        ...models,
        calls: {
          ...models.calls,
          async admit(input) {
            await models.calls.admit(input)
            throw new Error('the answer of admission was lost on the way back')
          },
          async contact() {
            throw new Error('the Model cannot say')
          },
        },
      }),
    })
    await w.createSession('loop-cancel-unknown')
    await w.accept('in-1', 'say something')
    await w.until(() => w.modelCalls.length === 1, 15_000)
    const execution = await w.execution()
    await cancelRun(w, 'cancel-1')
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    const held = await recordUntilSettled(w, execution, 3000)
    const kinds = held.entries.map(entry => entry.kind)
    expect(held.settled).toBe(false)
    expect(kinds).toContain('cancelled')
    expect(kinds).not.toContain('custody')
    expect(kinds).not.toContain('finished')
  })
})

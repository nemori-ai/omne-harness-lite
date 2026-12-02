// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import {
  decodeAgentOperationId,
  type ExecutionControl,
  type LoopProgramOutcome,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { scriptedLoops, type LoopScript } from '@omne-harness/agent-contract/testing'
import { agentExecutionControlKey } from '@omne-harness/agent-cordis-contract/cordis'
import { decodeToolCallId } from '@omne-harness/tool-contract'
import { operationId } from '@omne-harness/session-contract/testing'
import { intakeAccess, ok } from './world.ts'
import { evidenceOf, openW2World, replyText, toolCallBlock, type W2World } from './w2-world.ts'
import {
  backgroundConsumption,
  entriesOf,
  loopJournal,
  openLoop,
  silent,
  stopToolCall,
  takenAsInput,
  toolReferenceAt,
  toolTakesControls,
  twoCallsOut,
  waitedToolCall,
} from './loop-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const builder: LoopScript = async call => {
  await call('take')
  await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
  return call('finish', 'started it')
}

const background = { kind: 'inline', value: { ok: true, background: true } }

// Session hears no stage of a control after the record ends: the end waits until the call is known stopped.
describe('a control on a loop call that Tool refuses', () => {
  it('is followed until the call has stopped, and only then does the record end (W-1)', async () => {
    const gate = Promise.withResolvers<void>()
    let ran = true
    const w = await openLoop(worlds, builder, {
      model: silent,
      tool: index =>
        index === 0
          ? { content: [replyText('built', 'built')], hold: gate.promise }
          : { content: [replyText(`read-${index}`, 'read')] },
    })
    w.tools.queries.contact.always(() => ({ ok: { kind: ran ? 'holding' : 'settled' } }))
    const journal = loopJournal(w) as unknown as {
      appendLoop: (input: { append: readonly LoopRecordEntry[] }) => Promise<unknown>
    }
    const append = journal.appendLoop.bind(journal)
    const atEnd: unknown[] = []
    await w.createSession('loop-interrupt-refused')
    await w.accept('in-1', 'build it')
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    const execution = await w.execution()
    const reference = await waitedToolCall(w, execution)
    const interrupt = async () =>
      ok(await loopJournal(w).loadLoop({ ...w.agentAccess, execution })).controls.find(
        record => record.command.kind === 'interrupt-tool',
      )?.stages
    journal.appendLoop = async input => {
      if (input.append.some(entry => entry.kind === 'finished')) atEnd.push(await interrupt())
      return append(input)
    }
    let attempt = 0
    await w.until(async () => {
      attempt += 1
      const stop = await w.intake.work.stopCall({
        ...intakeAccess,
        operation: operationId(`interrupt-${attempt}`),
        producer: { kind: 'tool', call: reference },
      })
      return 'ok' in stop && stop.ok.answer.kind !== 'not-found'
    }, 15_000)
    await w.until(() => w.tools.commands.control.calls.length > 0, 15_000)
    gate.resolve()
    // The result is in while Tool still holds the call: the end passes before_terminal and waits on the control.
    await w.until(
      async () =>
        (await entriesOf(w, execution)).some(
          entry => entry.kind === 'agent-passed' && entry.point === 'before_terminal',
        ),
      15_000,
    )
    ran = false
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(atEnd).toEqual([
      expect.objectContaining({
        'physically-stopped': expect.objectContaining({ state: 'reached' }),
      }),
    ])
  })
})

describe('a loop call that goes to the background', () => {
  it('is handed to the custodian when Tool started it there: the decider hears it went, and its result becomes an input, never an answer', async () => {
    const gate = Promise.withResolvers<void>()
    const w = await openLoop(worlds, builder, {
      model: silent,
      tool: index =>
        index === 0
          ? { content: [replyText('built', 'built')], background: true, hold: gate.promise }
          : { content: [replyText(`read-${index}`, 'read')] },
    })
    await w.createSession('loop-background')
    await w.accept('in-1', 'build it')
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    const execution = await w.execution()
    const consumption = await backgroundConsumption(w)
    await w.until(() => w.endedRuns().length === 1, 15_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    const entries = await entriesOf(w, execution)
    expect(
      entries.filter(
        entry =>
          'call' in entry && entry.call === 2 && ['issued', 'custody', 'fed'].includes(entry.kind),
      ),
    ).toMatchObject([
      { kind: 'issued' },
      { kind: 'custody', why: 'background' },
      { kind: 'fed', answer: background },
    ])
    gate.resolve()
    await w.until(async () => await takenAsInput(w, consumption), 15_000)
    await w.until(() => w.endedRuns().length === 2, 15_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed', 'completed'])
  })

  it('moves a foreground call there when the session asks: Tool is asked once, the decider hears it went', async () => {
    const gate = Promise.withResolvers<void>()
    const w = await openLoop(worlds, builder, {
      model: silent,
      movableTools: true,
      tool: index =>
        index === 0
          ? { content: [replyText('built', 'built')], hold: gate.promise, movable: true }
          : { content: [replyText(`read-${index}`, 'read')] },
    })
    await w.createSession('loop-background-asked')
    await w.accept('in-1', 'build it')
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    const execution = await w.execution()
    const reference = await waitedToolCall(w, execution)
    let attempt = 0
    await w.until(async () => {
      attempt += 1
      const asked = await w.intake.work.control({
        ...intakeAccess,
        operation: operationId(`background-${attempt}`),
        intent: { kind: 'background-tool', producer: { kind: 'tool', call: reference } },
      })
      return 'ok' in asked
    }, 15_000)
    await w.until(() => w.endedRuns().length === 1, 15_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    const entries = await entriesOf(w, execution)
    const asked = w.tools.commands.control.calls.filter(input => input.intent.kind === 'background')
    expect(asked).toHaveLength(1)
    expect(
      entries.filter(
        entry =>
          'call' in entry && entry.call === 2 && ['issued', 'custody', 'fed'].includes(entry.kind),
      ),
    ).toMatchObject([
      { kind: 'issued' },
      { kind: 'custody', why: 'background' },
      { kind: 'fed', answer: background },
    ])
    gate.resolve()
    await w.until(async () => await takenAsInput(w, await backgroundConsumption(w)), 15_000)
  })
  it('puts the placeholder into history when an action the model proposed goes there, and the model hears it next', async () => {
    type Reply = Readonly<{ actions: readonly Readonly<{ id: string }>[] }>
    const gate = Promise.withResolvers<void>()
    const worker: LoopScript = async call => {
      await call('take')
      let reply = (await call('model')) as Reply
      while (reply.actions.length > 0) {
        await call('act', { ids: reply.actions.map(action => action.id) })
        reply = (await call('model')) as Reply
      }
      return call('finish')
    }
    let asked = 0
    const w = await openLoop(worlds, worker, {
      model: () => {
        asked += 1
        return asked === 1
          ? { parts: [toolCallBlock('call-build')], reason: 'tool-suggestions' }
          : { parts: [replyText('said', 'it is building')], reason: 'stop' }
      },
      tool: () => ({
        content: [replyText('built', 'built')],
        background: true,
        hold: gate.promise,
      }),
    })
    await w.createSession('loop-background-act')
    await w.accept('in-1', 'build it')
    await w.until(() => w.endedRuns().length === 1, 15_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(w.modelCalls).toHaveLength(2)
    const view = await w.modelView()
    expect(view.map(message => message.role).slice(-4)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
    ])
    expect(JSON.stringify(view.at(-2)?.blocks)).toContain('started in the background')
    const execution = await w.execution()
    gate.resolve()
    await w.until(async () => await takenAsInput(w, await backgroundConsumption(w)), 15_000)
    // The placeholder hands the call to the custodian: nothing the record owes holds its settlement.
    await w.until(() => w.settled(execution), 15_000)
  })
})

describe('a control a loop execution does not take', () => {
  it('is answered unsupported, and the Journal does not keep it', async () => {
    const never = Promise.withResolvers<void>()
    const w = await openLoop(worlds, builder, {
      model: silent,
      tool: () => ({ content: [replyText('built', 'built')], hold: never.promise }),
    })
    await w.createSession('loop-unsupported')
    await w.accept('in-1', 'build it')
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    const execution = await w.execution()
    const control = w.ctx.get(agentExecutionControlKey)
    if (control === undefined) throw new Error('no execution control is assembled')
    const reason = evidenceOf('w2/control/unsupported')
    const commands: readonly ExecutionControl[] = [
      { kind: 'suspend', reason },
      { kind: 'release-tool', call: ok(decodeToolCallId('tcall_w2_0')), reason },
    ]
    for (const [at, command] of commands.entries())
      expect(
        await control.control({
          ...w.agentAccess,
          execution,
          operation: ok(decodeAgentOperationId(`unsupported-${at}`)),
          command,
        }),
      ).toEqual({ failure: { kind: 'unsupported' } })
    const read = ok(await loopJournal(w).loadLoop({ ...w.agentAccess, execution }))
    expect(read.controls).toEqual([])
  })
})

describe('a loop execution over its budget', () => {
  it('fails naming the limit the program facility stopped it at, and sends nothing beyond it', async () => {
    const LIMIT = 3
    const reader: LoopScript = async call => {
      await call('take')
      for (;;) await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
    }
    const loops = scriptedLoops<unknown>({ script: reader })
    const limited: typeof loops = {
      ...loops,
      programs: {
        async run(input) {
          const over = Promise.withResolvers<LoopProgramOutcome>()
          const started = await loops.programs.run({
            ...input,
            onCall: call =>
              call.ordinal <= LIMIT
                ? input.onCall(call)
                : over.resolve({ kind: 'stopped', reason: 'the calls limit was exceeded' }),
          })
          if ('failure' in started) return started
          return {
            ok: { ...started.ok, outcome: Promise.race([started.ok.outcome, over.promise]) },
          }
        },
      },
    }
    const w = await openW2World({ model: silent, loops: limited })
    worlds.push(w)
    limited.choose('script')
    const appended: LoopRecordEntry[] = []
    const journal = loopJournal(w) as { appendLoop: ReturnType<typeof loopJournal>['appendLoop'] }
    const append = journal.appendLoop.bind(journal)
    journal.appendLoop = async input => {
      const answer = await append(input)
      if ('ok' in answer) appended.push(...input.append)
      return answer
    }
    await w.createSession('loop-budget')
    await w.accept('in-1', 'read it again and again')
    await w.until(() => w.endedRuns().length === 1, 15_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['failed'])
    expect(w.tools.invoke.calls).toHaveLength(LIMIT - 1)
    expect(
      appended.find(entry => entry.kind === 'issued' && entry.call === LIMIT + 1),
    ).toMatchObject({
      target: {
        kind: 'finish',
        outcome: { kind: 'fail', failure: { diagnostic: 'the calls limit was exceeded' } },
      },
    })
  })
})

describe('an interrupt on one of two loop calls out at once', () => {
  it('SingleCallIsolation, OtherCallsProgress: Tool is told about the named call alone, the other is answered as it ends, and the execution completes', async () => {
    const pair = twoCallsOut()
    const w = await openLoop(worlds, pair.script, { model: silent, tool: pair.tool })
    const told: { reference: string; intent: string }[] = []
    toolTakesControls(w, told)
    await w.createSession('loop-interrupt-one-of-two')
    await w.accept('in-1', 'read both')
    await w.until(() => w.tools.invoke.calls.length === 2, 15_000)
    await stopToolCall(w, toolReferenceAt(0), 'interrupt-a')
    await w.until(() => told.length > 0, 15_000)
    pair.open()
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(told).toEqual([{ reference: toolReferenceAt(0), intent: 'stop' }])
    expect(pair.heard).toMatchObject([
      { ok: true, text: 'read 0' },
      { ok: true, text: 'read 1' },
    ])
  })
})

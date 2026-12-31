// @module-tag slow
import { afterEach, expect, it } from 'vitest'
import type { AgentExecutionId, AgentLoopJournal } from '@omne-harness/agent-contract'
import { operationId } from '@omne-harness/session-contract/testing'
import { intakeAccess, ok, type ModelAdmission } from './world.ts'
import { appendedTo, entriesOf, loopJournal } from './loop-world.ts'
import { hostService, openW2World, replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

it('keeps a cancelled producer callback away from the next Run', async () => {
  const firstRelease = Promise.withResolvers<void>()
  const secondRelease = Promise.withResolvers<void>()
  const admissions: ModelAdmission[] = []
  const replays: Array<() => Promise<unknown>> = []
  const w = await openW2World({
    wrapModelReceiver: receiver => ({
      ...receiver,
      async push(input) {
        const answer = await receiver.push(input)
        if ('ok' in answer && input.delivery.kind === 'result' && replays.length === 0) {
          replays.push(() => receiver.push({ ...input, signal: new AbortController().signal }))
        }
        return answer
      },
    }),
    model: a => {
      admissions.push(a)
      return a.index === 0
        ? {
            parts: [toolCallBlock('old-tool-suggestion')],
            reason: 'tool-suggestions',
            partial: [replyText('first-part', 'before cancellation')],
            cost: '0.25',
            hold: firstRelease.promise,
          }
        : {
            parts: [replyText(`reply-${a.index}`, 'second answer')],
            reason: 'stop',
            hold: secondRelease.promise,
          }
    },
  })
  worlds.push(w)
  try {
    await w.createSession('cancel-then-next')
    await w.accept('first', 'first question')
    await w.until(async () => {
      const first = admissions[0]
      if (first === undefined) return false
      const dispatches = ok(
        await w.scripted.provider.runtime.calls.dispatches({ ...w.agentAccess, call: first.call }),
      )
      return dispatches.some(dispatch => dispatch.send === 'started')
    }, 10_000)
    const { run } = ok(await w.probe.readWork(intakeAccess))
    if (run.kind !== 'active') throw new Error('the first Run is not active')
    const firstExecution = await w.execution()
    ok(
      await w.intake.work.cancelRun({
        ...intakeAccess,
        operation: operationId('cancel-first'),
        run: run.run,
        urgency: 'graceful',
      }),
    )
    await expect
      .poll(async () => (await entriesOf(w, firstExecution)).at(-1), { timeout: 10_000 })
      .toEqual({ kind: 'finished', outcome: { kind: 'cancelled' }, standing: expect.any(Object) })
    expect(await w.settled(firstExecution)).toBe(false)
    expect(w.modelCalls).toHaveLength(1)
    expect(w.tools.invoke.calls).toHaveLength(0)
    firstRelease.resolve()
    await w.until(() => w.replies.some(reply => reply.index === 0))
    const [replay] = replays
    if (replay === undefined) throw new Error('the cancelled Run did not keep its original result')
    await w.until(() => w.settled(firstExecution))
    expect(await w.lastOutcome()).toBe('cancelled')
    expect(await w.runEnd(String(run.run))).toEqual({ conclusion: 'cancelled', failure: null })

    await w.accept('second', 'second question')
    await w.until(() => w.modelCalls.length === 2)
    const secondExecution = await w.execution()
    expect(secondExecution).not.toBe(firstExecution)
    const secondAccess = { ...w.agentAccess, execution: secondExecution }
    expect(await replay()).toEqual({
      ok: { key: expect.any(Object), evidence: expect.any(Object) },
    })
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(await w.settled(firstExecution)).toBe(true)
    const secondEntries = ok(
      await w.probeEntries.read({ ...secondAccess, after: null, limit: 100 }),
    )
    expect(secondEntries.caughtUp).toBe(true)
    expect(secondEntries.items.filter(item => item.entry.kind === 'received')).toHaveLength(0)
    secondRelease.resolve()
    await w.until(async () => (await w.lastOutcome()) === 'completed')
    expect(w.modelCalls).toHaveLength(2)
    expect(w.tools.invoke.calls).toHaveLength(0)
  } finally {
    firstRelease.resolve()
    secondRelease.resolve()
  }
})

it('ends as failed though an input is accepted while the end is being written, and keeps that input for the next Run', async () => {
  const w = await openW2World({
    model: () => ({ parts: [replyText('reply', 'done')], reason: 'stop' }),
  })
  worlds.push(w)
  const conditions = hostService(w, 'conditions')
  conditions.read = () => {
    throw new Error('the conditions read fails')
  }
  const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = journal.appendLoop.bind(journal)
  let accepted = false
  journal.appendLoop = async input => {
    if (!accepted && input.append.some(entry => entry.kind === 'finished')) {
      accepted = true
      await w.accept('in-2', 'one thing more')
    }
    return append(input)
  }
  await w.createSession('accepted-at-the-end')
  await w.accept('in-1', 'do it')
  await w.until(() => w.endedRuns().length === 1, 30_000)
  expect(accepted).toBe(true)
  expect(w.endedRuns()).toMatchObject([{ outcome: 'failed' }])
  await w.until(async () => ok(await w.probe.readWork(intakeAccess)).pending.length === 2, 15_000)
}, 60_000)

it('retains a failed execution and hands its untaken input to the Run a new input starts on real SQL', async () => {
  const failedExecutions: AgentExecutionId[] = []
  const w = await openW2World({
    model: a => ({ parts: [replyText(`reply-${a.index}`, 'second run answer')], reason: 'stop' }),
  })
  worlds.push(w)
  const conditions = hostService(w, 'conditions')
  const read = conditions.read.bind(conditions)
  conditions.read = input => {
    if (failedExecutions.length === 0) {
      failedExecutions.push(input.advance.execution)
      throw new Error('one conditions read fails')
    }
    return read(input)
  }
  const landed = appendedTo(w)
  await w.createSession('node-failure')
  await w.runRound(1, 'retry this input after the failed execution', 60_000)
  const [execution] = failedExecutions
  if (execution === undefined) throw new Error('the conditions fault was not injected')
  expect(w.endedRuns()).toEqual([{ run: expect.any(String), execution, outcome: 'failed' }])
  expect(ok(await w.probe.readWork(intakeAccess))).toMatchObject({
    run: { kind: 'terminal', terminal: { outcome: 'failed' } },
    pending: ['in-1'],
    awaitingPerson: true,
  })
  expect(w.modelCalls).toHaveLength(0)
  // The fault ends the execution before it takes anything: the end passes before_terminal, then it is written.
  expect(landed).toEqual([
    { kind: 'agent-pass', call: 0, action: null, point: 'before_terminal', chain: [] },
    {
      kind: 'agent-passed',
      call: 0,
      action: null,
      point: 'before_terminal',
      outcome: 'go',
      effect: null,
    },
    {
      kind: 'finished',
      outcome: { kind: 'fail', failure: expect.objectContaining({ category: 'exception' }) },
      standing: expect.any(Object),
    },
  ])

  const [failedEnd] = w.endedRuns()
  const failedRun = await w.runEnd(failedEnd!.run)
  expect(failedRun).toMatchObject({
    conclusion: 'fail',
    failure: { kind: 'node-failed', node: 'loop:default', category: 'exception' },
  })
  // An exception hands over no sentence it vouches for: the end names no diagnostic (Session SPEC 292).
  expect(failedRun?.failure).not.toHaveProperty('diagnostic')

  await w.runRound(2, 'the person answers the failure', 60_000)
  expect(await w.lastOutcome()).toBe('completed')
  const second = w.endedRuns().at(-1)!
  expect(second.execution).not.toBe(execution)
  expect(await w.runEnd(second.run)).toEqual({
    conclusion: 'complete',
    failure: null,
    standing: expect.any(Object),
  })
  expect((await w.batchesTaken(second.run)).flat()).toEqual(['in-1', 'in-2'])
  const secondCalls = w.modelCalls.length
  expect(ok(await w.probe.readWork(intakeAccess))).toMatchObject({
    run: { kind: 'terminal', terminal: { outcome: 'completed' } },
    pending: [],
  })
  expect(await w.runEnd(failedEnd!.run)).toEqual(failedRun)

  await w.runRound(3, 'a fresh question after recovery', 60_000)
  expect(await w.lastOutcome()).toBe('completed')
  expect(w.modelCalls).toHaveLength(secondCalls + 1)
  const third = w.endedRuns().at(-1)!
  expect(third.execution).not.toBe(second.execution)
  expect(third.execution).not.toBe(execution)
  expect((await w.batchesTaken(third.run)).flat()).toEqual(['in-3'])
  expect(await w.runEnd(failedEnd!.run)).toEqual(failedRun)
})

it.each([false, true])(
  'answers saved to a duplicate Model result of settled Run A and keeps it out of Run B, failed A = %s',
  async failFirst => {
    const release = Promise.withResolvers<void>()
    const replays: Array<() => Promise<unknown>> = []
    const firstExecutions: AgentExecutionId[] = []
    let failed = false
    const w = await openW2World({
      model: a => ({
        parts: [replyText(`reply-${a.index}`, `answer ${a.index}`)],
        reason: 'stop',
        ...(a.index === 1 ? { hold: release.promise } : {}),
      }),
      wrapModelReceiver: receiver => ({
        ...receiver,
        async push(input) {
          const answer = await receiver.push(input)
          if ('ok' in answer && input.delivery.kind === 'result' && replays.length === 0) {
            replays.push(() => receiver.push({ ...input, signal: new AbortController().signal }))
          }
          return answer
        },
      }),
    })
    worlds.push(w)
    const conditions = hostService(w, 'conditions')
    const read = conditions.read.bind(conditions)
    conditions.read = input => {
      if (firstExecutions.length === 0) firstExecutions.push(input.advance.execution)
      return read(input)
    }
    // The first read after the original result was saved: the admission of its reply.
    const handoff = hostService(w, 'handoff')
    const prepare = handoff.prepare.bind(handoff)
    handoff.prepare = async input => {
      if (failFirst && replays.length > 0 && !failed) {
        failed = true
        throw new Error('one handoff fails after the original result was saved')
      }
      return prepare(input)
    }
    try {
      await w.createSession(`duplicate-${failFirst}`)
      await w.runRound(1, 'first question', 60_000, 'settled')
      expect(await w.lastOutcome()).toBe(failFirst ? 'failed' : 'completed')
      const firstRun = await w.lastTerminal()
      expect(failed).toBe(failFirst)
      const [firstExecution] = firstExecutions
      const [replay] = replays
      if (firstExecution === undefined || replay === undefined)
        throw new Error('the first result was not saved')

      await w.accept('second', 'second question')
      await w.until(() => w.modelCalls.length === 2)
      const secondExecution = await w.execution()
      expect(secondExecution).not.toBe(firstExecution)
      expect(await replay()).toEqual({
        ok: { key: expect.any(Object), evidence: expect.any(Object) },
      })
      expect(await w.settled(firstExecution)).toBe(true)
      const secondAccess = { ...w.agentAccess, execution: secondExecution }
      const beforeSecondResult = ok(
        await w.probeEntries.read({ ...secondAccess, after: null, limit: 100 }),
      )
      expect(beforeSecondResult.caughtUp).toBe(true)
      expect(beforeSecondResult.items.filter(item => item.entry.kind === 'received')).toHaveLength(
        0,
      )

      release.resolve()
      await w.until(async () => {
        const ended = await w.lastTerminal()
        return ended !== null && ended !== firstRun
      }, 10_000)
      expect(await w.lastOutcome()).toBe('completed')
      const second = w.endedRuns().at(-1)!
      expect(second.execution).toBe(secondExecution)
      expect(await w.runEnd(second.run)).toEqual({
        conclusion: 'complete',
        failure: null,
        standing: expect.any(Object),
      })
    } finally {
      release.resolve()
    }
  },
)

it('after a node fault only closes: a model call the Model never took is answered so, not sent again', async () => {
  let admits = 0
  let faulted = false
  const w = await openW2World({
    model: () => ({ parts: [replyText('r', 'never')], reason: 'stop' }),
    wrapModels: models => ({
      ...models,
      calls: {
        ...models.calls,
        async admit(input) {
          admits += 1
          throw new Error(`the answer of admission ${String(input.call)} was lost on the way back`)
        },
        async contact() {
          return { ok: { kind: faulted ? 'not-accepted' : 'unknown' } }
        },
      },
    }),
  })
  worlds.push(w)
  const entries = w.ctx.get('agentJournalEntries') as {
    receivedOf: (input: unknown) => Promise<unknown>
  }
  const receivedOf = entries.receivedOf.bind(entries)
  entries.receivedOf = input => {
    if (admits === 0 || faulted) return receivedOf(input)
    faulted = true
    return Promise.resolve({
      failure: { kind: 'invalid', field: 'consumption', reason: 'damaged' },
    })
  }
  const landed = appendedTo(w)
  await w.createSession('fault-closes')
  await w.accept('in-1', 'say something')
  await w.until(async () => (await w.lastOutcome()) === 'failed')
  expect(admits).toBe(1)
  expect(landed.filter(entry => entry.kind === 'fed' && entry.call === 2)).toEqual([
    {
      kind: 'fed',
      call: 2,
      answer: { kind: 'inline', value: expect.objectContaining({ ok: false }) },
    },
  ])
  expect(landed.at(-1)).toMatchObject({
    kind: 'finished',
    outcome: { kind: 'fail', failure: { kind: 'node-failed', failureKind: 'invalid' } },
  })
})

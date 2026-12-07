// @module-tag slow
import { expect, it } from 'vitest'
import { entriesOf } from './loop-world.ts'
import { intakeAccess, ok } from './world.ts'
import { hostService, openW2World, replyText } from './w2-world.ts'

it('waits on Session pending input without replacing the completion candidate', async () => {
  let injected = false
  const handIn = Promise.withResolvers<void>()
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  const w = await openW2World({
    model: a => ({
      parts: [replyText(`reply-${a.index}`, 'recovered answer')],
      reason: 'stop',
      hold: a.index === 0 ? first.promise : second.promise,
    }),
  })
  const handoff = hostService(w, 'handoff')
  const prepare = handoff.prepare.bind(handoff)
  handoff.prepare = async input => {
    if (input.kind === 'submit' && String(input.request.reference.input) === 'in-3')
      await handIn.promise
    return prepare(input)
  }
  const conditions = hostService(w, 'conditions')
  const read = conditions.read.bind(conditions)
  conditions.read = input => {
    if (!injected) {
      injected = true
      throw new Error('fail before taking the original input')
    }
    return read(input)
  }
  try {
    await w.createSession('finish-refusal')
    await w.runRound(1, 'recover this input', 10_000)
    const [failedEnd] = w.endedRuns()
    expect(failedEnd).toMatchObject({ outcome: 'failed' })
    if (failedEnd === undefined) throw new Error('the first Run did not end')
    const failed = failedEnd.execution
    expect(ok(await w.probe.readWork(intakeAccess))).toMatchObject({
      awaitingPerson: true,
      pending: ['in-1'],
    })

    await w.accept('in-2', 'another input after the failure')
    await w.until(() => w.modelCalls.length === 1, 10_000)
    await w.accept('in-3', 'an input that arrives after the Run started')
    first.resolve()
    const active = await w.execution()
    expect(active).not.toBe(failed)
    const ends = async () =>
      (await entriesOf(w, active)).filter(
        entry => entry.kind === 'issued' && entry.target.kind === 'finish',
      )
    // The end passed before_terminal and waits: Session holds in-3, which is not handed yet.
    await w.until(async () => {
      const entries = await entriesOf(w, active)
      const last = entries.at(-1)
      return last?.kind === 'agent-passed' && last.point === 'before_terminal'
    }, 10_000)
    expect(await ends()).toMatchObject([{ target: { outcome: { kind: 'complete' } } }])
    const work = ok(await w.probe.readWork(intakeAccess))
    if (work.run.kind !== 'active') throw new Error('the second Run is not active')
    expect(await w.batchesTaken(work.run.run)).toEqual([['in-1', 'in-2']])
    expect(work.pending).toContain('in-3')
    expect(work.handed).not.toContain('in-3')
    expect(w.modelCalls).toHaveLength(1)

    handIn.resolve()
    await w.until(() => w.modelCalls.length === 2, 10_000)
    expect((await w.batchesTaken(work.run.run)).at(-1)).toEqual(['in-3'])
    second.resolve()
    await w.until(async () => (await w.lastOutcome()) === 'completed', 10_000)
    expect(w.modelCalls).toHaveLength(2)
    const ended = w.endedRuns().at(-1)
    expect(ended?.execution).toBe(active)
    expect(await w.runEnd(ended!.run)).toEqual({
      conclusion: 'complete',
      failure: null,
      standing: expect.any(Object),
    })
    expect(ok(await w.probe.readWork(intakeAccess)).pending).toHaveLength(0)
    expect(await w.runEnd(failedEnd.run)).toMatchObject({ conclusion: 'fail' })
  } finally {
    handIn.resolve()
    first.resolve()
    second.resolve()
    await w.close()
  }
})

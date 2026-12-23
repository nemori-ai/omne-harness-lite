// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentLoopJournal, LoopRecordEntry } from '@omne-harness/agent-contract'
import { takeBackOf } from '@omne-harness/session-contract'
import { ordinaryInput } from '@omne-harness/session-contract/testing'
import { appendedTo, loopJournal, openOfficial } from './loop-world.ts'
import { replyText, toolCallBlock, type ModelScript, type W2World } from './w2-world.ts'
import { intakeAccess, ok } from './world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const takeBack = (w: W2World, name: string) => {
  const { input } = ordinaryInput(name)
  const { tenant, session } = intakeAccess
  const operation = takeBackOf(tenant, session, input)
  return w.intake.work.takeBackInput({ ...intakeAccess, operation, input })
}
const work = async (w: W2World) => ok(await w.probe.readWork(intakeAccess))
const handedIn = (w: W2World, name: string) => async () =>
  (await work(w)).handed.some(input => String(input) === name)
const ended = (w: W2World) => w.until(() => w.endedRuns().length === 1, 30_000)
const wordsOf = (landed: readonly LoopRecordEntry[]) =>
  landed.flatMap(entry => {
    if (entry.kind !== 'fed' || entry.answer.kind !== 'inline') return []
    const { inputs } = entry.answer.value as { inputs?: readonly { text: string }[] }
    return inputs === undefined ? [] : [inputs.map(input => input.text)]
  })

const readOnce: ModelScript = a =>
  a.index === 0
    ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
    : { parts: [replyText(`done-${a.index}`, 'done')], reason: 'stop' }

// A tool call holds the step while the person writes on: their words are with the execution and no step read them.
async function reading(name: string) {
  const held = Promise.withResolvers<void>()
  const w = await openOfficial(worlds, {
    model: readOnce,
    tool: () => ({ content: [replyText('read', 'read')], hold: held.promise }),
  })
  const landed = appendedTo(w)
  await w.createSession(name)
  await w.accept('in-1', 'read it')
  await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
  return { w, landed, finishReading: () => held.resolve() }
}

// The commit after which `when` holds is answered only once `then` ran: what a person does right then comes first.
function rightAfter(w: W2World, when: (entry: LoopRecordEntry) => boolean, then: () => unknown) {
  const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = journal.appendLoop.bind(journal)
  let done = false
  journal.appendLoop = async input => {
    const answer = await append(input)
    if (!done && 'ok' in answer && input.append.some(when)) {
      done = true
      await then()
    }
    return answer
  }
}

describe('words taken back while an execution holds them', () => {
  it('are not read by the next step: it takes the others, in their order', async () => {
    const { w, landed, finishReading } = await reading('take-back-between')
    for (const [name, text] of [
      ['in-2', 'first thought'],
      ['in-3', 'second thought'],
      ['in-4', 'third thought'],
    ] as const) {
      await w.accept(name, text)
      await w.until(handedIn(w, name), 15_000)
    }
    ok(await takeBack(w, 'in-3'))
    finishReading()
    await ended(w)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(wordsOf(landed)).toEqual([['read it'], ['first thought', 'third thought']])
    expect(JSON.stringify(await w.modelView())).not.toContain('second thought')
    expect(await takeBack(w, 'in-4')).toMatchObject({ failure: { kind: 'conflict' } })
  })

  it('leave the Run as if they were never said, when nothing else waits', async () => {
    const { w, landed, finishReading } = await reading('take-back-only')
    await w.accept('in-2', 'never mind')
    await w.until(handedIn(w, 'in-2'), 15_000)
    ok(await takeBack(w, 'in-2'))
    finishReading()
    await ended(w)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(wordsOf(landed)).toEqual([['read it'], []])
    expect(w.modelCalls).toHaveLength(2)
    expect((await work(w)).pending).toEqual([])
  })

  it('right after an end was put off for them, end the Run: the model is not asked about nothing', async () => {
    const held = Promise.withResolvers<void>()
    const w = await openOfficial(worlds, {
      model: a => ({
        parts: [replyText(`r-${a.index}`, 'done')],
        reason: 'stop',
        hold: held.promise,
      }),
    })
    const landed = appendedTo(w)
    const answers: unknown[] = []
    const putOff = (entry: LoopRecordEntry) =>
      entry.kind === 'fed' && JSON.stringify(entry.answer).includes('input not taken')
    rightAfter(w, putOff, async () => void answers.push(await takeBack(w, 'in-2')))
    await w.createSession('take-back-at-end')
    await w.accept('in-1', 'say something')
    await w.until(() => w.modelCalls.length === 1, 15_000)
    await w.accept('in-2', 'and more')
    await w.until(handedIn(w, 'in-2'), 15_000)
    held.resolve()
    await ended(w)
    expect(answers).toMatchObject([{ ok: { recovered: false } }])
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(w.modelCalls).toHaveLength(1)
    expect(landed).toContainEqual(expect.objectContaining({ kind: 'blocked', by: 'taken-back' }))
  })

  it('after they kept a failed model call from ending the Run, have the model asked once more', async () => {
    const held = Promise.withResolvers<void>()
    const w = await openOfficial(worlds, {
      model: a =>
        a.index === 0
          ? { parts: [], reason: 'stop', hold: held.promise }
          : { parts: [replyText('second', 'here it is')], reason: 'stop' },
    })
    const answers: unknown[] = []
    const spared = (entry: LoopRecordEntry) =>
      entry.kind === 'fed' && entry.answer.kind === 'received'
    rightAfter(w, spared, async () => void answers.push(await takeBack(w, 'in-2')))
    await w.createSession('take-back-after-failure')
    await w.accept('in-1', 'say something')
    await w.until(() => w.modelCalls.length === 1, 15_000)
    await w.accept('in-2', 'and more')
    await w.until(handedIn(w, 'in-2'), 15_000)
    held.resolve()
    await ended(w)
    expect(answers).toMatchObject([{ ok: { recovered: false } }])
    expect(w.modelCalls).toHaveLength(2)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(JSON.stringify(await w.modelView())).toContain('here it is')
  })

  it('are out of reach from the commit that took them, also while Session still lists them as waiting', async () => {
    const { w, landed, finishReading } = await reading('take-back-just-read')
    await w.accept('in-2', 'just read')
    await w.until(handedIn(w, 'in-2'), 15_000)
    const answers: unknown[] = []
    const waited: boolean[] = []
    rightAfter(
      w,
      entry => entry.kind === 'taken',
      async () => {
        waited.push((await work(w)).pending.some(input => String(input) === 'in-2'))
        answers.push(await takeBack(w, 'in-2'))
      },
    )
    finishReading()
    await ended(w)
    expect(waited).toEqual([true])
    expect(answers).toMatchObject([{ failure: { kind: 'conflict' } }])
    expect(wordsOf(landed)).toEqual([['read it'], ['just read']])
  })

  it('between the read of a batch and its commit, have the step read its batch again', async () => {
    const { w, landed, finishReading } = await reading('take-back-in-the-middle')
    await w.accept('in-2', 'too late?')
    await w.accept('in-3', 'keep this')
    await w.until(handedIn(w, 'in-3'), 15_000)
    const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
    const append = journal.appendLoop.bind(journal)
    const answers: unknown[] = []
    journal.appendLoop = async input => {
      const takes = input.events.some(
        event =>
          event.kind === 'input-taken' && event.batch.ordered.some(id => String(id) === 'in-2'),
      )
      if (takes && answers.length === 0) answers.push(await takeBack(w, 'in-2'))
      return append(input)
    }
    finishReading()
    await ended(w)
    expect(answers).toMatchObject([{ ok: { recovered: false } }])
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(wordsOf(landed)).toEqual([['read it'], ['keep this']])
    expect(JSON.stringify(await w.modelView())).not.toContain('too late?')
  })
})

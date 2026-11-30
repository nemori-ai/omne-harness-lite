import { describe, expect, it } from 'vitest'
import type { AgentExecutionId, Failure } from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { HandoverAnswer, HandoverAsked } from '../src/engine/handover.ts'
import { RuntimeSlot, drainingRefusal, type Attempt, type SlotDrive } from '../src/engine/slot.ts'
import { attachment, evidence, execution, instance, operation } from './journal-support.ts'

// The properties of `verification/reservation` on the slot itself, one test each, named after the property.
const HERE = instance()
const A = execution('exec-a')
const B = execution('exec-b')
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

function fakeDrive(of: AgentExecutionId, at = HERE) {
  const done = Promise.withResolvers<Failure | null>()
  const asked: HandoverAsked[] = []
  let answer = (): HandoverAnswer => {
    done.resolve(null)
    return succeed(evidence('handed'))
  }
  const drive: SlotDrive = {
    authority: {
      execution: of,
      executionAttachment: attachment(),
      instance: at,
      generation: '1',
      source: evidence('attached'),
    },
    run: () => done.promise,
    handExecutionOver: request => {
      asked.push(request)
      return Promise.resolve(answer())
    },
  }
  const refuses = (failure: Failure) => {
    answer = () => fail(failure)
  }
  return { drive, asked, end: () => done.resolve(null), refuses }
}

const slotOf = (stopped: AgentExecutionId[] = []) =>
  new RuntimeSlot<SlotDrive, string>(HERE, executionStopped => stopped.push(executionStopped))
const admitted = (of = A, op = 'op-1', asked: string | null = 'asked-1') => ({
  execution: of,
  operation: operation(op),
  asked,
})
const driven = (drive: SlotDrive) => async (): Promise<Attempt<SlotDrive, string>> => ({
  kind: 'driven',
  drive,
})
const busy = { kind: 'refused', failure: { kind: 'busy' } }
const passes = async (): Promise<Outcome<unknown, Failure>> => succeed(null)
const QUIESCE = operation('quiesce-1')

describe('the slot of a runtime', () => {
  it('OneDrive: while one execution is driven, any new admission is busy; the same operation asking the same is recognised', async () => {
    const slot = slotOf()
    const a = fakeDrive(A)
    expect(await slot.admit(admitted(), driven(a.drive))).toEqual(succeed(null))
    expect(slot.row(admitted(B, 'op-2'))).toEqual(busy)
    expect(slot.row(admitted(A, 'op-2'))).toEqual(busy)
    expect(slot.row(admitted())).toEqual({ kind: 'recognised' })
    expect(slot.row(admitted(A, 'op-1', 'asked-2'))).toEqual({
      kind: 'refused',
      failure: { kind: 'conflict', operation: operation('op-1') },
    })
    a.end()
    await settle()
    expect(slot.state().kind).toBe('idle')
    expect(slot.row(admitted())).toEqual({ kind: 'recognised' })
  })

  it('UnknownKeepsSlot: an admission whose commit is unknown keeps the slot until a retry settles it', async () => {
    const slot = slotOf()
    const failure = { kind: 'commit-unknown', operation: operation('op-1') } as const
    const unknown = async (): Promise<Attempt<SlotDrive, string>> => ({
      kind: 'unknown',
      opening: 'opening-1',
      failure,
    })
    expect(await slot.admit(admitted(), unknown)).toEqual(fail(failure))
    expect(slot.state().kind).toBe('reserved')
    expect(slot.row(admitted())).toEqual({ kind: 'retry', opening: 'opening-1' })
    expect(slot.row(admitted(B, 'op-2'))).toEqual(busy)
    const refused = { kind: 'conflict', operation: operation('op-1') } as const
    const settled = async (): Promise<Attempt<SlotDrive, string>> => ({
      kind: 'not-taken',
      failure: refused,
    })
    expect(await slot.admit(admitted(), settled)).toEqual(fail(refused))
    expect(slot.state().kind).toBe('idle')
  })

  it('ReportTruthful: an admission under way reports the slot reserved; the same request joins its outcome, another is busy', async () => {
    const slot = slotOf()
    const a = fakeDrive(A)
    const gate = Promise.withResolvers<Attempt<SlotDrive, string>>()
    const first = slot.admit(admitted(), () => gate.promise)
    expect(slot.state().kind).toBe('reserved')
    const joined = slot.row(admitted())
    expect(slot.row(admitted(B, 'op-2'))).toEqual(busy)
    gate.resolve({ kind: 'driven', drive: a.drive })
    expect(await first).toEqual(succeed(null))
    if (joined.kind !== 'join') throw new Error(`a join was expected, not ${joined.kind}`)
    expect(await joined.outcome).toEqual(succeed(null))
    expect(slot.state()).toMatchObject({ kind: 'occupied', execution: A })
  })

  it('NoAdmissionWhileDraining: a quiesce drains from its access check on; a refused check lifts it again', async () => {
    const slot = slotOf()
    const check = Promise.withResolvers<Outcome<unknown, Failure>>()
    const quiesced = slot.quiesce(() => check.promise, QUIESCE, evidence('reason'))
    expect(slot.row(admitted())).toEqual({ kind: 'refused', failure: drainingRefusal('invoke') })
    expect(await slot.resume(A, operation('resume-1'), driven(fakeDrive(A).drive))).toEqual(
      fail(drainingRefusal('resume')),
    )
    check.resolve(fail({ kind: 'busy' }))
    expect(await quiesced).toEqual(fail({ kind: 'busy' }))
    expect(slot.row(admitted())).toEqual({ kind: 'admit' })
  })

  it('NoRetiredWork: the drain waits for an admission under way and hands its drive over before it answers drained', async () => {
    const stopped: AgentExecutionId[] = []
    const slot = slotOf(stopped)
    const a = fakeDrive(A)
    const gate = Promise.withResolvers<Attempt<SlotDrive, string>>()
    const admitting = slot.admit(admitted(), () => gate.promise)
    let answered = false
    const quiesced = slot.quiesce(passes, QUIESCE, evidence('reason'))
    void quiesced.then(() => (answered = true))
    await settle()
    expect(answered).toBe(false)
    gate.resolve({ kind: 'driven', drive: a.drive })
    await admitting
    const drained = await quiesced
    expect(drained).toMatchObject({ ok: { kind: 'drained', remaining: [] } })
    expect(a.asked).toEqual([{ operation: QUIESCE, reason: evidence('reason') }])
    expect(stopped).toEqual([A])
    expect(slot.row(admitted(B, 'op-2'))).toEqual({
      kind: 'refused',
      failure: drainingRefusal('invoke'),
    })
    expect(slot.row(admitted())).toEqual({ kind: 'recognised' })
    expect(await slot.quiesce(passes, QUIESCE, evidence('reason'))).toEqual(drained)
    expect(await slot.quiesce(passes, QUIESCE, evidence('another'))).toEqual(
      fail({ kind: 'conflict', operation: QUIESCE }),
    )
  })

  it('a drive that cannot hand over leaves the quiesce unresolved, naming its execution', async () => {
    const slot = slotOf()
    const a = fakeDrive(A)
    a.refuses({ kind: 'commit-unknown', operation: operation('commit-1') })
    await slot.admit(admitted(), driven(a.drive))
    expect(await slot.quiesce(passes, QUIESCE, evidence('reason'))).toMatchObject({
      ok: { kind: 'unresolved', remaining: [A] },
    })
    expect(slot.state()).toMatchObject({ kind: 'occupied', execution: A })
  })

  it('shows an observer each change of its state: reserved, occupied, idle once the drive stops (Agent SPEC 183)', async () => {
    const slot = slotOf()
    const watch = new AbortController()
    const seen = slot.observe(watch.signal)
    const next = async () => (await seen.next()).value
    expect(await next()).toEqual({ kind: 'state', value: { kind: 'idle', instance: HERE } })
    const a = fakeDrive(A)
    const gate = Promise.withResolvers<Attempt<SlotDrive, string>>()
    const admitting = slot.admit(admitted(), () => gate.promise)
    expect(await next()).toEqual({ kind: 'state', value: { kind: 'reserved', instance: HERE } })
    gate.resolve({ kind: 'driven', drive: a.drive })
    await admitting
    expect(await next()).toMatchObject({ kind: 'state', value: { kind: 'occupied', execution: A } })
    a.end()
    expect(await next()).toEqual({ kind: 'state', value: { kind: 'idle', instance: HERE } })
    watch.abort()
    expect(await next()).toEqual({ kind: 'ended', reason: 'closed' })
  })

  it('ends the observation as retired once a quiesce drained the slot', async () => {
    const slot = slotOf()
    const seen = slot.observe(new AbortController().signal)
    await seen.next()
    await slot.quiesce(passes, QUIESCE, evidence('reason'))
    expect((await seen.next()).value).toEqual({ kind: 'ended', reason: 'retired' })
  })

  it('an attachment recognised under another instance is not driven here (Agent SPEC 109)', async () => {
    const slot = slotOf()
    const elsewhere = fakeDrive(A, instance('instance-2'))
    expect(await slot.admit(admitted(), driven(elsewhere.drive))).toEqual(succeed(null))
    expect(slot.state().kind).toBe('idle')
    expect(slot.driveOf(A)).toBeUndefined()
  })
})

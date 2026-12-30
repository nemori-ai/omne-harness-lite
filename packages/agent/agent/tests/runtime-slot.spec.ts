import { describe, expect, it } from 'vitest'
import type {
  AgentExecutionId,
  ExecutionRevision,
  Failure,
  LoopStood,
} from '@omne-harness/agent-contract'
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
  const stands: { at: LoopStood | null } = { at: null }
  let answer = (): HandoverAnswer => {
    done.resolve(null)
    return succeed(evidence('handed'))
  }
  const drive: SlotDrive = {
    ending: false,
    authority: {
      execution: of,
      executionAttachment: attachment(),
      instance: at,
      generation: '1',
      source: evidence('attached'),
    },
    run: () => done.promise,
    decider: { standing: () => stands.at },
    handExecutionOver: request => {
      asked.push(request)
      return Promise.resolve(answer())
    },
  }
  const refuses = (failure: Failure) => {
    answer = () => fail(failure)
  }
  return { drive, asked, stands, end: () => done.resolve(null), refuses }
}
const stood = (revision: number, node: string): LoopStood => ({
  revision: `revision-${revision}` as ExecutionRevision,
  root: { node, call: revision, walked: [], shares: null },
  detached: [],
  exits: [],
})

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
const withdrawn = async (): Promise<Outcome<null, Failure>> => succeed(null)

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

  it('OneDrive: an execution taken up here under another operation is asked of the journal once; what it recognised is known then, and the slot is as it was', async () => {
    const slot = slotOf()
    const a = fakeDrive(A)
    expect(slot.close(A, a.drive)).toEqual(succeed(null))
    const state = slot.state()
    expect(slot.row(admitted(B, 'op-2'))).toEqual(busy)
    expect(slot.row(admitted())).toEqual({ kind: 'recall' })
    const ended = async (): Promise<Attempt<SlotDrive, string>> => ({
      kind: 'not-taken',
      failure: { kind: 'terminal' },
    })
    expect(await slot.recall(admitted(), ended)).toEqual(fail({ kind: 'terminal' }))
    expect(slot.row(admitted())).toEqual({ kind: 'recall' })
    expect(await slot.recall(admitted(), driven(fakeDrive(A).drive))).toEqual(succeed(null))
    expect(slot.row(admitted())).toEqual({ kind: 'recognised' })
    expect(slot.row(admitted(A, 'op-2'))).toEqual(busy)
    expect(slot.state()).toEqual(state)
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
    expect(slot.row(admitted(A, 'op-2'))).toEqual(busy)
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
    const quiesced = slot.quiesce(() => check.promise, QUIESCE, evidence('reason'), withdrawn)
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
    const quiesced = slot.quiesce(passes, QUIESCE, evidence('reason'), withdrawn)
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
    expect(await slot.quiesce(passes, QUIESCE, evidence('reason'), withdrawn)).toEqual(drained)
    expect(await slot.quiesce(passes, QUIESCE, evidence('another'), withdrawn)).toEqual(
      fail({ kind: 'conflict', operation: QUIESCE }),
    )
  })

  it('a quiesce of another operation while one drains joins that drain: the drive is handed over once, under the first', async () => {
    const slot = slotOf()
    const a = fakeDrive(A)
    const gate = Promise.withResolvers<Attempt<SlotDrive, string>>()
    const admitting = slot.admit(admitted(), () => gate.promise)
    const first = slot.quiesce(passes, QUIESCE, evidence('reason'), withdrawn)
    const second = slot.quiesce(passes, operation('quiesce-2'), evidence('other'), withdrawn)
    await settle()
    gate.resolve({ kind: 'driven', drive: a.drive })
    await admitting
    const [drained, joined] = await Promise.all([first, second])
    expect(drained).toMatchObject({ ok: { kind: 'drained', remaining: [] } })
    expect(joined).toEqual(drained)
    expect(a.asked).toEqual([{ operation: QUIESCE, reason: evidence('reason') }])
  })

  it('a drained slot withdraws its registration before it answers drained; a withdrawal that fails is answered and the next quiesce tries again', async () => {
    const slot = slotOf()
    const away = { kind: 'unavailable', owner: 'agentRegistration', diagnostic: 'away' } as const
    const tries: string[] = []
    const withdraw = (answer: Outcome<null, Failure>) => async () => {
      tries.push('withdraw')
      return answer
    }
    expect(await slot.quiesce(passes, QUIESCE, evidence('reason'), withdraw(fail(away)))).toEqual(
      fail(away),
    )
    expect(slot.row(admitted())).toEqual({ kind: 'refused', failure: drainingRefusal('invoke') })
    const drained = await slot.quiesce(passes, QUIESCE, evidence('reason'), withdraw(succeed(null)))
    expect(drained).toMatchObject({ ok: { kind: 'drained', remaining: [] } })
    expect(await slot.quiesce(passes, QUIESCE, evidence('reason'), withdraw(fail(away)))).toEqual(
      drained,
    )
    expect(tries).toEqual(['withdraw', 'withdraw'])
  })

  it('waits for a drive whose record ended under it to leave, and answers drained: an ending execution needs no handing over', async () => {
    const slot = slotOf()
    const a = fakeDrive(A)
    const ending = { ...a.drive, ending: true }
    a.refuses({ kind: 'terminal' })
    await slot.admit(admitted(), driven(ending))
    let answered = false
    const quiesced = slot.quiesce(passes, QUIESCE, evidence('reason'), withdrawn)
    void quiesced.then(() => (answered = true))
    await settle()
    expect(answered).toBe(false)
    a.end()
    expect(await quiesced).toMatchObject({ ok: { kind: 'drained', remaining: [] } })
  })

  it('a drive that cannot hand over leaves the quiesce unresolved, naming its execution', async () => {
    const slot = slotOf()
    const a = fakeDrive(A)
    a.refuses({ kind: 'commit-unknown', operation: operation('commit-1') })
    await slot.admit(admitted(), driven(a.drive))
    expect(await slot.quiesce(passes, QUIESCE, evidence('reason'), withdrawn)).toMatchObject({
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
    await slot.quiesce(passes, QUIESCE, evidence('reason'), withdrawn)
    expect((await seen.next()).value).toEqual({ kind: 'ended', reason: 'retired' })
  })

  it('shows where an execution stands at once, then each change: absent until its drive folded a read, absent again once the drive left', async () => {
    const slot = slotOf()
    const watch = new AbortController()
    const seen = slot.standings(A, watch.signal)
    const next = async () => (await seen.next()).value
    expect(await next()).toEqual({ kind: 'absent' })
    const a = fakeDrive(A)
    await slot.admit(admitted(), driven(a.drive))
    a.stands.at = stood(1, 'take')
    slot.wake()
    expect(await next()).toEqual({ kind: 'standing', value: stood(1, 'take') })
    a.stands.at = stood(2, 'model')
    slot.wake()
    expect(await next()).toEqual({ kind: 'standing', value: stood(2, 'model') })
    a.end()
    expect(await next()).toEqual({ kind: 'absent' })
    watch.abort()
    expect(await next()).toEqual({ kind: 'ended', reason: 'closed' })
  })

  it('shows a standing once however many reads were folded to it: a later revision of the same standing is no change', async () => {
    const slot = slotOf()
    const a = fakeDrive(A)
    await slot.admit(admitted(), driven(a.drive))
    a.stands.at = stood(1, 'take')
    const seen = slot.standings(A, new AbortController().signal)
    expect((await seen.next()).value).toEqual({ kind: 'standing', value: stood(1, 'take') })
    const later = seen.next()
    a.stands.at = { ...stood(1, 'take'), revision: stood(5, 'take').revision }
    slot.wake()
    await settle()
    a.stands.at = { ...stood(3, 'model'), revision: stood(6, 'model').revision }
    slot.wake()
    expect((await later).value).toMatchObject({ value: { root: { node: 'model' } } })
  })

  it('misses no change made between two looks, and shows the standing of no other execution', async () => {
    const slot = slotOf()
    const a = fakeDrive(A)
    await slot.admit(admitted(), driven(a.drive))
    a.stands.at = stood(1, 'take')
    const seen = slot.standings(A, new AbortController().signal)
    const other = slot.standings(B, new AbortController().signal)
    await seen.next()
    a.stands.at = stood(2, 'model')
    slot.wake()
    expect((await seen.next()).value).toEqual({ kind: 'standing', value: stood(2, 'model') })
    expect((await other.next()).value).toEqual({ kind: 'absent' })
  })

  it('ends the standing shown as retired once a quiesce drained the slot', async () => {
    const slot = slotOf()
    const seen = slot.standings(A, new AbortController().signal)
    await seen.next()
    await slot.quiesce(passes, QUIESCE, evidence('reason'), withdrawn)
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

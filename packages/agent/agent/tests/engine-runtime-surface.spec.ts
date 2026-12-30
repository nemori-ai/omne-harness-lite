import { describe, expect, it } from 'vitest'
import { createLoopRuntime, OFFICIAL_LOOP, type AgentMeasureEvent } from '@omne-harness/agent'
import { createTestAgentDependencies } from '@omne-harness/agent/testing'
import { straightLoop, NO_STANDING } from '@omne-harness/agent-contract/testing'
import type {
  AgentExecutionHandle,
  AgentExecutionId,
  Failure,
  LoopFailure,
  LoopRecordEntry,
  LoopRecordRead,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { options, registrationHandle } from './factory-support.ts'
import {
  adoptsBare,
  access,
  acceptedInput,
  attachment,
  evidence,
  execution,
  failure,
  instance,
  ok,
  operation,
  otherTenant,
  type Principal,
} from './journal-support.ts'

const FAILURE: LoopFailure = {
  kind: 'node-failed',
  category: 'exception',
  failureKind: 'invalid',
  diagnostic: 'boom',
  at: '2026-01-01T00:00:00.000Z',
  cause: evidence('stopped'),
}
const ENDED_FAILED: readonly LoopRecordEntry[] = [
  {
    kind: 'adopted',
    adoption: { name: 'default', version: 'v1', attendance: 'attended', closing: 'custody' },
  },
  { kind: 'finished', standing: NO_STANDING, outcome: { kind: 'fail', failure: FAILURE } },
]
const PAGE = { kind: 'page', events: [], next: null } as const
const loose = (value: unknown) => value as never
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

type Reports = Parameters<typeof createLoopRuntime>[2]
type Loaded = (input: unknown) => Promise<Outcome<LoopRecordRead, Failure>>
type Opened = (execution: AgentExecutionId) => Promise<Outcome<unknown, Failure>>

const authorityOf = (of: AgentExecutionId) => ({
  execution: of,
  executionAttachment: attachment(),
  instance: instance(),
  generation: '1',
  source: evidence('attached'),
})
const opens: Opened = async of => succeed({ receipt: {}, authority: authorityOf(of) })
const gone: Loaded = async () => fail({ kind: 'terminal' })

type Of = Readonly<{
  reports?: Partial<Reports>
  loaded?: Loaded
  opened?: Opened
  submitted?: () => Promise<Outcome<unknown, Failure>>
  abandoned?: () => Promise<Outcome<unknown, Failure>>
  detached?: () => Promise<Outcome<unknown, Failure>>
  /** What the journal answers a commit of the record; taken when not given. */
  taken?: () => Outcome<unknown, Failure>
  delaysMs?: readonly number[]
  graphs?: (input: Readonly<{ digest: string }>) => Promise<Outcome<unknown, Failure>>
}>

// An engine runtime over the test dependencies and a loop journal it opens on and reads as `loaded` says.
function runtimeOf(of: Of = {}) {
  const assembly = createTestAgentDependencies<Principal>()
  const { dependencies, controls } = assembly
  adoptsBare(controls)
  const journalReads: string[] = []
  const appended: unknown[] = []
  const abandoned: unknown[] = []
  const withdrawn: string[] = []
  const inputs: string[] = []
  const runs: AgentMeasureEvent[] = []
  const output = {
    ...dependencies.journal.output,
    read: async () => {
      journalReads.push('read')
      return succeed(loose(PAGE))
    },
    async *events() {
      journalReads.push('events')
      yield succeed(loose(PAGE))
    },
  }
  const loops = loose({
    journal: {
      openLoop: (input: Readonly<{ execution: AgentExecutionId }>) =>
        (of.opened ?? opens)(input.execution),
      loadLoop: of.loaded ?? gone,
      appendLoop: async (input: unknown) => {
        const answer = of.taken?.() ?? succeed({})
        if ('ok' in answer) appended.push(input)
        return answer
      },
    },
    definitions: {
      facts: async () => ({ ok: { definitions: { kind: 'any' }, modelKinds: { kind: 'any' } } }),
    },
    graphs: { read: of.graphs ?? (async () => fail({ kind: 'unsupported' })) },
    runs: {},
  })
  const journal = {
    ...dependencies.journal,
    output,
    inputAcceptance: async () => {
      inputs.push('inputAcceptance')
      return succeed(null)
    },
    submit: async () => {
      inputs.push('submit')
      return loose(of.submitted === undefined ? succeed({}) : await of.submitted())
    },
    ...(of.detached === undefined ? {} : { detach: loose(of.detached) }),
    abandon: async (input: unknown) => {
      abandoned.push(input)
      return loose(of.abandoned === undefined ? succeed({}) : await of.abandoned())
    },
  }
  const measure = (event: AgentMeasureEvent) => {
    if (event.pass === 'run' && event.phase === 'start') runs.push(event)
  }
  const reports = { stopped() {}, endedFailed() {}, waiting() {}, measure, ...of.reports }
  const configured = of.delaysMs === undefined ? {} : { reconciliationDelaysMs: of.delaysMs }
  const created = createLoopRuntime(
    {
      ...dependencies,
      journal,
      registration: registrationHandle(instance(), withdrawn),
      loops,
    },
    options(configured),
    reports,
  )
  return {
    runtime: ok(created),
    controls,
    journalReads,
    appended,
    abandoned,
    withdrawn,
    inputs,
    runs,
  }
}

type Runtime = ReturnType<typeof runtimeOf>['runtime']

const invoke = (runtime: Runtime, id = 'exec-1') =>
  runtime.invoke({
    ...access,
    execution: execution(id),
    operation: operation(`invoke-${id}`),
    initial: [acceptedInput(`input-${id}`, `hello ${id}`)],
    grant: null,
    attendance: 'attended',
    loop: 'default',
  })

const quiesce = (runtime: Runtime) =>
  runtime.quiesce({ ...access, operation: operation('quiesce-1'), reason: evidence('stop') })

type Who = typeof access | typeof otherTenant

const readOf = (
  handle: AgentExecutionHandle<Principal>,
  who: Who = access,
  id = handle.execution,
) => handle.output.read({ ...who, execution: id, after: null, limit: 10 })

async function firstEvents(
  handle: AgentExecutionHandle<Principal>,
  who: Who = access,
  id = handle.execution,
) {
  const controller = new AbortController()
  for await (const page of handle.output.events({
    ...who,
    execution: id,
    after: null,
    signal: controller.signal,
  })) {
    controller.abort()
    return page
  }
  throw new Error('events yielded nothing')
}

const foreign = { kind: 'invalid', field: 'execution', reason: 'not the execution of this handle' }

describe('the read eligibility of an engine handle (Agent SPEC 139, 140, 329)', () => {
  it('answers a read and the events of another tenant denied, and reads nothing', async () => {
    const { runtime, journalReads } = runtimeOf()
    const handle = ok(await invoke(runtime))
    expect(failure(await readOf(handle, otherTenant))).toEqual({ kind: 'denied', action: 'read' })
    expect(failure(await firstEvents(handle, otherTenant))).toEqual({
      kind: 'denied',
      action: 'events',
    })
    expect(journalReads).toEqual([])
  })

  it.each(['denied', 'unavailable'] as const)(
    'answers a read and the events %s when the access check answers so, and reads nothing',
    async answer => {
      const { runtime, controls, journalReads } = runtimeOf()
      const handle = ok(await invoke(runtime))
      controls.access.check.always(input =>
        input.operation === 'read' || input.operation === 'events'
          ? answer === 'denied'
            ? { kind: 'denied' }
            : { kind: 'unavailable', diagnostic: 'authorization offline' }
          : { kind: 'allowed', evidence: evidence('allowed') },
      )
      const expected = (action: string) =>
        answer === 'denied'
          ? { kind: 'denied', action }
          : { kind: 'unavailable', owner: 'agentAccessCheck', diagnostic: 'authorization offline' }
      expect(failure(await readOf(handle))).toEqual(expected('read'))
      expect(failure(await firstEvents(handle))).toEqual(expected('events'))
      expect(journalReads).toEqual([])
    },
  )

  it('answers a read and the events of another execution invalid, and reads nothing', async () => {
    const { runtime, journalReads } = runtimeOf()
    const handle = ok(await invoke(runtime))
    const other = execution('exec-other')
    expect(failure(await readOf(handle, access, other))).toEqual(foreign)
    expect(failure(await firstEvents(handle, access, other))).toEqual(foreign)
    expect(journalReads).toEqual([])
  })

  it('negative control: its own tenant, an allowed check and its own execution read the Journal', async () => {
    const { runtime, journalReads } = runtimeOf()
    const handle = ok(await invoke(runtime))
    expect(ok(await readOf(handle))).toEqual(PAGE)
    expect(ok(await firstEvents(handle))).toEqual(PAGE)
    expect(journalReads).toEqual(['read', 'events'])
  })
})

// A drive that sleeps on its wait: its first read is stale, every later one an open record under its own attachment.
const openUnder = (executionAttachment: unknown) =>
  loose({
    revision: '1',
    entries: ENDED_FAILED.slice(0, 1),
    controls: [],
    effects: [],
    executionAttachment,
  })

function sleeping(submitted?: Of['submitted']) {
  const read = openUnder(authorityOf(execution()))
  let reads = 0
  const loaded: Loaded = async () =>
    (reads += 1) === 1 ? fail({ kind: 'stale-advance' }) : succeed(read)
  return runtimeOf({ loaded, delaysMs: [60_000], ...(submitted ? { submitted } : {}) })
}

const turns = async (count: number) => {
  for (let turn = 0; turn < count; turn += 1) await settle()
}

const submitOf = (
  handle: AgentExecutionHandle<Principal>,
  who: Who = access,
  id = handle.execution,
) =>
  handle.input.submit({
    ...who,
    execution: id,
    operation: operation('submit-2'),
    value: acceptedInput('input-2', 'second'),
  })

describe('the submit of an engine handle (Agent SPEC 139, 140)', () => {
  it('answers another tenant denied before it reads anything, and wakes nothing', async () => {
    const { runtime, controls, inputs, runs } = sleeping()
    const handle = ok(await invoke(runtime))
    await turns(20)
    const slept = runs.length
    const prepared = controls.handoff.prepare.calls.length
    expect(failure(await submitOf(handle, otherTenant))).toEqual({
      kind: 'denied',
      action: 'submit',
    })
    await turns(20)
    expect(inputs).toEqual([])
    expect(controls.handoff.prepare.calls).toHaveLength(prepared)
    expect(runs).toHaveLength(slept)
  })

  it('answers a check that denies submit before it reads or saves anything', async () => {
    const { runtime, controls, inputs } = sleeping()
    const handle = ok(await invoke(runtime))
    const prepared = controls.handoff.prepare.calls.length
    controls.access.check.always(input =>
      input.operation === 'submit'
        ? { kind: 'denied' }
        : { kind: 'allowed', evidence: evidence('allowed') },
    )
    expect(failure(await submitOf(handle))).toEqual({ kind: 'denied', action: 'submit' })
    expect(inputs).toEqual([])
    expect(controls.handoff.prepare.calls).toHaveLength(prepared)
  })

  it('answers the identity of another execution invalid, and reads nothing', async () => {
    const { runtime, controls, inputs } = sleeping()
    const handle = ok(await invoke(runtime))
    const prepared = controls.handoff.prepare.calls.length
    expect(failure(await submitOf(handle, access, execution('exec-other')))).toEqual(foreign)
    expect(inputs).toEqual([])
    expect(controls.handoff.prepare.calls).toHaveLength(prepared)
  })

  it('wakes the drive on its wait once the submit is accepted', async () => {
    const { runtime, inputs, runs } = sleeping()
    const handle = ok(await invoke(runtime))
    await turns(20)
    const slept = runs.length
    expect(slept).toBeGreaterThan(0)
    ok(await submitOf(handle))
    expect(inputs).toEqual(['inputAcceptance', 'submit'])
    await turns(20)
    expect(runs.length).toBeGreaterThan(slept)
  })

  it('wakes nothing when the submit is refused', async () => {
    const refusal = { kind: 'conflict', operation: operation('submit-2') } as const
    const { runtime, inputs, runs } = sleeping(async () => fail(refusal))
    const handle = ok(await invoke(runtime))
    await turns(20)
    const slept = runs.length
    expect(failure(await submitOf(handle))).toEqual(refusal)
    expect(inputs).toEqual(['inputAcceptance', 'submit'])
    await turns(20)
    expect(runs).toHaveLength(slept)
  })
})

describe('the control and the acknowledge of an engine handle', () => {
  it('answer another tenant denied, and their own tenant unsupported after the check', async () => {
    const { runtime, controls } = runtimeOf()
    const handle = ok(await invoke(runtime))
    const asked = (who: Who) => ({
      ...who,
      execution: handle.execution,
      operation: operation('later'),
    })
    const control = (who: Who) =>
      handle.control.control({
        ...asked(who),
        command: { kind: 'suspend', reason: evidence('pause') },
      } as never)
    const acknowledge = (who: Who) =>
      handle.output.acknowledge({ ...asked(who), through: '1', receipt: null } as never)
    expect(failure(await control(otherTenant))).toEqual({ kind: 'denied', action: 'control' })
    expect(failure(await acknowledge(otherTenant))).toEqual({
      kind: 'denied',
      action: 'acknowledge',
    })
    const checked = controls.access.check.calls.length
    expect(failure(await control(access))).toEqual({ kind: 'unsupported' })
    expect(failure(await acknowledge(access))).toEqual({ kind: 'unsupported' })
    expect(controls.access.check.calls.slice(checked).map(call => call.operation)).toEqual([
      'control',
      'acknowledge',
    ])
  })
})

describe('a quiesce over an opening whose commit is unknown (Agent SPEC 172)', () => {
  it('waits for the opening under way, keeps it in the slot and answers unresolved naming it; nothing is withdrawn', async () => {
    const gate = Promise.withResolvers<void>()
    let opening = 0
    const { runtime, withdrawn } = runtimeOf({
      opened: async () => {
        opening += 1
        await gate.promise
        return fail({ kind: 'commit-unknown', operation: operation('invoke-exec-1') })
      },
    })
    const first = invoke(runtime)
    while (opening === 0) await settle()
    const quiesced = quiesce(runtime)
    await settle()
    gate.resolve()
    expect(failure(await first)).toMatchObject({ kind: 'commit-unknown' })
    expect(ok(await quiesced)).toMatchObject({ kind: 'unresolved', remaining: [execution()] })
    expect(runtime.state()).toEqual({ kind: 'reserved', instance: instance() })
    expect(withdrawn).toEqual([])
  })

  it('answers unresolved naming it when the opening was already unknown before the quiesce', async () => {
    const { runtime, withdrawn } = runtimeOf({
      opened: async () => fail({ kind: 'commit-unknown', operation: operation('invoke-exec-1') }),
    })
    expect(failure(await invoke(runtime))).toMatchObject({ kind: 'commit-unknown' })
    expect(ok(await quiesce(runtime))).toMatchObject({
      kind: 'unresolved',
      remaining: [execution()],
    })
    expect(withdrawn).toEqual([])
  })
})

describe('a receiver of the factory that throws (Agent SPEC 183, 189)', () => {
  it('changes nothing for a drive that stopped: the slot is given back, the retry gets the handle, the next execution is taken, a quiesce drains', async () => {
    const thrown: unknown[] = []
    const escaped: unknown[] = []
    const onEscape = (reason: unknown) => escaped.push(reason)
    process.on('unhandledRejection', onEscape)
    try {
      const { runtime, withdrawn } = runtimeOf({
        loaded: async () => fail({ kind: 'denied', action: 'loadLoop' }),
        reports: {
          stopped(stopped, failed) {
            thrown.push([stopped, failed?.kind])
            throw new Error('the log is gone')
          },
        },
      })
      const handle = ok(await invoke(runtime))
      while (thrown.length === 0) await settle()
      await settle()
      expect(thrown).toEqual([[execution(), 'denied']])
      expect(runtime.state()).toEqual({ kind: 'idle', instance: instance() })
      expect(ok(await invoke(runtime)).execution).toBe(handle.execution)
      expect(ok(await invoke(runtime, 'exec-2')).execution).toBe(execution('exec-2'))
      while (runtime.state().kind !== 'idle') await settle()
      expect(ok(await quiesce(runtime))).toMatchObject({ kind: 'drained', remaining: [] })
      expect(withdrawn).toEqual(['registration.withdraw'])
      await settle()
      expect(escaped).toEqual([])
    } finally {
      process.off('unhandledRejection', onEscape)
    }
  })

  it('changes nothing for a run that ended failed: the end is reported once, the drive leaves as ended, nothing more is written', async () => {
    const ended: LoopFailure[] = []
    const stopped: unknown[] = []
    const read = loose({ revision: '2', entries: ENDED_FAILED, controls: [], effects: [] })
    const { runtime, appended } = runtimeOf({
      loaded: async () => succeed(read),
      reports: {
        endedFailed(_, failed) {
          ended.push(failed)
          throw new Error('receiver broke')
        },
        stopped: (at, failed) => stopped.push([at, failed]),
      },
    })
    ok(await invoke(runtime))
    while (stopped.length === 0) await settle()
    expect(ended).toEqual([FAILURE])
    expect(stopped).toEqual([[execution(), null]])
    expect(runtime.state()).toEqual({ kind: 'idle', instance: instance() })
    expect(appended).toEqual([])
  })
})

describe('a quiesce that waits for a step in which the drive stops by itself', () => {
  const stopsIn = async (last: Awaited<ReturnType<Loaded>>) => {
    const step = Promise.withResolvers<typeof last>()
    const open = openUnder(authorityOf(execution()))
    let stepping = false
    let reads = 0
    let read: Loaded = async () =>
      (reads += 1) === 1 ? fail({ kind: 'stale-advance' }) : succeed(open)
    const made = runtimeOf({
      loaded: input => read(input),
      submitted: async () => {
        read = () => {
          stepping = true
          return step.promise
        }
        return succeed({})
      },
      delaysMs: [60_000],
    })
    const handle = ok(await invoke(made.runtime))
    await turns(5)
    ok(await submitOf(handle))
    while (!stepping) await settle()
    const quiesced = quiesce(made.runtime)
    await turns(5)
    step.resolve(last)
    return { ...made, quiesced: ok(await quiesced) }
  }
  const anothers = { ...authorityOf(execution()), executionAttachment: 'attachment-of-another' }

  it.each([
    ['it may not read the record', fail({ kind: 'denied', action: 'loadLoop' })],
    ['the record is attached to another one', succeed(openUnder(anothers))],
  ])('is drained once the drive has left, where %s', async (_, last) => {
    const { runtime, appended, withdrawn, quiesced } = await stopsIn(loose(last))
    expect(quiesced).toMatchObject({ kind: 'drained', remaining: [] })
    expect(runtime.state()).toEqual({ kind: 'idle', instance: instance() })
    expect(withdrawn).toEqual(['registration.withdraw'])
    expect(appended).toEqual([])
  })
})

describe('a quiesce that comes when the Run is over in the log of the coordinator and the record is not', () => {
  const pinned = {
    name: 'default',
    version: OFFICIAL_LOOP.version,
    attendance: 'attended',
    closing: 'custody',
  } as const
  const command = { kind: 'cancel', reason: evidence('cancel') }
  const reached = { state: 'reached', source: evidence('cancel') }
  const stages = {
    accepted: reached,
    'intent-established': reached,
    'qualification-revoked': reached,
  }
  const cancel = { operation: operation('cancel'), command, stages }
  const STALE = fail({ kind: 'stale-advance' } as const)
  const DOWN = fail({ kind: 'unavailable', owner: 'journal', diagnostic: 'down' } as const)
  type Meanwhile = Readonly<{
    answer?: typeof STALE | typeof DOWN
    written?: readonly unknown[]
    unread?: boolean
    /** Another writer moves the record as often between a read and the commit made over it. */
    moved?: number
  }>
  const parked = async (
    controls: readonly unknown[],
    { answer = STALE, written = controls, unread = false, moved = 0 }: Meanwhile = {},
  ) => {
    const asked: unknown[] = []
    let record: object = {}
    let left = moved
    const away = fail({ kind: 'unavailable', owner: 'journal', diagnostic: 'away' } as const)
    let read: Loaded = async () => away
    const made = runtimeOf({
      loaded: input => (made.appended.length === 0 ? read(input) : gone(input)),
      detached: async (...given: readonly unknown[]) => {
        asked.push(given[0])
        record = { ...record, controls: written }
        if (unread) read = async () => away
        return answer
      },
      taken: () => {
        if (left === 0) return succeed({})
        left -= 1
        record = { ...record, revision: `moved-${left}` }
        return fail({ kind: 'changed' })
      },
      delaysMs: [60_000],
    })
    ok(await invoke(made.runtime))
    await turns(5)
    const entries = [{ kind: 'adopted', adoption: pinned }]
    const held = authorityOf(execution())
    const attached = {
      executionAttachment: held,
      lastAttachment: held,
      inputWatermark: held.source,
    }
    const state = { kind: 'advancing' }
    record = { revision: '2', entries, controls, effects: [], state, ...attached }
    read = async () => succeed(loose(record))
    return { ...made, asked }
  }
  const over = async (controls: readonly unknown[], meanwhile?: Meanwhile) => {
    const made = await parked(controls, meanwhile)
    return { ...made, quiesced: ok(await quiesce(made.runtime)) }
  }

  it('waits while a cancelled Run writes its end, and is then drained', async () => {
    const { runtime, appended, quiesced } = await over([cancel])
    expect(quiesced).toMatchObject({ kind: 'drained', remaining: [] })
    expect(JSON.stringify(appended)).toContain('"finished"')
    expect(runtime.state()).toEqual({ kind: 'idle', instance: instance() })
  })

  it('waits as well where the end is answered that the record has changed: it is written over the record as it now is', async () => {
    const { runtime, appended, quiesced } = await over([cancel], { moved: 2 })
    expect(quiesced).toMatchObject({ kind: 'drained', remaining: [] })
    expect(JSON.stringify(appended)).toContain('"finished"')
    expect(runtime.state()).toEqual({ kind: 'idle', instance: instance() })
  })

  it('waits as well where the cancel is written between what the drive read and what it hands over', async () => {
    const { runtime, appended, quiesced } = await over([], { written: [cancel] })
    expect(quiesced).toMatchObject({ kind: 'drained', remaining: [] })
    expect(JSON.stringify(appended)).toContain('"finished"')
    expect(runtime.state()).toEqual({ kind: 'idle', instance: instance() })
  })

  it('takes no other refusal for the end of a cancelled Run', async () => {
    const { appended, quiesced } = await over([cancel], { answer: DOWN })
    expect(quiesced).toMatchObject({ kind: 'unresolved', remaining: [execution()] })
    expect(appended).toEqual([])
  })

  it('names the execution, its authority and the operation it lets go with', async () => {
    const { asked } = await over([cancel])
    expect(asked[0]).toMatchObject({
      execution: execution(),
      operation: expect.any(String),
      authority: { instance: expect.anything() },
      reason: expect.anything(),
    })
  })

  it('is drained at once where the session ended the Run without a cancel: nothing is owed, the drive leaves and writes nothing', async () => {
    const { runtime, appended, quiesced } = await over([])
    expect(quiesced).toMatchObject({ kind: 'drained', remaining: [] })
    expect(appended).toEqual([])
    expect(runtime.state()).toEqual({ kind: 'idle', instance: instance() })
  })

  it('stays, and still drives, where the journal does not say whether it takes what the drive writes', async () => {
    const { runtime, quiesced } = await over([], { answer: DOWN })
    expect(quiesced).toMatchObject({ kind: 'unresolved', remaining: [execution()] })
    await turns(5)
    expect(runtime.state()).toMatchObject({ kind: 'occupied', execution: execution() })
  })

  it('stays where it was refused and cannot read why', async () => {
    const { runtime, quiesced } = await over([], { unread: true })
    expect(quiesced).toMatchObject({ kind: 'unresolved', remaining: [execution()] })
    await turns(5)
    expect(runtime.state()).toMatchObject({ kind: 'occupied', execution: execution() })
  })

  it('stays where a reload is refused so: only a quiesce lets go of it', async () => {
    const { runtime } = await parked([])
    const reload = { ...access, execution: execution(), operation: operation('reload-1') }
    const answered = await runtime.handOver({ ...reload, reason: evidence('reload') })
    expect(answered).toEqual({ failure: { kind: 'stale-advance' } })
    await turns(5)
    expect(runtime.state()).toMatchObject({ kind: 'occupied', execution: execution() })
  })
})

describe('closing an execution out without taking it up (Agent SPEC「终态之后的接手」)', () => {
  const pinned = {
    name: 'default',
    version: OFFICIAL_LOOP.version,
    attendance: 'attended',
  } as const
  const plain = (...entries: LoopRecordEntry[]) => ({
    revision: '2',
    entries: [{ kind: 'adopted', adoption: pinned }, ...entries],
    controls: [],
    effects: [],
    state: { kind: 'advancing' },
    lastAttachment: { ...authorityOf(execution()), instance: 'an-instance-that-is-gone' },
  })
  const recordOf = (...entries: LoopRecordEntry[]) => loose(plain(...entries))
  const finished: LoopRecordEntry = {
    kind: 'finished',
    standing: NO_STANDING,
    outcome: { kind: 'fail', failure: FAILURE },
  }
  const over = { kind: 'ended', conclusion: { kind: 'fail' } }
  const ended = loose({ ...plain(finished), state: over })
  const owed = loose({
    ...plain(
      { kind: 'agent-pass', call: 0, point: 'after_terminal', action: null, chain: [] },
      finished,
    ),
    state: over,
  })
  const cancelled = loose({
    ...plain(),
    controls: [{ operation: operation('cancel'), command: { kind: 'cancel' }, stages: {} }],
  })
  const close = (runtime: Runtime, id = 'exec-1', who: Who = access, stuck: string | null = null) =>
    runtime.close({ ...who, execution: execution(id), stuck })
  const STUCK = 'halted 3 times at call-7 on unavailable'

  it('answers settled for a record that is settled and starts no drive', async () => {
    const { runtime, runs } = runtimeOf()
    expect(await close(runtime)).toEqual({ ok: { kind: 'settled' } })
    expect(runtime.state()).toEqual({ kind: 'idle', instance: instance() })
    expect(runs).toEqual([])
  })

  it('abandons a record with neither a cancel nor an end, as the coordinator closed its Run: nothing is driven, a repeat names the same operation, and another tenant is refused before the record is read', async () => {
    let reads = 0
    const { runtime, runs, abandoned } = runtimeOf({
      loaded: async () => {
        reads += 1
        return succeed(recordOf())
      },
    })
    expect(await close(runtime)).toEqual({ ok: { kind: 'closing' } })
    expect(await close(runtime)).toEqual({ ok: { kind: 'closing' } })
    expect(abandoned).toMatchObject([
      { ...access, execution: execution(), cause: { owner: expect.any(String) } },
      { ...access, execution: execution() },
    ])
    const [first, second] = abandoned as Readonly<{ operation: string; cause: unknown }>[]
    expect(second).toEqual(first)
    expect(reads).toBe(2)
    expect(failure(await close(runtime, 'exec-1', otherTenant)).kind).toBe('denied')
    expect(reads).toBe(2)
    expect(runs).toEqual([])
  })

  it('abandons an open record without fetching its loop, and answers the refusal of the Journal when it refuses the abandonment', async () => {
    const other = loose({
      ...plain(),
      entries: [{ kind: 'adopted', adoption: { ...pinned, version: 'sha256:another' } }],
    })
    const fetched: unknown[] = []
    const refusal = { kind: 'invalid', field: 'execution', reason: 'the Run goes on' } as const
    const made = runtimeOf({
      loaded: async () => succeed(other),
      graphs: async input => {
        fetched.push(input)
        return fail({ kind: 'unsupported' })
      },
    })
    expect(await close(made.runtime)).toEqual({ ok: { kind: 'closing' } })
    expect(fetched).toEqual([])
    const refused = runtimeOf({
      loaded: async () => succeed(recordOf()),
      abandoned: async () => fail(refusal),
    })
    expect(await close(refused.runtime)).toEqual({ failure: refusal })
  })

  it('starts nothing for a record the Journal ended without an end of its loop: it was abandoned and waits for the coordinator', async () => {
    for (const record of [plain(), { ...plain(), controls: [{ command: { kind: 'cancel' } }] }]) {
      const made = runtimeOf({ loaded: async () => succeed(loose({ ...record, state: over })) })
      expect(await close(made.runtime, 'exec-1', access, STUCK)).toEqual({
        ok: { kind: 'closing' },
      })
      expect(made.abandoned).toEqual([])
      expect(made.runs).toEqual([])
    }
  })

  it('abandons a record that is closing once the host says its closing stopped at the limit: a cancel not closed out, and an end whose observation is open', async () => {
    const stuck = runtimeOf({ loaded: async () => succeed(cancelled) })
    expect(await close(stuck.runtime, 'exec-1', access, STUCK)).toEqual({ ok: { kind: 'closing' } })
    expect(stuck.abandoned).toHaveLength(1)
    expect(stuck.runs).toEqual([])

    const observing = runtimeOf({
      loaded: async () => succeed(owed),
      abandoned: async () => fail({ kind: 'terminal' }),
    })
    expect(await close(observing.runtime, 'exec-1', access, STUCK)).toEqual({
      ok: { kind: 'closing' },
    })
    expect(observing.abandoned).toHaveLength(1)
    expect(observing.runs).toEqual([])
  })

  it('drives an end whose observation is open with the last attachment, though another instance made it, and makes none of its own', async () => {
    const stopped: unknown[] = []
    const made = runtimeOf({
      loaded: async () => (made.appended.length === 0 ? succeed(owed) : fail({ kind: 'terminal' })),
      reports: { stopped: (at, failed) => stopped.push([at, failed]) },
    })
    const { runtime, runs, inputs, appended } = made
    expect(await close(runtime)).toEqual({ ok: { kind: 'closing' } })
    while (stopped.length === 0) await settle()
    expect(stopped).toEqual([[execution(), null]])
    expect(runs).toHaveLength(1)
    expect(made.abandoned).toEqual([])
    expect(appended).toMatchObject([
      { authority: { instance: 'an-instance-that-is-gone' }, append: [{ kind: 'agent-passed' }] },
    ])
    expect(inputs).toEqual([])
    expect(runtime.state()).toEqual({ kind: 'idle', instance: instance() })
  })

  it('starts no drive for an end with no observation open: its record only waits to be read to its end', async () => {
    const ends: unknown[] = []
    const { runtime, runs } = runtimeOf({
      loaded: async () => succeed(ended),
      reports: { endedFailed: (_, failed) => ends.push(failed) },
    })
    expect(await close(runtime)).toEqual({ ok: { kind: 'closing' } })
    await turns(5)
    expect(runs).toEqual([])
    expect(ends).toEqual([])
    expect(runtime.state()).toEqual({ kind: 'idle', instance: instance() })
  })

  it('answers what reading the record answers when the Journal is away or the loop version of an ended record is not held, and abandons a record it cannot fold', async () => {
    const down = {
      kind: 'unavailable',
      owner: 'journal',
      diagnostic: 'the journal is away',
    } as const
    expect(await close(runtimeOf({ loaded: async () => fail(down) }).runtime)).toEqual({
      failure: down,
    })
    const broken = loose({ revision: '2', entries: [finished], controls: [], effects: [] })
    const unreadable = runtimeOf({ loaded: async () => succeed(broken) })
    expect(await close(unreadable.runtime)).toEqual({ ok: { kind: 'closing' } })
    expect(unreadable.abandoned).toHaveLength(1)
    const other = loose({
      revision: '2',
      entries: [{ kind: 'adopted', adoption: { ...pinned, version: 'sha256:another' } }, finished],
      controls: [],
      effects: [],
      state: { kind: 'ended', conclusion: { kind: 'fail' } },
    })
    expect(await close(runtimeOf({ loaded: async () => succeed(other) }).runtime)).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: /version sha256:another cannot be fetched/ },
    })
  })

  it('takes up a graph handed in with the session by the digest it pinned, checked again, or answers why it cannot', async () => {
    const handed = { digest: 'sha256:handed', attendance: 'attended', closing: 'custody' } as const
    const byDigest = loose({
      revision: '2',
      entries: [{ kind: 'adopted', adoption: handed }, finished],
      controls: [],
      effects: [],
      state: { kind: 'ended', conclusion: { kind: 'fail' } },
      lastAttachment: { ...authorityOf(execution()), instance: 'an-instance-that-is-gone' },
    })
    const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], {
      finish: 'read',
    })
    const asked: unknown[] = []
    const loads: unknown[] = []
    const held = runtimeOf({
      loaded: async input => {
        loads.push(input)
        return succeed(byDigest)
      },
      graphs: async input => {
        asked.push(input)
        return succeed(reader)
      },
    })
    expect(await close(held.runtime)).toEqual({ ok: { kind: 'closing' } })
    expect(loads).toEqual([{ ...access, execution: execution() }])
    expect(asked).toEqual([{ ...access, digest: 'sha256:handed', execution: execution() }])
    const away = { kind: 'unavailable', owner: 'session', diagnostic: 'the store is away' } as const
    const unread = runtimeOf({
      loaded: async () => succeed(byDigest),
      graphs: async () => fail(away),
    })
    expect(await close(unread.runtime)).toEqual({ failure: away })
    const broken = { start: 'nowhere', vars: {}, nodes: {} }
    const unchecked = runtimeOf({
      loaded: async () => succeed(byDigest),
      graphs: async () => succeed(broken),
    })
    expect(await close(unchecked.runtime)).toMatchObject({
      failure: {
        kind: 'unavailable',
        owner: 'loop-graphs',
        diagnostic: /^the graph sha256:handed does not pass its check: /,
      },
    })
  })

  it('refuses while the runtime drains after a quiesce', async () => {
    const { runtime, runs } = runtimeOf({ loaded: async () => succeed(owed) })
    expect(ok(await quiesce(runtime))).toMatchObject({ kind: 'drained' })
    expect(await close(runtime)).toMatchObject({
      failure: { kind: 'unavailable', owner: 'loop-engine', diagnostic: /draining after quiesce/ },
    })
    expect(runs).toEqual([])
  })

  it('is busy while the slot drives another execution, and takes the drive already on the same one as the closer', async () => {
    const open = loose({
      revision: '1',
      entries: ENDED_FAILED.slice(0, 1),
      controls: [],
      effects: [],
      executionAttachment: authorityOf(execution()),
    })
    let reads = 0
    let closing = false
    const { runtime, runs } = runtimeOf({
      delaysMs: [60_000],
      loaded: async () => {
        reads += 1
        if (reads === 1) return fail({ kind: 'stale-advance' })
        return succeed(closing ? owed : open)
      },
    })
    ok(await invoke(runtime))
    await turns(5)
    closing = true
    expect(runtime.state()).toMatchObject({ kind: 'occupied' })
    expect(await close(runtime, 'exec-2')).toEqual({ failure: { kind: 'busy' } })
    expect(await close(runtime)).toEqual({ ok: { kind: 'closing' } })
    expect(runs).toHaveLength(1)
  })
})

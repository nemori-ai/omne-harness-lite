import { NO_STANDING } from '@omne-harness/agent-contract/testing'
import { describe, expect, it } from 'vitest'
import {
  decodeAgentExecutionId,
  decodeAgentOperationId,
  decodeInputId,
  type AgentOperationId,
  type Authority,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { deriveDriveOperation } from '@omne-harness/session-contract'
import { creation, guard, operationId } from '@omne-harness/session-contract/testing'
import {
  scene,
  ok,
  operation,
  evidence,
  instance,
  openInput,
  submitInput,
} from './fixtures/common-journal.ts'
import { accept, cancel, end, handed, start, take } from './fixtures/progression.ts'
import { append, askedOf, finishWrite, nextCall, read } from './fixtures/loop-writes.ts'

type Scene = Awaited<ReturnType<typeof scene>>

function sessionCancelControl(s: Scene, name = 'cancel') {
  return ok(
    decodeAgentOperationId(
      deriveDriveOperation({ kind: 'control', execution: s.execution, control: operationId(name) }),
    ),
  )
}

async function effective(s: Scene, control: AgentOperationId) {
  ok(
    await s.view.journal.control({
      ...s.access,
      execution: s.execution,
      operation: control,
      command: { kind: 'cancel', reason: evidence('cancel') },
    }),
  )
  ok(
    await s.view.journal.recordControl({
      ...s.access,
      execution: s.execution,
      operation: operation(`intent-${control}`),
      target: control,
      stage: 'intent-established',
      state: 'reached',
      source: evidence('intent'),
    }),
  )
}

/** The append that ends the record cancelled under `control`, once that control took effect. */
async function cancelledEnd(
  s: Scene,
  control: AgentOperationId,
  authority: Authority,
  name: string,
) {
  await effective(s, control)
  const ends: LoopRecordEntry[] = [
    { kind: 'cancelled', control },
    { kind: 'finished', standing: NO_STANDING, outcome: { kind: 'cancelled' } },
  ]
  return append(s, name, { append: ends, authority })
}

async function claim(s: Scene, label: string) {
  const before = ok(await s.backend.transactions.readWork(s.access))
  if (before.run.kind !== 'active') throw new Error('active Run expected')
  return ok(
    await s.backend.transactions.commit({
      access: s.access,
      command: {
        kind: 'claim',
        input: {
          tenant: s.access.tenant,
          session: s.access.session,
          operation: operationId(`claim-${label}`),
          run: before.run.run,
          instance: { owner: 'agent', id: label },
          continuity: evidence(`continuity-${label}`),
          expected: before.run.revision,
        },
      },
      guards: [],
    }),
  )
}

async function startWithoutOpen(s: Scene) {
  const command = {
    kind: 'startRun' as const,
    input: {
      tenant: s.access.tenant,
      session: s.access.session,
      operation: operationId('start-next'),
      entry: 'interactive' as const,
      candidate: creation().definition.candidate,
      instance: { owner: 'agent' as const, id: 'instance-next' },
    },
  }
  const started = ok(
    await s.backend.transactions.commit({
      access: s.access,
      command,
      guards: [
        guard('evidence-bridge', 'login-entry', {
          session: s.access.session,
          operation: command.input.operation,
        }),
      ],
    }),
  )
  const snapshot = ok(await s.backend.transactions.readWork(s.access))
  if (snapshot.run.kind !== 'active') throw new Error('active Run expected')
  const admitted = ok(
    await s.backend.transactions.readInput({ ...s.access, input: snapshot.run.initial[0] }),
  )
  return {
    access: s.access,
    execution: ok(decodeAgentExecutionId(snapshot.run.execution.execution)),
    instance: instance('instance-next'),
    grant: started.receipt.source,
    initial: {
      id: ok(decodeInputId(admitted.input)),
      content: admitted.message,
      source: admitted.origin,
      priority: 'ordinary' as const,
    },
  }
}

function attach(
  s: Scene,
  label: string,
  grant: Parameters<typeof s.view.journal.attach>[0]['grant'],
) {
  return s.view.journal.attach({
    ...s.access,
    execution: s.execution,
    operation: operation(`attach-${label}`),
    instance: instance(label),
    grant,
    recovery: evidence(`recovery-${label}`),
    takeover: evidence(`takeover-${label}`),
  })
}

describe('the binding declares coordinated and co-checks open and submit', () => {
  it('declares coordinated with the four participant kinds', async () => {
    const s = await scene('declaration')
    expect(s.view.journal.capabilities.coordination).toBe('coordinated')
    expect([...s.view.journal.capabilities.participants].sort()).toEqual([
      'context-transition',
      'custody',
      'message',
      'processed',
    ])
    expect(s.backend.sessionView(s.access.session).journal.capabilities.coordination).toBe(
      'coordinated',
    )
  })

  it('open without a grant or without the Session source is denied and writes nothing', async () => {
    const s = await scene('open-denied')
    ok(await handed(s))
    await take(s)
    ok(await end(s))
    expect((await read(s)).state.kind).toBe('ended')
    for (const sequence of ['1', '2']) {
      ok(
        await s.backend.controls.interpret({
          ...s.access,
          execution: s.execution,
          operation: operationId(`interpret-${sequence}`),
          sequence,
        }),
      )
    }
    await accept(s, 'input-next')
    const fresh = await startWithoutOpen(s)
    expect(
      await s.view.loopJournal.openLoop(
        openInput({ ...fresh, operation: operation('open-no-grant'), grant: null }),
      ),
    ).toMatchObject({ failure: { kind: 'denied', action: 'openLoop' } })
    expect(
      await s.view.loopJournal.openLoop(
        openInput({
          ...fresh,
          operation: operation('open-no-source'),
          initial: { ...fresh.initial, source: null },
        }),
      ),
    ).toMatchObject({ failure: { kind: 'denied', action: 'openLoop' } })
    expect(
      await s.view.journal.query({
        ...s.access,
        execution: fresh.execution,
        operation: operation('open-no-grant'),
      }),
    ).toMatchObject({ failure: { kind: 'denied' } })
    expect(
      ok(
        await s.view.loopJournal.openLoop(
          openInput({ ...fresh, operation: operation('open-fresh') }),
        ),
      ).receipt.state,
    ).toBe('applied')
  })

  it('openLoop without the Agent authorization is denied and writes nothing; authorized, it opens', async () => {
    let authorized = true
    const agent = (action: string) => action !== 'openLoop' || authorized
    const s = await scene('open-unauthorized', undefined, { agent, session: true })
    ok(await handed(s))
    await take(s)
    ok(await end(s))
    for (const sequence of ['1', '2'])
      ok(
        await s.backend.controls.interpret({
          ...s.access,
          execution: s.execution,
          operation: operationId(`interpret-${sequence}`),
          sequence,
        }),
      )
    await accept(s, 'input-next')
    const fresh = await startWithoutOpen(s)
    authorized = false
    const root = s.view.controls.root()
    const input = openInput({ ...fresh, operation: operation('open-unauthorized') })
    expect(await s.view.loopJournal.openLoop(input)).toMatchObject({
      failure: { kind: 'denied', action: 'openLoop' },
    })
    expect(s.view.controls.root()).toBe(root)
    authorized = true
    expect(ok(await s.view.loopJournal.openLoop(input)).receipt.state).toBe('applied')
  })

  it('submit without the intake.routed source is denied; with it the input is accepted', async () => {
    const s = await scene('submit-denied')
    const value = await accept(s, 'input-2')
    expect(
      await s.view.journal.submit(
        submitInput(s.access, s.execution, operation('submit-no-source'), {
          ...value,
          source: null,
        }),
      ),
    ).toMatchObject({ failure: { kind: 'denied', action: 'submit' } })
    expect(
      ok(
        await s.view.journal.submit(
          submitInput(s.access, s.execution, operation('submit-sourced'), value),
        ),
      ).state,
    ).toBe('accepted')
  })
})

describe('attach follows the source check of the attempt grant', () => {
  it('ordinary advance: the grant of the current attempt attaches; a superseded attempt is denied, not changed or stale-advance', async () => {
    const s = await scene('attach-advance')
    const first = await claim(s, 'first')
    const second = await claim(s, 'second')
    const root = s.view.controls.root()
    expect(await attach(s, 'stale', first.receipt.source)).toMatchObject({
      failure: { kind: 'denied', action: 'attach' },
    })
    expect(s.view.controls.root()).toBe(root)
    const attached = ok(await attach(s, 'current', second.receipt.source))
    expect(attached.authority.instance).toBe(instance('current'))
  })

  it('cancel wind-down: after the Run is cancelled the last attempt granted before the cancel attaches with cancel authority only, and ends cancelled under the control the run.terminal entry names', async () => {
    const s = await scene('attach-cancel')
    ok(await handed(s))
    await take(s)
    ok(await cancel(s))
    const work = ok(await s.backend.transactions.readWork(s.access))
    expect(work.run).toMatchObject({ kind: 'terminal', terminal: { outcome: 'cancelled' } })
    const attached = ok(await attach(s, 'wind-down', s.input.runtime.grant))
    const advance = askedOf(nextCall(await read(s)), 'advance-after-cancel')
    expect(
      await append(s, 'advance-after-cancel', { append: [advance], authority: attached.authority }),
    ).toMatchObject({ failure: { kind: 'stale-advance' } })
    const ended = ok(
      await cancelledEnd(s, sessionCancelControl(s), attached.authority, 'cancelled-end'),
    )
    expect(ended.state).toBe('applied')
    expect((await read(s)).state).toMatchObject({
      kind: 'ended',
      conclusion: { kind: 'cancelled' },
    })
  })

  it('cancel wind-down: an attempt granted before the last one is denied, the last one attaches', async () => {
    const s = await scene('attach-cancel-earlier')
    ok(await handed(s))
    await take(s)
    const last = await claim(s, 'last')
    ok(await cancel(s))
    const root = s.view.controls.root()
    expect(await attach(s, 'earlier', s.input.runtime.grant)).toMatchObject({
      failure: { kind: 'denied', action: 'attach' },
    })
    expect(s.view.controls.root()).toBe(root)
    expect(ok(await attach(s, 'last', last.receipt.source)).authority.instance).toBe(
      instance('last'),
    )
  })
  it('cancel wind-down reads the Run of this execution: after the next Run started, the last grant of the cancelled execution still attaches', async () => {
    const s = await scene('attach-cancel-next-run')
    ok(await handed(s))
    await take(s)
    ok(await cancel(s))
    await accept(s, 'input-2')
    const next = await start(s)
    if ('failure' in next) throw new Error(JSON.stringify(next.failure))
    expect(next.ok.execution).not.toBe(s.execution)
    expect(ok(await attach(s, 'wind-down', s.input.runtime.grant)).authority.instance).toBe(
      instance('wind-down'),
    )
  })
  it('an ended execution answers terminal before the Session check', async () => {
    const s = await scene('attach-ended')
    ok(await handed(s))
    await take(s)
    ok(await end(s))
    expect((await read(s)).state.kind).toBe('ended')
    const root = s.view.controls.root()
    expect(await attach(s, 'late', null)).toMatchObject({ failure: { kind: 'terminal' } })
    expect(await attach(s, 'late-granted', s.input.runtime.grant)).toMatchObject({
      failure: { kind: 'terminal' },
    })
    expect(s.view.controls.root()).toBe(root)
  })
})

describe('the end of a loop record takes the Session participant into the same conditional commit', () => {
  it('a complete end while Session holds an input it did not hand over answers changed and writes nothing', async () => {
    const s = await scene('finish-pending-input')
    ok(await handed(s))
    await take(s)
    await accept(s, 'input-2')
    const root = s.view.controls.root()
    expect(await end(s, 'end')).toEqual({ failure: { kind: 'changed' } })
    expect(s.view.controls.root()).toBe(root)
    expect((await read(s)).state.kind).not.toBe('ended')
  })

  it('on the cancelled Run a cancelled end under a control the run.terminal entry does not name answers changed and does not end', async () => {
    const s = await scene('finish-cancel-other-control')
    ok(await handed(s))
    await take(s)
    ok(await cancel(s))
    const attached = ok(await attach(s, 'wind-down', s.input.runtime.grant))
    await effective(s, operation('agent-only-cancel'))
    const root = s.view.controls.root()
    expect(
      await append(s, 'other-end', {
        append: [
          { kind: 'cancelled', control: operation('agent-only-cancel') },
          { kind: 'finished', standing: NO_STANDING, outcome: { kind: 'cancelled' } },
        ],
        authority: attached.authority,
      }),
    ).toEqual({ failure: { kind: 'changed' } })
    expect(s.view.controls.root()).toBe(root)
    expect((await read(s)).state.kind).not.toBe('ended')
  })

  it('while the Run is active a cancelled end under an Agent-only control answers changed', async () => {
    const s = await scene('judge-pending-input')
    ok(await handed(s))
    await take(s)
    await accept(s, 'input-2')
    const root = s.view.controls.root()
    const authority = (await read(s)).executionAttachment ?? (null as never)
    expect(
      await cancelledEnd(s, operation('agent-only-cancel'), authority, 'agent-only-end'),
    ).toEqual({ failure: { kind: 'changed' } })
    expect((await read(s)).state.kind).not.toBe('ended')
    expect(root).toBeDefined()
  })

  it('a cancelled end under the control the run.terminal entry names ends the record cancelled', async () => {
    const s = await scene('judge-session-cancel')
    ok(await handed(s))
    await take(s)
    ok(await cancel(s))
    const attached = ok(await attach(s, 'wind-down', s.input.runtime.grant))
    ok(await cancelledEnd(s, sessionCancelControl(s), attached.authority, 'session-end'))
    expect((await read(s)).state).toMatchObject({
      kind: 'ended',
      conclusion: { kind: 'cancelled' },
    })
  })

  it('on the cancelled Run a complete end with the finish call asked before the cancel is refused under the cancel authority and writes nothing', async () => {
    const s = await scene('finish-cancel-complete')
    ok(await handed(s))
    await take(s)
    const finishing = await finishWrite(s, 'complete-end')
    const [asked] = finishing.append
    ok(await append(s, 'finish-asked', { append: [asked!] }))
    ok(await cancel(s))
    const attached = ok(await attach(s, 'wind-down', s.input.runtime.grant))
    const control = sessionCancelControl(s)
    await effective(s, control)
    ok(
      await append(s, 'settle-cancelled', {
        append: [{ kind: 'cancelled', control }],
        authority: attached.authority,
      }),
    )
    const root = s.view.controls.root()
    const answered = await append(s, 'complete-end', {
      append: [{ kind: 'finished', standing: NO_STANDING, outcome: { kind: 'complete' } }],
      authority: attached.authority,
    })
    // The wind-down attachment may only end the record cancelled: a complete end is an advance.
    expect(answered).toEqual({ failure: { kind: 'stale-advance' } })
    expect(s.view.controls.root()).toBe(root)
    expect((await read(s)).state.kind).not.toBe('ended')
  })

  it('after the run.terminal entry cancelled, the advancement end is stale-advance, the cancel route ends the execution, and the read end event is recognized; one run.terminal entry throughout', async () => {
    const s = await scene('pa08-cancel-first')
    ok(await handed(s))
    await take(s)
    const terminals = () =>
      s.backend.controls
        .entriesOf(s.access.tenant, s.access.session)
        .filter(row => row.kind === 'run.terminal')
    const complete = await finishWrite(s, 'advance-end')
    ok(await cancel(s))
    expect(terminals()).toHaveLength(1)
    const cancelledRun = ok(await s.backend.transactions.readWork(s.access)).run
    expect(cancelledRun).toMatchObject({ kind: 'terminal', terminal: { outcome: 'cancelled' } })
    const root = s.view.controls.root()
    expect(await s.view.loopJournal.appendLoop(complete)).toEqual({
      failure: { kind: 'stale-advance' },
    })
    expect(s.view.controls.root()).toBe(root)
    expect(terminals()).toHaveLength(1)
    const attached = ok(await attach(s, 'wind-down', s.input.runtime.grant))
    ok(await cancelledEnd(s, sessionCancelControl(s), attached.authority, 'cancel-end'))
    expect((await read(s)).state).toMatchObject({
      kind: 'ended',
      conclusion: { kind: 'cancelled' },
    })
    expect(terminals()).toHaveLength(1)
    const page = ok(
      await s.view.journal.output.read({
        ...s.access,
        execution: s.execution,
        after: null,
        limit: 50,
      }),
    )
    if (page.kind !== 'page') throw new Error('retention gap')
    const ended = page.events.find(event => event.body.kind === 'ended')
    if (ended === undefined) throw new Error('the end event should be emitted')
    const interpreted = new Map<string, unknown>()
    for (const event of page.events)
      interpreted.set(
        event.sequence,
        ok(
          await s.backend.controls.interpret({
            ...s.access,
            execution: s.execution,
            operation: operationId(`interpret-${event.sequence}`),
            sequence: event.sequence,
          }),
        ),
      )
    expect(interpreted.get(ended.sequence)).not.toBeNull()
    expect(terminals()).toHaveLength(1)
    expect(ok(await s.backend.transactions.readWork(s.access)).run).toEqual(cancelledRun)
  })
})

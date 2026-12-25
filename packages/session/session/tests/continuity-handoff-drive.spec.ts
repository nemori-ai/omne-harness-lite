import { describe, expect, it } from 'vitest'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  deriveSessionOperation,
  type HandoffBaton,
  type InputId,
  type RecoveryTask,
  type RoutedInput,
  type RunId,
  type SessionAccess,
  type SessionFaces,
  type SessionFailure,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  evidence,
  inputId,
  memoryAccess,
  operationId,
  ordinaryInput,
  sessionId,
} from '@omne-harness/session-contract/testing'
import {
  createContinuityHandoffDrive,
  type ContinuityHandoffPort,
  type HandoffAnswer,
} from '../src/continuity-handoff.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { defaultSchedulingPolicy } from '../src/policy.ts'
import type { Scheduling, SessionRef, WaitResult } from '../src/scheduling.ts'

type Task = Extract<RecoveryTask, { kind: 'continuity-handoff' }>
type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

const TENANT = memoryAccess('system:maintainer').tenant
const origin: SessionRef = { tenant: TENANT, session: sessionId('session-1') }
const BATON: HandoffBaton = {
  text: '[OMNE_CONTINUITY_BATON_V1]\n[OMNE_WZ_SPINE_V3]\nledger',
  archive: 'session-0',
  originChain: ['session-0'],
  diagnostic: 'hot-state-saturation(D=0.244,k=14)',
}

function taskOf(successor: string, name: string): Task {
  return {
    kind: 'continuity-handoff',
    successor: sessionId(successor),
    createOperation: operationId(`create-${name}`),
    baton: BATON,
    carried: { title: name, pinned: true },
    forwarded: [inputId(`in-${name}`)],
    held: [],
    basis: evidence(`basis-${name}`),
    state: 'pending',
  }
}

function snapshot(tasks: readonly unknown[], relation?: unknown): WorkSnapshot {
  return {
    session: origin.session,
    tenant: TENANT,
    revision: '1',
    source: evidence('source'),
    tasks,
    ...(relation === undefined ? {} : { relation, line: 'session-0' }),
  } as unknown as WorkSnapshot
}

function handoffRelation(originSession: SessionId = origin.session): unknown {
  return { kind: 'handoff', origin: originSession, basis: evidence('relation') }
}

type Options = Readonly<{
  tasks?: readonly unknown[]
  maxDrives?: number
  waits?: readonly (WaitResult | 'until-stopped')[]
  noPort?: boolean
  principal?: (
    call: number,
    actor: string,
    ref: SessionRef,
  ) => Outcome<string, SessionFailure> | undefined
  readWork?: (
    access: SessionAccess<string>,
    call: number,
  ) => Outcome<WorkSnapshot, SessionFailure> | undefined
  readInput?: (id: InputId) => Outcome<Ordinary, SessionFailure> | undefined
  create?: (input: Parameters<ContinuityHandoffPort['create']>[0]) => HandoffAnswer
  forward?: (input: Parameters<ContinuityHandoffPort['forward']>[0]) => HandoffAnswer
  receive?: (input: unknown) => Outcome<unknown, SessionFailure>
}>

function fixture(options: Options = {}) {
  const lifecycle = new Lifecycle()
  const calls = {
    principals: [] as { actor: string; session: SessionId }[],
    readWork: [] as SessionId[],
    readInput: [] as InputId[],
    create: [] as unknown[],
    forward: [] as unknown[],
    receive: [] as unknown[],
    waits: [] as number[],
  }
  const made = new Set<SessionId>()
  let steps = 0
  const bump = (): void => {
    steps += 1
    if (steps > 80) void lifecycle.close()
  }
  const waits = [...(options.waits ?? [])]
  let principals = 0
  const scheduling: Scheduling<string> = {
    async principal(actor, ref) {
      bump()
      principals += 1
      calls.principals.push({ actor, session: ref.session })
      return options.principal?.(principals, actor, ref) ?? succeed(`system:${actor}`)
    },
    async wait(milliseconds, stop) {
      bump()
      calls.waits.push(milliseconds)
      const answer = waits.shift() ?? 'cancelled'
      if (answer !== 'until-stopped') return answer
      const signal = AbortSignal.any([lifecycle.signal, ...(stop === undefined ? [] : [stop])])
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
      return 'cancelled'
    },
    async serial(_key, work) {
      await work()
    },
    pausing: (_ref, work) => work(),
    paused: () => false,
  }
  const work = {
    async readWork(access: SessionAccess<string>) {
      bump()
      calls.readWork.push(access.session)
      const given = options.readWork?.(access, calls.readWork.length)
      if (given !== undefined) return given
      if (access.session === origin.session)
        return succeed(snapshot(options.tasks ?? [], handoffRelation()))
      return made.has(access.session)
        ? succeed(snapshot([], handoffRelation()))
        : fail<SessionFailure>({ kind: 'denied', action: 'readWork' })
    },
    async readInput({ input }: Readonly<{ input: InputId }>) {
      bump()
      calls.readInput.push(input)
      return options.readInput?.(input) ?? succeed(ordinaryInput(String(input)))
    },
  }
  const receive = async (input: unknown) => {
    bump()
    calls.receive.push(input)
    return options.receive?.(input) ?? succeed({} as never)
  }
  const maintainer = { work, reconciliation: { receive } } as unknown as SessionFaces<string>
  const port: ContinuityHandoffPort = {
    async create(input) {
      bump()
      calls.create.push(input)
      const answer = await (options.create?.(input) ?? 'done')
      if (answer === 'done') made.add(input.successor)
      return answer
    },
    async forward(input) {
      bump()
      calls.forward.push(input)
      return options.forward?.(input) ?? 'done'
    },
  }
  const drive = createContinuityHandoffDrive({
    lifecycle,
    policy: {
      ...defaultSchedulingPolicy,
      continuityHandoff: { intervalMs: 10, maxDrives: options.maxDrives ?? 30 },
    },
    scheduling,
    maintainer,
    ...(options.noPort === true ? {} : { port }),
  })
  return { drive, lifecycle, calls, origin }
}

async function drain(): Promise<void> {
  for (let step = 0; step < 400; step += 1) await Promise.resolve()
}

describe('the continuity handoff drive', () => {
  it('creates the successor under its task, forwards each captured input and settles by the read-back fact', async () => {
    const task = taskOf('session-next', 'one')
    const f = fixture({ tasks: [task] })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.principals).toEqual([
      { actor: 'maintainer', session: origin.session },
      { actor: 'maintainer', session: origin.session },
      { actor: 'maintainer', session: task.successor },
      { actor: 'maintainer', session: origin.session },
    ])
    expect(f.calls.readWork).toEqual([origin.session, task.successor])
    expect(f.calls.create).toEqual([
      {
        tenant: TENANT,
        origin: expect.objectContaining({ session: origin.session }),
        successor: task.successor,
        operation: task.createOperation,
        baton: task.baton,
        carried: { title: 'one', pinned: true },
        basis: task.basis,
      },
    ])
    expect(f.calls.readInput).toEqual([inputId('in-one')])
    expect(f.calls.forward).toEqual([
      {
        tenant: TENANT,
        successor: task.successor,
        value: ordinaryInput('in-one'),
      },
    ])
    const fact = {
      kind: 'continuity-handoff',
      successor: task.successor,
      createOperation: task.createOperation,
      source: evidence('source'),
    } as const
    expect(f.calls.receive).toEqual([
      {
        principal: 'system:maintainer',
        tenant: TENANT,
        session: origin.session,
        operation: deriveSessionOperation({ kind: 'fact', fact }),
        fact,
      },
    ])
    expect(f.calls.waits).toEqual([])
  })

  it('drives nothing when the maintainer is refused the origin', async () => {
    const f = fixture({
      tasks: [taskOf('session-next', 'one')],
      principal: () => fail({ kind: 'denied', action: 'read' } as never),
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.principals).toHaveLength(1)
    expect(f.calls.readWork).toEqual([])
    expect(f.calls.create).toEqual([])
    expect(f.calls.receive).toEqual([])
    expect(f.calls.waits).toEqual([])
  })

  it('drives nothing once its lifecycle is closed', async () => {
    const f = fixture({ tasks: [taskOf('session-next', 'one')] })
    await f.lifecycle.close()
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.principals).toHaveLength(1)
    expect(f.calls.readWork).toEqual([])
    expect(f.calls.create).toEqual([])
    expect(f.calls.waits).toEqual([])
  })

  it('drives nothing when the origin work cannot be read', async () => {
    const f = fixture({
      tasks: [taskOf('session-next', 'one')],
      readWork: () => fail({ kind: 'invalid', field: 'work', reason: 'gone' } as never),
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.readWork).toEqual([origin.session])
    expect(f.calls.create).toEqual([])
    expect(f.calls.waits).toEqual([])
  })

  it('ignores other tasks in the same snapshot', async () => {
    const task = taskOf('session-next', 'one')
    const cascade = {
      kind: 'cascade',
      child: sessionId('session-child'),
      parentControl: operationId('archive'),
      childOperation: operationId('archive-child'),
      intent: { kind: 'archive' },
      basis: evidence('cascade'),
      state: 'pending',
    }
    const f = fixture({ tasks: [task, cascade] })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.create).toHaveLength(1)
    expect(f.calls.create[0]).toMatchObject({ successor: task.successor })
    expect(f.calls.receive).toHaveLength(1)
  })

  it('leaves the task pending without port or a created successor and does not wait for it', async () => {
    const noPort = fixture({ tasks: [taskOf('session-next', 'one')], noPort: true })
    noPort.drive.trigger(origin)
    await drain()
    expect(noPort.calls.readWork).toEqual([origin.session])
    expect(noPort.calls.create).toEqual([])
    expect(noPort.calls.waits).toEqual([])

    const later = fixture({
      tasks: [taskOf('session-next', 'one')],
      create: () => 'later',
      waits: ['cancelled'],
    })
    later.drive.trigger(origin)
    await drain()
    expect(later.calls.create).toHaveLength(1)
    expect(later.calls.readInput).toEqual([])
    expect(later.calls.forward).toEqual([])
    expect(later.calls.receive).toEqual([])
    expect(later.calls.waits).toEqual([10])
  })

  it('leaves the task pending when a captured input cannot be read', async () => {
    const f = fixture({
      tasks: [taskOf('session-next', 'one')],
      readInput: () => fail({ kind: 'invalid', field: 'input', reason: 'gone' } as never),
      waits: ['cancelled'],
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.forward).toEqual([])
    expect(f.calls.receive).toEqual([])
    expect(f.calls.waits).toEqual([10])
  })

  it('leaves the task pending when an input is not taken in yet', async () => {
    const f = fixture({
      tasks: [taskOf('session-next', 'one')],
      forward: () => 'later',
      waits: ['cancelled'],
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.forward).toHaveLength(1)
    expect(f.calls.receive).toEqual([])
    expect(f.calls.waits).toEqual([10])
  })

  it('leaves the task pending when the origin cannot be accessed again to forward', async () => {
    const f = fixture({
      tasks: [taskOf('session-next', 'one')],
      principal: call =>
        call === 2 ? fail({ kind: 'denied', action: 'read' } as never) : undefined,
      waits: ['cancelled'],
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.readInput).toEqual([])
    expect(f.calls.forward).toEqual([])
    expect(f.calls.receive).toEqual([])
    expect(f.calls.waits).toEqual([10])
  })

  it('retries a task that stayed later only up to maxDrives, waiting between attempts', async () => {
    const task = taskOf('session-next', 'one')
    const f = fixture({
      tasks: [task],
      maxDrives: 1,
      create: () => 'later',
      waits: ['elapsed', 'cancelled'],
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.create).toHaveLength(1)
    expect(f.calls.readWork).toEqual([origin.session, task.successor, origin.session])
    expect(f.calls.waits).toEqual([10])
  })

  describe('while the Run that handed off is going', () => {
    const task = taskOf('session-next', 'one')
    function going() {
      let ended = false
      const f = fixture({
        maxDrives: 1,
        readWork: access =>
          access.session === origin.session
            ? succeed({
                ...snapshot([task], handoffRelation()),
                ...(ended ? {} : { handedOffRun: 'run-1' as RunId }),
              })
            : undefined,
        waits: ['elapsed', 'until-stopped'],
      })
      return {
        f,
        end: () => {
          ended = true
        },
      }
    }

    it('creates the successor and waits, and no wait counts as an attempt', async () => {
      const { f } = going()
      f.drive.trigger(origin)
      await drain()
      expect(f.calls.create).toHaveLength(2)
      expect(f.calls.forward).toEqual([])
      expect(f.calls.receive).toEqual([])
      expect(f.calls.waits).toEqual([10, 10])
      await f.lifecycle.close()
      await drain()
    })

    it('forwards and settles as soon as it is told that the Run ended', async () => {
      const { f, end } = going()
      f.drive.trigger(origin)
      await drain()
      end()
      f.drive.runEnded(origin)
      await drain()
      expect(f.calls.forward).toHaveLength(1)
      expect(f.calls.receive).toHaveLength(1)
      expect(f.calls.waits).toEqual([10, 10])
    })

    it('starts nothing for a Run that ended in a session with no handoff under way', async () => {
      const { f, end } = going()
      end()
      f.drive.runEnded(origin)
      await drain()
      expect(f.calls.principals).toEqual([])
    })
  })

  describe('when the creation is not answered as done', () => {
    it('goes on with the successor that is there: what was read of the origin may have changed since', async () => {
      const f = fixture({
        tasks: [taskOf('session-next', 'one')],
        create: () => 'later',
        readWork: access =>
          access.session === origin.session ? undefined : succeed(snapshot([], handoffRelation())),
      })
      f.drive.trigger(origin)
      await drain()
      expect(f.calls.forward).toHaveLength(1)
      expect(f.calls.receive).toHaveLength(1)
    })

    it.each([
      ['of another origin', handoffRelation(sessionId('session-other')), 'session-0'],
      ['of another line', handoffRelation(), 'session-1'],
      ['with no line', handoffRelation(), undefined],
    ])('goes on with nothing when the session there is %s', async (_name, relation, line) => {
      const f = fixture({
        tasks: [taskOf('session-next', 'one')],
        create: () => 'later',
        readWork: access =>
          access.session === origin.session
            ? undefined
            : succeed({ ...snapshot([], relation), line } as WorkSnapshot),
        waits: ['cancelled'],
      })
      f.drive.trigger(origin)
      await drain()
      expect(f.calls.forward).toEqual([])
      expect(f.calls.receive).toEqual([])
    })
  })

  it('keeps a separate attempt budget for each handoff in one snapshot', async () => {
    const first = taskOf('session-first', 'first')
    const second = taskOf('session-second', 'second')
    const f = fixture({
      tasks: [first, second],
      maxDrives: 1,
      create: () => 'later',
      waits: ['cancelled'],
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.create.map(call => (call as { successor: SessionId }).successor)).toEqual([
      first.successor,
      second.successor,
    ])
    expect(f.calls.waits).toEqual([10])
  })

  it('stops when the wait does not elapse instead of driving again', async () => {
    const task = taskOf('session-next', 'one')
    let calls = 0
    const f = fixture({
      tasks: [task],
      create: () => {
        calls += 1
        return calls === 1 ? 'later' : 'done'
      },
      waits: ['cancelled'],
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.create).toHaveLength(1)
    expect(f.calls.receive).toEqual([])
    expect(f.calls.waits).toEqual([10])
  })

  it('waits after a round that stayed later, and goes on once it settles', async () => {
    const task = taskOf('session-next', 'one')
    let creates = 0
    const f = fixture({
      tasks: [task],
      create: () => {
        creates += 1
        return creates === 1 ? 'later' : 'done'
      },
      waits: ['elapsed'],
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.create).toHaveLength(2)
    expect(f.calls.receive).toHaveLength(1)
    expect(f.calls.waits).toEqual([10])
  })

  it('keeps one loop when asked again while it is running, and skips the wait it was asked for', async () => {
    const task = taskOf('session-next', 'one')
    let settled = false
    const resolvers: ((answer: HandoffAnswer) => void)[] = []
    const f = fixture({
      tasks: [task],
      create: () => {
        const answer = new Promise<HandoffAnswer>(resolve => resolvers.push(resolve))
        return answer as unknown as HandoffAnswer
      },
      receive: () => {
        settled = true
        return succeed({} as never)
      },
      readWork: access => {
        if (access.session === origin.session)
          return succeed(snapshot(settled ? [] : [task], handoffRelation()))
        return undefined
      },
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.create).toHaveLength(1)
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.create).toHaveLength(1)
    resolvers[0]?.('done')
    await drain()
    expect(f.calls.receive).toHaveLength(1)
    expect(f.calls.readWork).toEqual([origin.session, task.successor, origin.session])
    expect(f.calls.waits).toEqual([])
    for (const resolve of resolvers.slice(1)) resolve('later')
    await f.lifecycle.close()
    await drain()
  })

  it('resets a settled task budget on the next ask', async () => {
    const task = taskOf('session-next', 'one')
    const f = fixture({ tasks: [task], maxDrives: 1 })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.create).toHaveLength(1)
    expect(f.calls.receive).toHaveLength(1)
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.create).toHaveLength(2)
    expect(f.calls.receive).toHaveLength(2)
  })

  it('starts a new loop after the last one finished', async () => {
    const task = taskOf('session-next', 'one')
    let tasks: readonly unknown[] = []
    const f = fixture({
      readWork: access => {
        if (access.session === origin.session) return succeed(snapshot(tasks, handoffRelation()))
        return undefined
      },
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.create).toEqual([])
    tasks = [task]
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.create).toHaveLength(1)
  })

  it('retries when a round throws', async () => {
    const f = fixture({
      tasks: [taskOf('session-next', 'one')],
      principal: () => {
        throw new Error('boom')
      },
      waits: ['cancelled'],
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.principals).toHaveLength(1)
    expect(f.calls.create).toEqual([])
    expect(f.calls.waits).toEqual([10])
  })

  it('skips the rest of a round once the lifecycle closes within it', async () => {
    const first = taskOf('session-first', 'first')
    const second = taskOf('session-second', 'second')
    const f = fixture({
      tasks: [first, second],
      create: () => {
        void f.lifecycle.close()
        return 'later'
      },
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.create).toHaveLength(1)
    expect(f.calls.create[0]).toMatchObject({ successor: first.successor })
    expect(f.calls.waits).toEqual([])
  })

  it('leaves the task pending when the successor is refused at settle', async () => {
    const first = taskOf('session-first', 'first')
    const second = taskOf('session-second', 'second')
    const f = fixture({
      tasks: [first, second],
      principal: call =>
        call === 3 ? fail({ kind: 'denied', action: 'settle' } as never) : undefined,
      waits: ['cancelled'],
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.receive).toHaveLength(1)
    expect(f.calls.receive[0]).toMatchObject({ fact: { successor: second.successor } })
    expect(f.calls.waits).toEqual([10])
  })

  it('leaves the task pending when the origin cannot be accessed at settle', async () => {
    const f = fixture({
      tasks: [taskOf('session-next', 'one')],
      principal: call =>
        call === 4 ? fail({ kind: 'denied', action: 'settle' } as never) : undefined,
      waits: ['cancelled'],
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.readWork).toHaveLength(2)
    expect(f.calls.receive).toEqual([])
    expect(f.calls.waits).toEqual([10])
  })

  it('leaves the task pending when the successor work cannot be read', async () => {
    const first = taskOf('session-first', 'first')
    const second = taskOf('session-second', 'second')
    const f = fixture({
      tasks: [first, second],
      readWork: access =>
        access.session === first.successor
          ? fail({ kind: 'invalid', field: 'work', reason: 'gone' } as never)
          : undefined,
      waits: ['cancelled'],
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.receive).toHaveLength(1)
    expect(f.calls.receive[0]).toMatchObject({ fact: { successor: second.successor } })
    expect(f.calls.waits).toEqual([10])
  })

  it('does not settle a successor that is not read as this origin handoff', async () => {
    const child = fixture({
      tasks: [taskOf('session-next', 'one')],
      readWork: access =>
        access.session === origin.session
          ? undefined
          : succeed(
              snapshot([], {
                kind: 'child',
                parent: sessionId('session-parent'),
                basis: evidence('child'),
                origin: origin.session,
              }),
            ),
      waits: ['cancelled'],
    })
    child.drive.trigger(origin)
    await drain()
    expect(child.calls.receive).toEqual([])
    expect(child.calls.waits).toEqual([10])

    const other = fixture({
      tasks: [taskOf('session-next', 'one')],
      readWork: access =>
        access.session === origin.session
          ? undefined
          : succeed(snapshot([], handoffRelation(sessionId('session-other')))),
      waits: ['cancelled'],
    })
    other.drive.trigger(origin)
    await drain()
    expect(other.calls.receive).toEqual([])
    expect(other.calls.waits).toEqual([10])
  })

  it('does not settle a successor whose relation is not read at all', async () => {
    const first = taskOf('session-first', 'first')
    const second = taskOf('session-second', 'second')
    const f = fixture({
      tasks: [first, second],
      readWork: access => (access.session === first.successor ? succeed(snapshot([])) : undefined),
      waits: ['cancelled'],
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.receive).toHaveLength(1)
    expect(f.calls.receive[0]).toMatchObject({ fact: { successor: second.successor } })
    expect(f.calls.waits).toEqual([10])
  })

  it('keeps the task pending when reconciliation refuses the fact', async () => {
    const f = fixture({
      tasks: [taskOf('session-next', 'one')],
      receive: () => fail({ kind: 'denied', action: 'receive' } as never),
      waits: ['cancelled'],
    })
    f.drive.trigger(origin)
    await drain()
    expect(f.calls.receive).toHaveLength(1)
    expect(f.calls.waits).toEqual([10])
  })
})

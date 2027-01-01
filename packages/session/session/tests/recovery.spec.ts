import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  deriveDriveOperation,
  deriveSessionOperation,
  expectedRevision,
  type AgentDrivePort,
  type ExecutionStatus,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { evidence, succeeded } from '@omne-harness/session-contract/testing'
import { handedRun } from '../src/known-handovers.ts'
import { defaultSchedulingPolicy, type SchedulingPolicy } from '../src/policy.ts'
import { handsBack } from '../src/recover.ts'
import { sessionSlotReference } from '../src/slot-reference.ts'
import { memoryBackend } from './fixtures/backends.ts'
import { harness, TENANT_A, type Harness } from './fixtures/harness.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

type ActiveRun = Extract<WorkSnapshot['run'], { kind: 'active' }>

const read = async (h: Harness): Promise<WorkSnapshot> =>
  succeeded(await h.backend.transactions.readWork(h.access()), 'read')

async function activeRun(h: Harness): Promise<ActiveRun> {
  const { run } = await read(h)
  if (run.kind !== 'active') throw new Error('no active Run')
  return run
}

const ordinalOf = (run: ActiveRun): number => Number(run.ordinal)

async function acceptedRun(
  policy?: Partial<SchedulingPolicy>,
): Promise<Readonly<{ h: Harness; run: ActiveRun }>> {
  const h = await harness({
    backend: memoryBackend,
    advance: true,
    ...(policy === undefined ? {} : { policy }),
  })
  open.push(h)
  await h.create()
  await h.accept('input-1')
  await vi.waitFor(async () => expect((await read(h)).handed).toEqual(['input-1']))
  return { h, run: await activeRun(h) }
}

const status = (
  state: ExecutionStatus['state'],
  lost: ExecutionStatus['lost'] = null,
): ExecutionStatus => ({
  revision: 'revision-7',
  state,
  attachment: state === 'suspended' ? 'detached' : state === 'open' ? 'active' : null,
  lost,
  conclusion: null,
  evidence: evidence('history'),
})

function handedOver(h: Harness, handover = evidence('handover')) {
  const detach = vi.fn<AgentDrivePort['detach']>(async () => ({ ok: handover }))
  const resume = vi.fn<AgentDrivePort['resume']>(async () => ({
    ok: { revision: 'revision-8', evidence: evidence('resumed') },
  }))
  h.drive.inspect = async () => ({ ok: status('suspended') })
  h.drive.detach = detach
  h.drive.resume = resume
  return { detach, resume, handover }
}

const sessionRef = (h: Harness) => ({ tenant: TENANT_A, session: h.access().session })

async function scan(h: Harness): Promise<void> {
  const handle = succeeded(await h.instance.maintain(TENANT_A), 'maintain')
  await handle.release()
}

describe('the recovery of an active Run', () => {
  it('claims a new attempt for an execution that was handed over and resumes it under that grant', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)

    await scan(h)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))

    const after = await activeRun(h)
    expect(after.run).toBe(run.run)
    expect(ordinalOf(after)).toBe(ordinalOf(run) + 1)
    expect(after.advance?.attempt).not.toBe(run.advance?.attempt)
    expect(after.advance?.instance).toEqual(sessionSlotReference(h.access().session, run.adoption))
    const execution = run.execution.execution
    const sent = agent.resume.mock.calls[0]![0]
    expect(sent).toMatchObject({ execution, recovery: agent.handover })
    expect(sent.operation).toBe(
      deriveDriveOperation({ kind: 'resume', execution, grant: sent.grant }),
    )
    expect(agent.detach.mock.calls[0]![0]).toMatchObject({ execution, advance: run.advance })
  })

  it('asks about a Run that C2 came to by a replay although its hand-over is not recorded: an execution whose runtime is out of contact is handed back and resumed', async () => {
    const h = await harness({ backend: memoryBackend, advance: true })
    open.push(h)
    await h.create()
    h.drive.invoke = async () => ({ failure: { kind: 'denied' } })
    await h.accept('input-1')
    await vi.waitFor(async () => expect((await read(h)).run.kind).toBe('active'))
    const run = await activeRun(h)
    h.view.onCommit((input, next) =>
      input.command.kind === 'receive'
        ? Promise.resolve({
            failure: { kind: 'unavailable', owner: 'storage', diagnostic: 'down' },
          })
        : next(),
    )
    h.drive.invoke = async () => ({
      ok: { revision: 'revision-1', evidence: evidence('accepted') },
    })
    const agent = handedOver(h)
    h.drive.inspect = async () => ({ ok: status('open', evidence('lost')) })

    await scan(h)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))

    expect((await read(h)).handed).toEqual([])
    expect(ordinalOf(await activeRun(h))).toBe(ordinalOf(run) + 1)
    const execution = run.execution.execution
    expect(agent.detach.mock.calls[0]![0]).toMatchObject({ execution, advance: run.advance })
  })

  it('takes up a granted Run that a later attempt holds although its hand-over is not recorded: the claim is recalled and the execution is resumed', async () => {
    const h = await harness({ backend: memoryBackend, advance: true })
    open.push(h)
    await h.create()
    h.drive.invoke = async () => ({ failure: { kind: 'denied' } })
    await h.accept('input-1')
    await vi.waitFor(async () => expect((await read(h)).run.kind).toBe('active'))
    const run = await activeRun(h)
    const agent = handedOver(h)
    const instance = sessionSlotReference(h.access().session, run.adoption)
    succeeded(
      await h.faces('coordinator').work.claim({
        principal: 'system:coordinator',
        ...sessionRef(h),
        operation: deriveSessionOperation({
          kind: 'claim',
          run: run.run,
          instance,
          continuity: agent.handover,
        }),
        run: run.run,
        instance,
        continuity: agent.handover,
        expected: expectedRevision(await read(h), 'claim'),
      }),
      'the claim before the restart',
    )

    await scan(h)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))

    expect((await read(h)).handed).toEqual([])
    expect(ordinalOf(await activeRun(h))).toBe(ordinalOf(run) + 1)
    expect(agent.resume.mock.calls[0]![0]).toMatchObject({ recovery: agent.handover })
  })

  it('leaves the Run to the Agent while the attachment is active', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    const inspect = vi.fn<AgentDrivePort['inspect']>(async () => ({ ok: status('open') }))
    h.drive.inspect = inspect

    await scan(h)
    await vi.waitFor(() => expect(inspect).toHaveBeenCalled())
    await new Promise(resolve => setImmediate(resolve))

    expect(agent.detach).not.toHaveBeenCalled()
    expect(agent.resume).not.toHaveBeenCalled()
    expect((await activeRun(h)).advance).toEqual(run.advance)
  })

  it('takes up an active attachment whose runtime the host judges out of contact: the attachment is handed back in its place, then claimed and resumed', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    h.drive.inspect = async () => ({ ok: status('open', evidence('host-lock')) })

    await scan(h)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))

    const execution = run.execution.execution
    expect(agent.detach.mock.calls[0]![0]).toMatchObject({ execution, advance: run.advance })
    const after = await activeRun(h)
    expect(ordinalOf(after)).toBe(ordinalOf(run) + 1)
    expect(agent.resume.mock.calls[0]![0]).toMatchObject({ execution, recovery: agent.handover })
  })

  it.each([
    ['an execution that has no attachment', { ...status('open'), attachment: null }],
    [
      'a judgment that came with a record that is not open',
      { ...status('ended'), lost: evidence('host-lock') },
    ],
  ] as const)('does not hand back %s', (_name, given) => {
    expect(handsBack(given)).toBe(false)
  })

  it('recognizes its claim after a resume that failed: the next scan resumes with the same grant and no new attempt', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    agent.resume.mockImplementationOnce(async () => ({
      failure: { kind: 'unavailable', diagnostic: 'the Agent host is not ready' },
    }))

    await scan(h)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))
    const claimed = await activeRun(h)
    expect(ordinalOf(claimed)).toBe(ordinalOf(run) + 1)

    await scan(h)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(2))

    expect((await activeRun(h)).ordinal).toBe(claimed.ordinal)
    const [first, second] = agent.resume.mock.calls.map(call => call[0])
    expect(second!.grant).toEqual(first!.grant)
    expect(second!.operation).toBe(first!.operation)
  })

  it('claims again after the resumed execution was handed over a second time', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h, evidence('handover-1'))
    await scan(h)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))

    agent.detach.mockImplementation(async () => ({ ok: evidence('handover-2') }))
    await scan(h)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(2))

    expect(ordinalOf(await activeRun(h))).toBe(ordinalOf(run) + 2)
    const [first, second] = agent.resume.mock.calls.map(call => call[0])
    expect(second!.grant).not.toEqual(first!.grant)
  })

  it('does nothing when the execution record cannot be read', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    const inspect = vi.fn<AgentDrivePort['inspect']>(async () => ({
      failure: { kind: 'unavailable', diagnostic: 'offline' },
    }))
    h.drive.inspect = inspect

    await scan(h)
    await vi.waitFor(() => expect(inspect).toHaveBeenCalled())
    await new Promise(resolve => setImmediate(resolve))

    expect(agent.resume).not.toHaveBeenCalled()
    expect((await activeRun(h)).advance).toEqual(run.advance)
  })
})

describe('what a step of the recovery leaves when it fails', () => {
  const reported = (h: Harness) =>
    h
      .diagnostics()
      .filter(
        d => d.owner === 'C2' && ['inspect', 'detach', 'claim', 'resume', 'close'].includes(d.step),
      )
      .map(d => [d.step, d.reason])
  const settle = () => new Promise(resolve => setTimeout(resolve, 20))

  it('asks the Agent for the record of the execution of the session, and derives the detach from the advance', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    const inspect = vi.fn<AgentDrivePort['inspect']>(async () => ({ ok: status('suspended') }))
    h.drive.inspect = inspect

    await scan(h)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))

    const execution = run.execution.execution
    expect(inspect.mock.calls[0]![0]).toEqual({ ...sessionRef(h), execution })
    expect(agent.detach.mock.calls[0]![0].operation).toBe(
      deriveDriveOperation({ kind: 'detach', execution, advance: run.advance! }),
    )
    expect(reported(h)).toEqual([])
  })

  it('a resume that the Agent refuses for good is reported, and the claim stays', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    agent.resume.mockImplementation(async () => ({ failure: { kind: 'denied' } }))

    await scan(h)
    await vi.waitFor(() => expect(reported(h)).toEqual([['resume', 'denied']]))
    expect(h.diagnostics()[0]?.failure).toMatchObject({ kind: 'denied' })
    expect(ordinalOf(await activeRun(h))).toBe(ordinalOf(run) + 1)
  })

  it('a resume that the Agent refuses because the execution cannot go on closes the Run as failed, with the refusal as its cause', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    const reason = 'halted 3 times at step-2 on invalid'
    agent.resume.mockImplementation(async () => ({
      failure: { kind: 'refused', failure: 'invalid', field: 'execution', reason },
    }))

    await scan(h)
    await vi.waitFor(async () => expect((await read(h)).run.kind).toBe('terminal'))
    const closed = (await read(h)).run
    if (closed.kind !== 'terminal') throw new Error('the Run is not closed')
    expect(closed.terminal).toMatchObject({ run: run.run, outcome: 'failed' })
    expect(closed.terminal.evidence.record).toBe(`drive refused: invalid execution ${reason}`)
    expect(agent.resume).toHaveBeenCalledTimes(1)
    expect(reported(h)).toEqual([])

    await scan(h)
    await settle()
    expect(agent.detach).toHaveBeenCalledTimes(1)
  })

  it.each(['the principal', 'the work'] as const)(
    'a refusal met while %s cannot be read closes nothing: the next scan is refused again and closes the Run',
    async unread => {
      const { h } = await acceptedRun()
      const agent = handedOver(h)
      let offline = true
      agent.resume.mockImplementation(async () => {
        if (offline && unread === 'the work')
          h.checks.script({ kind: 'unavailable', diagnostic: 'the access check is offline' })
        if (offline && unread === 'the principal')
          h.bindings.controls.answerNext({ ok: { kind: 'not-bound' } })
        offline = false
        return {
          failure: { kind: 'refused', failure: 'invalid', field: 'execution', reason: 'halted' },
        }
      })

      await scan(h)
      await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))
      await settle()
      expect((await read(h)).run.kind).toBe('active')
      expect(reported(h)).toEqual([])

      await scan(h)
      await vi.waitFor(async () => expect((await read(h)).run.kind).toBe('terminal'))
      expect(agent.resume).toHaveBeenCalledTimes(2)
    },
  )

  it.each<readonly [string, (run: ActiveRun) => WorkSnapshot['run']]>([
    ['has ended', () => ({ kind: 'none' })],
    ['is not the active one', run => ({ ...run, run: `${run.run}-next` as typeof run.run })],
    ['holds no advance', run => ({ ...run, advance: null })],
  ])('a refusal for a Run that by then %s closes nothing', async (_name, seen) => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    const { transactions } = h.dependencies
    const bind = transactions.bind.bind(transactions)
    agent.resume.mockImplementation(async () => {
      transactions.bind = checked => {
        const view = bind(checked)
        return {
          ...view,
          async readWork(input) {
            transactions.bind = bind
            const work = await view.readWork(input)
            if ('failure' in work || work.ok.run.kind !== 'active') return work
            return { ok: { ...work.ok, run: seen(work.ok.run) } }
          },
        }
      }
      return {
        failure: { kind: 'refused', failure: 'invalid', field: 'execution', reason: 'halted' },
      }
    })

    await scan(h)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))
    await settle()
    expect(transactions.bind).toBe(bind)
    expect((await activeRun(h)).run).toBe(run.run)
    expect(h.diagnostics()).toEqual([])
  })

  it.each(['unavailable', 'busy', 'commit-unknown'] as const)(
    'a resume that answers %s is left to the next scan without a report',
    async kind => {
      const { h } = await acceptedRun()
      const agent = handedOver(h)
      agent.resume.mockImplementation(
        async () =>
          ({
            failure:
              kind === 'commit-unknown'
                ? { kind, operation: 'op' }
                : kind === 'busy'
                  ? { kind }
                  : { kind, diagnostic: 'later' },
          }) as never,
      )

      await scan(h)
      await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))
      await settle()
      expect(reported(h)).toEqual([])
    },
  )

  describe('an execution that gives no answer check after check', () => {
    const LIMIT = 3
    const patience = {
      recoveryScan: { ...defaultSchedulingPolicy.recoveryScan, unansweredChecks: LIMIT },
    }
    const passing = { failure: { kind: 'unavailable' as const, diagnostic: 'the store is away' } }

    type Agent = ReturnType<typeof handedOver>
    const refusing = {
      inspect: (h: Harness) => {
        const inspect = vi.fn<AgentDrivePort['inspect']>(async () => passing)
        h.drive.inspect = inspect
        return inspect
      },
      detach: (_: Harness, agent: Agent) => agent.detach.mockImplementation(async () => passing),
      resume: (_: Harness, agent: Agent) => agent.resume.mockImplementation(async () => passing),
    }

    it.each(['inspect', 'detach', 'resume'] as const)(
      '%s: it is said once at the limit, the Run stays open and every scan asks again',
      async step => {
        const { h, run } = await acceptedRun(patience)
        const asked = refusing[step](h, handedOver(h))
        for (let made = 1; made <= LIMIT + 2; made += 1) {
          await scan(h)
          await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(made))
          await settle()
          expect(reported(h)).toEqual(made < LIMIT ? [] : [[step, 'still-owed']])
        }
        expect(h.diagnostics().at(-1)).toMatchObject(passing)
        expect(h.diagnostics().at(-1)?.detail).toContain('the store is away')
        expect((await activeRun(h)).run).toBe(run.run)
      },
    )

    it.each(['inspect', 'detach', 'resume'] as const)(
      '%s: a check that got no answer is made again after 1 and 5 seconds, then the scan asks',
      async step => {
        const { h } = await acceptedRun()
        const asked = refusing[step](h, handedOver(h))
        const elapse = async (milliseconds: number) => {
          h.clock.controls.advance(milliseconds)
          await settle()
        }
        await scan(h)
        await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1))
        await settle()
        await elapse(999)
        expect(asked).toHaveBeenCalledTimes(1)
        await elapse(1)
        await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(2))
        await settle()
        await elapse(4999)
        expect(asked).toHaveBeenCalledTimes(2)
        await elapse(1)
        await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(3))
        await settle()
        await elapse(60_000)
        expect(asked).toHaveBeenCalledTimes(3)
      },
    )

    it('an Agent that comes up within a second has the Run back within that second, with no new attempt', async () => {
      const { h, run } = await acceptedRun()
      const agent = handedOver(h)
      agent.resume.mockImplementationOnce(async () => passing)
      await scan(h)
      await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))
      await settle()
      h.clock.controls.advance(1000)
      await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(2))
      await settle()
      h.clock.controls.advance(60_000)
      await settle()
      expect(agent.resume).toHaveBeenCalledTimes(2)
      expect(ordinalOf(await activeRun(h))).toBe(ordinalOf(run) + 1)
    })

    it('a record that cannot be closed out takes nothing from a Run that gets no answer: each is counted and said by itself', async () => {
      const { h } = await acceptedRun(patience)
      const agent = handedOver(h)
      const { transactions } = h.dependencies
      const bind = transactions.bind.bind(transactions)
      let isOver = true
      transactions.bind = checked => {
        const view = bind(checked)
        return {
          ...view,
          async readWork(input) {
            const work = await view.readWork(input)
            return 'ok' in work && isOver ? { ok: { ...work.ok, run: { kind: 'none' } } } : work
          },
        }
      }
      const closed = vi.fn<AgentDrivePort['close']>(async () => passing)
      h.drive.close = closed
      const resumed = refusing.resume(h, agent)
      for (let made = 1; made < LIMIT; made += 1) {
        h.instance.takeUp(sessionRef(h))
        await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(made))
        await settle()
      }
      isOver = false
      h.instance.takeUp(sessionRef(h))
      await vi.waitFor(() => expect(resumed).toHaveBeenCalledTimes(1))
      await settle()
      expect(reported(h)).toEqual([])
      for (const [made, delay] of [
        [2, 1000],
        [3, 5000],
      ] as const) {
        h.clock.controls.advance(delay)
        await vi.waitFor(() => expect(resumed).toHaveBeenCalledTimes(made))
        await settle()
      }
      expect(reported(h)).toEqual([['resume', 'still-owed']])
      isOver = true
      h.instance.takeUp(sessionRef(h))
      await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(LIMIT))
      await settle()
      expect(reported(h)).toEqual([
        ['resume', 'still-owed'],
        ['close', 'still-owed'],
      ])
    })

    describe('what was counted goes with what it was counted of', () => {
      /** What the recovery reads of the session: its Run is there, or is over. */
      const standing = (h: Harness) => {
        const { transactions } = h.dependencies
        const bind = transactions.bind.bind(transactions)
        const at = { isOver: false }
        transactions.bind = checked => {
          const view = bind(checked)
          return {
            ...view,
            async readWork(input) {
              const work = await view.readWork(input)
              return 'ok' in work && at.isOver
                ? { ok: { ...work.ok, run: { kind: 'none' } } }
                : work
            },
          }
        }
        return at
      }
      const look = async (h: Harness) => {
        h.instance.takeUp(sessionRef(h))
        await settle()
      }
      /** How often the session is asked about from now on, before the scan comes round. */
      const askedFrom = async (h: Harness, asked: ReturnType<typeof vi.fn>) => {
        const before = asked.mock.calls.length
        await look(h)
        for (const delay of [1000, 5000]) {
          h.clock.controls.advance(delay)
          await settle()
        }
        return asked.mock.calls.length - before
      }
      const noticed = async (h: Harness, kind: string) => {
        const { revision } = await read(h)
        h.instance.committed({
          ...sessionRef(h),
          revision,
          source: evidence('notice'),
          kinds: [kind],
        })
        await settle()
      }

      it.each([
        ['its end is noticed', (h: Harness) => noticed(h, 'run.terminal')],
        ['the session is found without one', look],
      ] as const)(
        'a Run that got no answer is over, and %s: the next one is asked about sooner twice, and its silence is counted from the start',
        async (_, isSeen) => {
          const { h } = await acceptedRun(patience)
          const at = standing(h)
          handedOver(h)
          const asked = refusing.inspect(h)
          await look(h)
          h.clock.controls.advance(1000)
          await settle()
          expect(asked).toHaveBeenCalledTimes(2)
          at.isOver = true
          await isSeen(h)
          at.isOver = false
          expect(await askedFrom(h, asked)).toBe(3)
          expect(reported(h)).toEqual([['inspect', 'still-owed']])
          expect(asked).toHaveBeenCalledTimes(5)
        },
      )

      it('an answer gives the two sooner checks back', async () => {
        const { h } = await acceptedRun()
        handedOver(h)
        const asked = refusing.inspect(h)
        expect(await askedFrom(h, asked)).toBe(3)
        asked.mockImplementationOnce(async () => ({ ok: status('open') }))
        expect(await askedFrom(h, asked)).toBe(1)
        expect(await askedFrom(h, asked)).toBe(3)
      })

      it('an answer that comes while a sooner check is waited for leaves nothing to ask', async () => {
        const { h } = await acceptedRun()
        handedOver(h)
        const asked = refusing.inspect(h)
        await look(h)
        asked.mockImplementation(async () => ({ ok: status('open') }))
        expect(await askedFrom(h, asked)).toBe(1)
      })
    })

    it('an answer in between starts the count again', async () => {
      const { h } = await acceptedRun(patience)
      const agent = handedOver(h)
      const answers = [passing, passing, { ok: status('open') }, passing, passing]
      const inspect = vi.fn<AgentDrivePort['inspect']>(async () => answers.shift() ?? passing)
      h.drive.inspect = inspect
      for (let made = 1; made <= 5; made += 1) {
        await scan(h)
        await vi.waitFor(() => expect(inspect).toHaveBeenCalledTimes(made))
        await settle()
      }
      expect(reported(h)).toEqual([])
      await scan(h)
      await vi.waitFor(() => expect(reported(h)).toEqual([['inspect', 'still-owed']]))

      h.drive.inspect = async () => ({ ok: status('suspended') })
      await scan(h)
      await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))
    })

    it('a definite refusal to tell is reported at once; a settled record is not a failure', async () => {
      const { h } = await acceptedRun(patience)
      handedOver(h)
      const inspect = vi.fn<AgentDrivePort['inspect']>(async () => ({
        failure: { kind: 'terminal' },
      }))
      h.drive.inspect = inspect
      await scan(h)
      await vi.waitFor(() => expect(inspect).toHaveBeenCalledTimes(1))
      await settle()
      expect(reported(h)).toEqual([])
      inspect.mockImplementation(async () => ({ failure: { kind: 'denied' } }))
      await scan(h)
      await vi.waitFor(() => expect(reported(h)).toEqual([['inspect', 'denied']]))
    })
  })

  it('a detach that fails for good is reported and nothing is claimed; an unavailable one is not reported', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    agent.detach.mockImplementationOnce(async () => ({ failure: { kind: 'denied' } }))

    await scan(h)
    await vi.waitFor(() => expect(reported(h)).toEqual([['detach', 'denied']]))
    expect(agent.resume).not.toHaveBeenCalled()
    expect((await activeRun(h)).advance).toEqual(run.advance)

    agent.detach.mockImplementationOnce(async () => ({
      failure: { kind: 'unavailable', diagnostic: 'later' },
    }))
    await scan(h)
    await vi.waitFor(() => expect(agent.detach).toHaveBeenCalledTimes(2))
    await settle()
    expect(reported(h)).toEqual([['detach', 'denied']])
    expect(agent.resume).not.toHaveBeenCalled()
  })

  it('a port that throws is an unavailable port: nothing is reported, and the next scan goes on', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    const inspect = vi.fn<AgentDrivePort['inspect']>(async () => {
      throw new Error('inspect crashed')
    })
    h.drive.inspect = inspect
    await scan(h)
    await vi.waitFor(() => expect(inspect).toHaveBeenCalledTimes(1))
    await settle()
    expect(agent.detach).not.toHaveBeenCalled()

    h.drive.inspect = async () => ({ ok: status('suspended') })
    agent.resume.mockImplementationOnce(async () => {
      throw new Error('resume crashed')
    })
    await scan(h)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))
    await settle()
    expect(reported(h)).toEqual([])
    await scan(h)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(2))
    expect(ordinalOf(await activeRun(h))).toBe(ordinalOf(run) + 1)
  })

  it('an Agent drive port that comes up within a second of the first check has the Run back within that second', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    h.setDrive(false)
    await scan(h)
    await settle()
    h.setDrive(true)
    h.clock.controls.advance(1000)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))
    await settle()
    h.clock.controls.advance(60_000)
    await settle()
    expect(agent.resume).toHaveBeenCalledTimes(1)
    expect(ordinalOf(await activeRun(h))).toBe(ordinalOf(run) + 1)
  })

  it('where no Agent drive port ever comes the Run is looked at twice more, and nothing is read or said', async () => {
    const unansweredChecks = 3
    const { h, run } = await acceptedRun({
      recoveryScan: { ...defaultSchedulingPolicy.recoveryScan, unansweredChecks },
    })
    h.setDrive(false)
    const looked = vi.spyOn(h.dependencies.agentDrive, 'current')
    const read = vi.spyOn(h.dependencies.transactions, 'bind')
    await scan(h)
    await settle()
    const [looks, reads] = [looked.mock.calls.length, read.mock.calls.length]
    for (const delay of [1000, 5000, 60_000]) {
      h.clock.controls.advance(delay)
      await settle()
    }
    expect(looked.mock.calls.length - looks).toBe(2)
    expect(read.mock.calls.length).toBe(reads)
    for (let round = 0; round < unansweredChecks + 2; round += 1) {
      const before = looked.mock.calls.length
      await scan(h)
      await settle()
      h.clock.controls.advance(6000)
      await settle()
      expect(looked.mock.calls.length - before).toBe(1)
    }
    expect(h.diagnostics()).toEqual([])
    expect((await activeRun(h)).advance).toEqual(run.advance)
  })

  it('a port that leaves between two checks that got no answer does not start their count again', async () => {
    const unansweredChecks = 2
    const { h } = await acceptedRun({
      recoveryScan: { ...defaultSchedulingPolicy.recoveryScan, unansweredChecks },
    })
    handedOver(h)
    h.drive.inspect = async () => ({ failure: { kind: 'unavailable', diagnostic: 'offline' } })
    for (const isThere of [true, false, true]) {
      h.setDrive(isThere)
      await scan(h)
      await settle()
    }
    expect(reported(h)).toEqual([['inspect', 'still-owed']])
  })

  it('without the Agent drive port the recovery asks nothing', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    const inspect = vi.fn<AgentDrivePort['inspect']>(async () => ({ ok: status('suspended') }))
    h.drive.inspect = inspect
    h.setDrive(false)

    await scan(h)
    await settle()
    expect(inspect).not.toHaveBeenCalled()
    expect(agent.resume).not.toHaveBeenCalled()
    expect((await activeRun(h)).advance).toEqual(run.advance)
  })

  it('a query of the claim that does not answer claims nothing: the next scan asks again', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    agent.detach.mockImplementationOnce(async () => {
      h.checks.script({ kind: 'unavailable', diagnostic: 'the access check is offline' })
      return { ok: agent.handover }
    })

    await scan(h)
    await vi.waitFor(() => expect(agent.detach).toHaveBeenCalledTimes(1))
    await settle()
    expect(agent.resume).not.toHaveBeenCalled()
    expect((await activeRun(h)).advance).toEqual(run.advance)
    expect(reported(h)).toEqual([])

    await scan(h)
    await vi.waitFor(() => expect(agent.resume).toHaveBeenCalledTimes(1))
    expect(ordinalOf(await activeRun(h))).toBe(ordinalOf(run) + 1)
  })

  it('a claim that is refused for good is reported and nothing is resumed', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    agent.detach.mockImplementationOnce(async () => {
      h.checks.script(
        { kind: 'allowed', evidence: evidence('access/queryOperation') },
        { kind: 'denied' },
      )
      return { ok: agent.handover }
    })

    await scan(h)
    await vi.waitFor(() => expect(reported(h)).toEqual([['claim', 'denied']]))
    expect(h.diagnostics()[0]?.failure).toMatchObject({ kind: 'denied' })
    expect(agent.resume).not.toHaveBeenCalled()
    expect((await activeRun(h)).advance).toEqual(run.advance)
  })

  it('another recovery that claims first makes this claim fail without a report, and nothing is resumed here', async () => {
    const { h, run } = await acceptedRun()
    const agent = handedOver(h)
    agent.detach.mockImplementationOnce(async () => {
      const snapshot = await read(h)
      const instance = sessionSlotReference(h.access().session, run.adoption)
      const continuity = evidence('handover-of-another-recovery')
      succeeded(
        await h.faces('coordinator').work.claim({
          principal: 'system:coordinator',
          ...sessionRef(h),
          operation: deriveSessionOperation({ kind: 'claim', run: run.run, instance, continuity }),
          run: run.run,
          instance,
          continuity,
          expected: expectedRevision(snapshot, 'claim'),
        }),
        'the claim of the other recovery',
      )
      return { ok: agent.handover }
    })

    await scan(h)
    await vi.waitFor(() => expect(agent.detach).toHaveBeenCalledTimes(1))
    await settle()
    expect(agent.resume).not.toHaveBeenCalled()
    expect(reported(h)).toEqual([])
    expect(ordinalOf(await activeRun(h))).toBe(ordinalOf(run) + 1)
  })

  it('triggers that arrive while a check is in flight are absorbed into one more check', async () => {
    const { h } = await acceptedRun()
    handedOver(h)
    let release = () => {}
    const held = new Promise<void>(resolve => (release = resolve))
    const inspect = vi.fn<AgentDrivePort['inspect']>(async () => {
      if (inspect.mock.calls.length === 1) await held
      return { ok: status('open') }
    })
    h.drive.inspect = inspect

    await scan(h)
    await vi.waitFor(() => expect(inspect).toHaveBeenCalledTimes(1))
    await scan(h)
    await scan(h)
    await settle()
    expect(inspect).toHaveBeenCalledTimes(1)
    release()
    await vi.waitFor(() => expect(inspect).toHaveBeenCalledTimes(2))
    await settle()
    expect(inspect).toHaveBeenCalledTimes(2)
  })
})

describe('the Run that the Agent accepted', () => {
  const shaped = async (pending: readonly string[], handed: readonly string[]) => {
    const { h } = await acceptedRun()
    return { ...(await read(h)), pending, handed } as unknown as WorkSnapshot
  }

  it('a first input that is still pending without a hand-over is not accepted: C2 replays the invoke', async () => {
    expect(handedRun(await shaped(['input-1'], []))).toBe(null)
  })

  it('a first input with a hand-over is accepted', async () => {
    expect(handedRun(await shaped(['input-1'], ['input-1']))?.initial).toEqual(['input-1'])
    expect(handedRun(await shaped([], ['input-1']))?.initial).toEqual(['input-1'])
  })

  it('a first input that the Agent took in a batch is accepted, also when no hand-over was recorded', async () => {
    expect(handedRun(await shaped([], []))?.initial).toEqual(['input-1'])
  })

  it('a Run that is not active is not one', async () => {
    const terminal = { ...(await shaped([], [])), run: { kind: 'none' } } as unknown as WorkSnapshot
    expect(handedRun(terminal)).toBe(null)
  })
})

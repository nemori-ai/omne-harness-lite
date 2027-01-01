import { afterEach, describe, expect, it, vi } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolFailure, ToolWaitId } from '@omne-harness/tool-contract'
import type { StartProgress } from '@omne-harness/tool-contract/provider'
import {
  CLOSED_RESULT,
  asking,
  askingAuthor,
  checkpointBinding,
  scriptedBridge,
} from './checkpoint-values.ts'
import {
  adoption,
  callId,
  evidence,
  ok,
  operationId,
  principalA,
  tenantA,
} from './runtime-values.ts'
import {
  admitCall,
  auditQueues,
  startHarness,
  testAuthority,
  type StartOptions,
} from './start-values.ts'

// What a run that is refused for good does to its call, by who refuses, whether it is the first run
// or one after a wait, and whether its start was recorded. An answer that is none is waited for.

afterEach(auditQueues)

const FIRST = 'op-c1/start/wait' as ToolWaitId
const ACCESS = { principal: principalA, tenant: tenantA, call: callId('c1') }
const REFUSED_FOR_GOOD: readonly (readonly [ToolFailure, string])[] = [
  [{ kind: 'denied', action: 'host-machine-placement' }, 'denied host-machine-placement'],
  [
    { kind: 'invalid', field: 'environment', reason: 'the settings changed' },
    'the settings changed',
  ],
  [
    { kind: 'unsupported', adoption: adoption('environment'), reason: 'no such need' },
    'no such need',
  ],
  [{ kind: 'conflict', operation: operationId('op-other') }, 'conflict with operation op-other'],
]
const NOT_ANSWERED: readonly ToolFailure[] = [
  { kind: 'unavailable', dependency: 'environment', diagnostic: 'it is away' },
  { kind: 'commit-unknown', operation: operationId('op-prepare') },
]

type Environments = Parameters<NonNullable<StartOptions['environmentsPort']>>[0]
const RELEASED = { kind: 'released', evidence: evidence('environment-released') } as const

/** Answers a preparation for `purpose` with what `failure` says now, and keeps what was prepared and released. */
function answering(purpose: 'initial' | 'resume', failure: () => ToolFailure | null) {
  const held = new Set<string>()
  const released = new Set<string>()
  const port = (base: Environments) => {
    const { prepare, inspectPreparation } = base
    const answered =
      (ask: typeof prepare): typeof prepare =>
      async input => {
        const said = input.preparation.purpose === purpose ? failure() : null
        if (said !== null) return fail(said)
        const progress = await ask(input)
        if ('ok' in progress && progress.ok.kind === 'prepared')
          held.add(input.preparation.operation)
        return progress
      }
    return Object.assign(base, {
      prepare: answered(prepare),
      inspectPreparation: answered(inspectPreparation),
      release: (input: Parameters<Environments['release']>[0]) => {
        held.delete(input.release.preparation)
        released.add(input.release.preparation)
        return Promise.resolve(succeed(RELEASED))
      },
      inspectRelease: (input: Parameters<Environments['inspectRelease']>[0]) =>
        Promise.resolve(
          succeed(
            released.has(input.release.preparation)
              ? RELEASED
              : ({ kind: 'pending', diagnostic: 'not yet' } as const),
          ),
        ),
    })
  }
  return { held, port }
}

describe('the environment of a first run', () => {
  it.each(REFUSED_FOR_GOOD)('ends the call unstarted, with the reason: %j', async (said, words) => {
    const harness = startHarness({
      driverRetryDelayMs: 5,
      environmentsPort: answering('initial', () => said).port,
    })
    await admitCall(harness, 'c1')
    await harness.drive('c1')
    expect(await harness.state('c1')).toMatchObject({
      phase: 'settled',
      terminal: { kind: 'unavailable', reason: `environment: ${words}` },
      effect: { kind: 'not-started' },
      delivery: { kind: 'pending' },
    })
    expect(harness.authority.excluded).toEqual(['c1'])
    expect(await harness.queue()).toEqual([])
  })

  it.each(NOT_ANSWERED)(
    'is asked again when it does not answer, and then it runs: %j',
    async said => {
      let away = true
      const harness = startHarness({
        driverRetryDelayMs: 5,
        environmentsPort: answering('initial', () => (away ? said : null)).port,
      })
      await admitCall(harness, 'c1')
      await harness.drive('c1')
      expect((await harness.state('c1')).phase).toBe('preparing')
      expect(harness.authority.excluded).toEqual([])
      away = false
      await harness.drive('c1')
      expect((await harness.state('c1')).phase).toBe('running')
    },
  )
})

type Bindings = ReturnType<typeof checkpointBinding>['bindings']
type Options = StartOptions &
  Readonly<{
    said?: () => ToolFailure | null
    bound?: (base: Bindings) => Bindings
    author?: ReturnType<typeof askingAuthor>
  }>

async function waiting({
  said = () => null,
  bound = base => base,
  author = askingAuthor(),
  ...options
}: Options = {}) {
  const authority = testAuthority()
  const bridge = scriptedBridge('registers')
  const environments = answering('resume', said)
  const checkpoint = checkpointBinding(authority, author)
  const harness = startHarness({
    authority,
    bindingsPort: () => bound(checkpoint.bindings),
    decisions: bridge,
    driverRetryDelayMs: 5,
    environmentsPort: environments.port,
    ...options,
  })
  await admitCall(harness, 'c1')
  const settle = async () => {
    for (let quiet = 0, round = 0; quiet < 3 && round < 200; round += 1) {
      await new Promise(resolve => setTimeout(resolve, 2))
      quiet = (await harness.host.runScheduled()) === 0 ? quiet + 1 : 0
    }
  }
  const drive = async () => {
    await harness.drive('c1')
    await settle()
  }
  await drive()
  expect((await harness.state('c1')).phase).toBe('suspended')
  return {
    harness,
    author,
    authority,
    bridge,
    environments,
    drive,
    async answered(value = 'a.txt') {
      bridge.decide(FIRST, { kind: 'answer', value: { kind: 'string', value } })
      await drive()
    },
  }
}

type Waiting = Awaited<ReturnType<typeof waiting>>

async function textOf({ harness }: Waiting): Promise<string> {
  const { result } = ok(await harness.commands.loadRecovery(ACCESS))
  if (result === null) throw new Error('the call has no result')
  const input = { ...ACCESS, result: result.version, after: null }
  return JSON.stringify(ok(await harness.ledger.reads.result(input)))
}

/** The call is over, says its run after the wait was refused, and claims nothing of what ran before it. */
async function expectRefusedAfterWait(built: Waiting, why: string) {
  const { harness, author, bridge, environments } = built
  expect(await harness.state('c1')).toMatchObject({
    phase: 'settled',
    terminal: { kind: 'interrupted', cause: { kind: 'resume-rejected' } },
    effect: { kind: 'unknown' },
    queue: { kind: 'released' },
    delivery: { kind: 'pending' },
  })
  expect(author.resumed).toEqual([])
  const text = await textOf(built)
  expect(text).toContain(why)
  expect(text).toContain('Nobody turned it down or stopped it.')
  expect(text).toContain('The answer it waited for had arrived, but it was not used.')
  expect(text).toContain('may have had effects')
  expect(text).toContain('Make the call again')
  expect(text).not.toContain(CLOSED_RESULT)
  const read = ok(await harness.commands.loadRecovery(ACCESS))
  expect(read.waits).toMatchObject([{ phase: 'closed', cause: 'terminal' }])
  expect(read.tasks.map(task => task.kind)).toEqual(['deliver'])
  expect(bridge.invalidated).toMatchObject([{ wait: FIRST }])
  expect(await harness.queue()).toEqual([])
  expect([...environments.held]).toEqual([])
}

describe('a run after a wait, refused before its start is recorded', () => {
  it('ends the call when the start is not permitted any more', async () => {
    const refused = new Set<string>()
    const built = await waiting({ startRefused: refused })
    refused.add('c1')
    await built.answered()
    await expectRefusedAfterWait(built, 'programmatic invocation is no longer permitted')
  })

  it.each([
    ['gone', 'what it asked for stopped being offered here'],
    ['owner', 'its tool came to belong to another plugin or service'],
    ['executor', 'its tool was replaced by a version that runs other code'],
    ['parameters', 'its tool was replaced by a version that takes other parameters'],
    ['effect', 'its tool was replaced by a version that has another effect'],
    ['gate', 'its tool was replaced by a version that is let through another way'],
    ['reach', 'its tool was replaced by a version that declares another effect'],
    ['principal', 'the one who made it lost the right to do so'],
  ] as const)('says of a refusal by the %s what came while it waited', async (refusedOf, words) => {
    const refused = new Set<string>()
    const built = await waiting({ startRefused: refused, refusedOf })
    refused.add('c1')
    await built.answered()
    await expectRefusedAfterWait(built, `after its wait: while it waited, ${words}`)
    const text = await textOf(built)
    expect(text).not.toContain('no longer permitted')
    expect(text.includes('A new call is judged by the tool as it is now')).toBe(
      refusedOf !== 'principal',
    )
  })

  it.each(REFUSED_FOR_GOOD)(
    'ends the call when its environment is refused: %j',
    async (said, words) => {
      const built = await waiting({ said: () => said })
      await built.answered()
      await expectRefusedAfterWait(built, words)
    },
  )

  it.each(NOT_ANSWERED)(
    'waits for an environment that does not answer, and resumes: %j',
    async said => {
      let away = true
      const built = await waiting({ said: () => (away ? said : null) })
      await built.answered()
      expect((await built.harness.state('c1')).phase).toBe('suspended')
      away = false
      await built.drive()
      expect(built.author.resumed).toHaveLength(1)
      expect(await built.harness.state('c1')).toMatchObject({ terminal: { kind: 'completed' } })
    },
  )

  it('lets the next one in the queue go on, which had stood behind it', async () => {
    const refused = new Set<string>()
    const holding = Promise.withResolvers<void>()
    let segments = 0
    const author = askingAuthor(async () => {
      segments += 1
      if (segments === 2) await holding.promise
      return asking('{"asked":"which file?"}')
    })
    const built = await waiting({ startRefused: refused, author })
    const { harness } = built
    await admitCall(harness, 'holder')
    await harness.drive('holder')
    await built.answered()
    await admitCall(harness, 'next')
    await harness.drive('next')
    const line = (await harness.queue()).toSorted((a, b) => Number(a.ordinal) - Number(b.ordinal))
    expect(line).toMatchObject([
      { call: 'holder', stage: 'held' },
      { call: 'c1', stage: 'ready' },
      { call: 'next', stage: 'ready' },
    ])
    holding.resolve()
    await vi.waitFor(async () => {
      await harness.runOnce('holder')
      expect((await harness.state('holder')).phase).toBe('suspended')
    })
    await harness.runOnce('next')
    expect((await harness.state('next')).phase).toBe('queued')
    harness.host.scheduled.splice(0)
    refused.add('c1')
    await built.drive()
    expect((await harness.state('c1')).phase).toBe('settled')
    expect((await harness.state('next')).phase).toBe('suspended')
  })

  it('answers the same end when the refusal is asked for again, and refuses another under its name', async () => {
    const refused = new Set<string>()
    type Rejections = Parameters<NonNullable<StartOptions['rejectionsPort']>>[0]
    const asked: (() => ReturnType<Rejections['refusedResume']>)[] = []
    const built = await waiting({
      startRefused: refused,
      rejectionsPort: base => ({
        ...base,
        refusedResume: input => {
          const answered = base.refusedResume(input)
          asked.push(
            () => answered,
            () => base.refusedResume(input),
            () => base.refusedResume({ ...input, reason: 'another' }),
          )
          return answered
        },
      }),
    })
    refused.add('c1')
    await built.answered()
    const settled = await built.harness.state('c1')
    const [first, again, another] = asked
    if (first === undefined || again === undefined || another === undefined)
      throw new Error('no refusal was asked for')
    expect(asked).toHaveLength(3)
    expect(ok(await again())).toEqual(ok(await first()))
    expect(await another()).toMatchObject({ failure: { kind: 'conflict' } })
    expect(await built.harness.state('c1')).toEqual(settled)
  })

  it('claims no unused answer when the wait ended without one', async () => {
    const refused = new Set<string>()
    const built = await waiting({ startRefused: refused })
    refused.add('c1')
    built.bridge.decide(FIRST, { kind: 'no-answer' })
    await built.drive()
    const text = await textOf(built)
    expect(text).toContain('This call did not go on after its wait')
    expect(text).not.toContain('The answer it waited for')
  })

  it('leaves a card nobody answered open: nothing was asked to run', async () => {
    const refused = new Set<string>()
    const built = await waiting({ startRefused: refused })
    refused.add('c1')
    await built.drive()
    expect((await built.harness.state('c1')).phase).toBe('suspended')
    expect(built.bridge.invalidated).toEqual([])
  })
})

describe('a run after a wait, refused once its start is recorded', () => {
  const refusingPermit = (said: ToolFailure): StartOptions => ({
    authorityPort: base => ({
      ...base,
      prepare: input =>
        input.start.kind === 'resume' ? Promise.resolve(fail(said)) : base.prepare(input),
    }),
  })

  it('ends the call when the authority gives no permit', async () => {
    const built = await waiting(refusingPermit({ kind: 'denied', action: 'start' }))
    await built.answered()
    await expectRefusedAfterWait(built, 'denied start')
  })

  it('ends the call, never as one that did not start, when the fence rejects the start', async () => {
    const built = await waiting()
    built.authority.refuse('c1')
    await built.answered()
    await expectRefusedAfterWait(built, 'guard invalidated')
  })

  it('ends the call when its executor cannot be started again', async () => {
    const built = await waiting({
      bound: base => ({
        ...base,
        resolve: async input => {
          const found = await base.resolve(input)
          if ('failure' in found || found.ok.kind !== 'checkpointed') return found
          const mismatch = { kind: 'invalid', field: 'executor', reason: 'mismatch' } as const
          return succeed({ ...found.ok, resume: () => Promise.resolve(fail(mismatch)) })
        },
      }),
    })
    await built.answered()
    await expectRefusedAfterWait(built, 'the executor binding failed to start')
  })

  it('keeps the call while the authority does not know whether the start was accepted', async () => {
    const built = await waiting(refusingPermit({ kind: 'denied', action: 'start' }))
    built.authority.uncertain('c1')
    await built.answered()
    expect((await built.harness.state('c1')).phase).toBe('starting')
    built.authority.reveal('c1')
    await built.drive()
    await expectRefusedAfterWait(built, 'denied start')
  })

  const ofResumes =
    (said: () => Awaited<ReturnType<Bindings['resolve']>> | null) =>
    (base: Bindings): Bindings => ({
      ...base,
      resolve: input => {
        const answer = input.isResuming === true ? said() : null
        return answer === null ? base.resolve(input) : Promise.resolve(answer)
      },
    })

  it.each(REFUSED_FOR_GOOD)(
    'ends the call when no author may take it up: %j',
    async (said, words) => {
      const built = await waiting({ bound: ofResumes(() => fail(said)) })
      await built.answered()
      await expectRefusedAfterWait(built, `its author could not take it up (${words})`)
    },
  )

  it('ends the call when what takes it up keeps no checkpoint', async () => {
    const built = await waiting({
      bound: ofResumes(() => succeed({ kind: 'script' } as never)),
    })
    await built.answered()
    await expectRefusedAfterWait(built, 'its author could not take it up (not-checkpointed)')
  })

  it.each([...NOT_ANSWERED, { kind: 'stale-revision', current: '9' } as never])(
    'waits for an author that is not there, and resumes: %j',
    async said => {
      let away = true
      const built = await waiting({ bound: ofResumes(() => (away ? fail(said) : null)) })
      await built.answered()
      expect((await built.harness.state('c1')).phase).toBe('starting')
      away = false
      await built.drive()
      expect(built.author.resumed).toHaveLength(1)
      expect(await built.harness.state('c1')).toMatchObject({ terminal: { kind: 'completed' } })
    },
  )

  /** What the authority says of the start of the segment, each time it is asked; null is what it would say. */
  const standingOfResume =
    (said: (time: number) => StartProgress | null): NonNullable<StartOptions['authorityPort']> =>
    base => {
      let times = 0
      return {
        ...base,
        inspect: input => {
          const answer = input.start.kind === 'resume' ? said((times += 1)) : null
          return answer === null ? base.inspect(input) : Promise.resolve(succeed(answer))
        },
      }
    }
  const noAuthor = ofResumes(() => fail({ kind: 'denied', action: 'author' }))

  it.each([...NOT_ANSWERED, { kind: 'stale-revision', current: '9' } as never])(
    'waits for an author that cannot start it now, and resumes: %j',
    async said => {
      let away = true
      const built = await waiting({
        bound: base => ({
          ...base,
          resolve: async input => {
            const found = await base.resolve(input)
            if (!away || 'failure' in found || found.ok.kind !== 'checkpointed') return found
            return succeed({ ...found.ok, resume: () => Promise.resolve(fail(said)) })
          },
        }),
      })
      await built.answered()
      expect((await built.harness.state('c1')).phase).toBe('starting')
      away = false
      await built.drive()
      expect(await built.harness.state('c1')).toMatchObject({ terminal: { kind: 'completed' } })
    },
  )

  it('does not end a call whose start turns out to have been taken when it is refused', async () => {
    const started = { kind: 'started', acceptance: evidence('accepted-before') } as const
    const built = await waiting({
      bound: noAuthor,
      authorityPort: standingOfResume(time => (time === 1 ? null : started)),
    })
    await built.answered()
    expect((await built.harness.state('c1')).phase).toBe('running')
    expect(built.bridge.invalidated).toEqual([])
  })

  it('keeps a refused call while nobody can tell whether its start was taken, and ends it then', async () => {
    let isBehind = true
    const unknown = { kind: 'unknown', diagnostic: 'the ledger is behind' } as const
    const built = await waiting({
      bound: noAuthor,
      authorityPort: standingOfResume(time => (time > 1 && isBehind ? unknown : null)),
    })
    await built.answered()
    expect((await built.harness.state('c1')).phase).toBe('starting')
    isBehind = false
    await built.drive()
    await expectRefusedAfterWait(built, 'denied author')
  })

  it('does not end a call that runs here, though its start failed and the authority knows of none', async () => {
    const unknown = { kind: 'unknown', diagnostic: 'the ledger is behind' } as const
    let asked = 0
    const built = await waiting({
      authorityPort: standingOfResume(time => {
        asked = time
        return time === 3 ? unknown : null
      }),
      bound: base => ({
        ...base,
        resolve: async input => {
          const found = await base.resolve(input)
          if ('failure' in found || found.ok.kind !== 'checkpointed') return found
          const mismatch = { kind: 'invalid', field: 'executor', reason: 'mismatch' } as const
          const execution = { async *facts() {} } as never
          return succeed({
            ...found.ok,
            resume: () => Promise.resolve(fail(mismatch)),
            inspectStart: () => Promise.resolve(succeed({ kind: 'live', execution })),
          })
        },
      }),
    })
    await built.answered()
    await built.drive()
    expect(asked).toBeGreaterThan(4)
    expect((await built.harness.state('c1')).phase).toBe('starting')
    expect(built.bridge.invalidated).toEqual([])
  })

  it('ends the call in the name of a stop that was already taken', async () => {
    const built: Waiting = await waiting({
      ...refusingPermit({ kind: 'denied', action: 'start' }),
      commands: base => ({
        ...base,
        prepareResume: async input => {
          const prepared = await base.prepareResume(input)
          if ('ok' in prepared)
            ok(
              await base.control({
                ...ACCESS,
                operation: operationId('stop-c1'),
                intent: { kind: 'stop' },
              }),
            )
          return prepared
        },
      }),
    })
    await built.answered()
    expect(await built.harness.state('c1')).toMatchObject({
      phase: 'settled',
      terminal: {
        kind: 'interrupted',
        cause: { kind: 'control', operation: 'stop-c1', withdrawn: false },
      },
      effect: { kind: 'unknown' },
      controls: [{ operation: 'stop-c1', progress: { kind: 'already-ended' } }],
    })
    const text = await textOf(built)
    expect(text).toContain(
      'This call was stopped while it waited. The answer it waited for had arrived',
    )
    expect(text).not.toContain(CLOSED_RESULT)
    expect(built.author.resumed).toEqual([])
  })
})

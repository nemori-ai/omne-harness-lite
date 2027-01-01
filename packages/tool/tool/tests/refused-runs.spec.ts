import { afterEach, describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolFailure, ToolWaitId } from '@omne-harness/tool-contract'
import {
  CLOSED_RESULT,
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
  Readonly<{ said?: () => ToolFailure | null; bound?: (base: Bindings) => Bindings }>

async function waiting({ said = () => null, bound = base => base, ...options }: Options = {}) {
  const authority = testAuthority()
  const author = askingAuthor()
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
    expect(await textOf(built)).toContain(CLOSED_RESULT)
    expect(built.author.resumed).toEqual([])
  })
})

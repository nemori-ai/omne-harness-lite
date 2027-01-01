import { afterEach, describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolFailure } from '@omne-harness/tool-contract'
import { adoption, evidence, ok, operationId } from './runtime-values.ts'
import { admitCall, auditQueues, startHarness, type StartOptions } from './start-values.ts'

// What a run that is refused for good does to its call, by who refuses, whether it is the first run
// or one after a wait, and whether its start was recorded. An answer that is none is waited for.

afterEach(auditQueues)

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

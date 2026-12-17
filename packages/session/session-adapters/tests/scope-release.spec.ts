import { describe, expect, it } from 'vitest'
import {
  createRecoveryAccess,
  type ExecutionEnvironment,
  type OwnedRecovery,
} from '@omne-harness/execution-environment-contract'
import type { ScopeReleaseDisposition, SessionOperationId } from '@omne-harness/session-contract'
import { memoryAccess } from '@omne-harness/session-contract/testing'
import { createScopeRelease } from '../src/cordis/scope-release.ts'

type Answer = Awaited<ReturnType<ExecutionEnvironment<unknown>['releaseScope']>>

const { tenant, session } = memoryAccess('tester', 'archived')
const request = {
  tenant,
  session,
  task: 'sop_archive' as SessionOperationId,
  scope: 'session-scope:a',
}
const access = createRecoveryAccess()

const recovered = (parts: Partial<OwnedRecovery> = {}): OwnedRecovery => ({
  kind: 'recovered',
  scope: { ref: request.scope } as never,
  stopped: [],
  pending: [],
  unsupported: [],
  unavailable: [],
  settledAcquisitions: [],
  pendingAcquisitions: [],
  unsupportedAcquisitions: [],
  ...parts,
})

function environment(answer: Answer | (() => Promise<Answer>)) {
  const calls: unknown[][] = []
  const port: Pick<ExecutionEnvironment<unknown>, 'releaseScope'> = {
    releaseScope: (...args) => {
      calls.push(args)
      return typeof answer === 'function' ? answer() : Promise.resolve(answer)
    },
  }
  return { port, calls }
}

const one = [{} as never]

describe('the release of a scope through the execution environment', () => {
  it.each<[string, Answer, readonly ScopeReleaseDisposition[]]>([
    [
      'every resource stopped and every acquisition settled',
      recovered({ stopped: one }),
      ['released'],
    ],
    ['a resource still stopping', recovered({ pending: one }), ['pending']],
    ['an acquisition still pending', recovered({ pendingAcquisitions: one }), ['pending']],
    ['a resource no provider can stop', recovered({ unsupported: one }), ['unsupported']],
    [
      'an acquisition no provider can settle',
      recovered({ unsupportedAcquisitions: one }),
      ['unsupported'],
    ],
    ['a provider that cannot answer', recovered({ unavailable: one }), ['unavailable']],
    [
      'pending, unsupported and unavailable parts at once',
      recovered({ pending: one, unsupported: one, unavailable: one }),
      ['pending', 'unsupported', 'unavailable'],
    ],
    [
      'a maintainer not authorized',
      { kind: 'rejected', reason: 'notAuthorized' },
      ['not-authorized'],
    ],
    [
      'an authority that cannot answer',
      { kind: 'rejected', reason: 'unavailable' },
      ['unavailable'],
    ],
  ])('reads %s as %j', async (_name, answer, dispositions) => {
    const { port, calls } = environment(answer)
    const release = createScopeRelease({ environment: () => port, access })
    const readback = await release.release(request)
    expect(readback.dispositions).toEqual(dispositions)
    expect(calls).toEqual([[{ ref: request.scope }, access]])
  })

  it('answers unavailable while the execution environment is away', async () => {
    const release = createScopeRelease({ environment: () => null, access })
    expect((await release.release(request)).dispositions).toEqual(['unavailable'])
  })

  it('throws when the environment does not know what became of the release, so it is asked again', async () => {
    const { port } = environment({ kind: 'unknown', cause: 'provider' })
    const release = createScopeRelease({ environment: () => port, access })
    await expect(release.release(request)).rejects.toThrow(/not known/u)
  })

  it('gives each readback its own revision under the record of the task and its scope', async () => {
    const { port } = environment(recovered({ pending: one }))
    const release = createScopeRelease({ environment: () => port, access })
    const first = await release.release(request)
    const second = await release.release(request)
    expect(first.source.record).toBe(second.source.record)
    expect(first.source.record).toContain(request.scope)
    expect(first.source.revision).not.toBe(second.source.revision)
    expect(first.source.digest).toMatch(/^sha256:[0-9a-f]{64}$/u)
    expect(first.source.owner).toBe('session-scope-release')
    expect(first.source.digest).toBe(second.source.digest)
    const released = createScopeRelease({
      environment: () => environment(recovered()).port,
      access,
    })
    expect((await released.release(request)).source.digest).not.toBe(first.source.digest)
  })
})

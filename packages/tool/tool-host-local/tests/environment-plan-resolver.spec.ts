import { describe, expect, it } from 'vitest'
import {
  originRef,
  type EnvironmentRequirement,
  type ExecutionEnvironment,
  type FilesScope,
  type Placement,
} from '@omne-harness/execution-environment-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type { AdmittedDirectory, PreparationRecord } from '@omne-harness/tool-contract/provider'
import {
  createLocalEnvironmentPlanResolver,
  type LocalEnvironmentPlanInput,
} from '../src/execution-environment.ts'
import {
  adoption,
  callId,
  operationId,
  principalA,
  request,
  tenantA,
  type Principal,
} from './coordinator-values.ts'

const requirement: EnvironmentRequirement = {
  allowedBindings: [{ kind: 'host_machine' }],
  facilities: ['files', 'command'],
  isolation: [],
}
const placement: Placement = {
  kind: 'placement',
  binding: { kind: 'host_machine' },
  provider: { name: 'fixture', version: '1', generation: '1' },
  quotaDomain: 'fixture',
  continuity: { kind: 'not_guaranteed' },
  requirement,
}
const preparation: PreparationRecord = {
  tenant: tenantA,
  call: callId('call-1'),
  operation: operationId('prepare-1'),
  adoption: adoption('environment'),
  inputDigest: 'input-1',
  purpose: 'initial',
}
const fixed = request()
const prepare = {
  tenant: tenantA,
  principal: principalA,
  call: preparation.call,
  preparation,
  request: fixed,
}
const facts = { system: 'fixture', release: '1', architecture: 'fixture', facilities: [] }

type Placed = Awaited<ReturnType<ExecutionEnvironment<Principal>['resolvePlacement']>>
type Qualified = Awaited<ReturnType<LocalEnvironmentPlanInput<Principal>['access']['qualify']>>

function resolver(
  changes: Readonly<{
    qualified?: Qualified['kind']
    scope?: (typeof fixed)['requesterScope']
    placed?: Placed
    admitted?: AdmittedDirectory
  }> = {},
) {
  let ledgers = 0
  const closing = new AbortController()
  const asked: unknown[] = []
  const built = createLocalEnvironmentPlanResolver<Principal>({
    execution: {
      resolvePlacement: async (_access: unknown, wanted: { filesScope?: FilesScope }) => {
        asked.push(wanted)
        const { filesScope } = wanted
        return (
          changes.placed ?? (filesScope === undefined ? placement : { ...placement, filesScope })
        )
      },
    } as unknown as ExecutionEnvironment<Principal>,
    access: {
      qualify: async () => ({ kind: changes.qualified ?? 'allowed' }) as Qualified,
    } as LocalEnvironmentPlanInput<Principal>['access'],
    requirement: async () => succeed(requirement),
    binding: async () =>
      succeed({
        origin: originRef('caller'),
        scope: changes.scope ?? fixed.requesterScope,
        ...(changes.admitted === undefined ? {} : { admitted: changes.admitted }),
      }),
    guard: { authorize: async () => 'authorized' as const },
    ledger: async () => {
      ledgers += 1
      return { closed: closing.signal } as never
    },
    facts: async () => succeed(facts as never),
  })
  return {
    resolve: (directory?: (typeof fixed)['directory']) =>
      built.resolve(
        directory === undefined ? prepare : { ...prepare, request: { ...fixed, directory } },
      ),
    ledgers: () => ledgers,
    close: () => closing.abort(),
    asked,
  }
}

const unavailable = (diagnostic: string) =>
  fail({ kind: 'unavailable', dependency: 'execution-environment-adapter', diagnostic })

describe('the plan of a preparation', () => {
  it('gives the placement and the scope of the request, and builds the ledger of a preparation once', async () => {
    const r = resolver()
    const first = await r.resolve()
    expect(first).toMatchObject({
      ok: {
        acquire: { placement, scope: fixed.requesterScope },
        facts,
      },
    })
    await r.resolve()
    expect(r.ledgers()).toBe(1)
  })

  it('holds the ledger of a preparation no longer than until it closes', async () => {
    const r = resolver()
    await r.resolve()
    r.close()
    await r.resolve()
    expect(r.ledgers()).toBe(2)
  })

  it('asks for a placement that reads and writes below the directory pinned in the request, or for none', async () => {
    const r = resolver()
    const bare = { scope: fixed.requesterScope, requirement }
    expect(await r.resolve()).toMatchObject({ ok: { acquire: { placement } } })
    expect(r.asked).toEqual([bare])
    const rooted = await r.resolve({ path: '/srv/blog', roots: [] })
    const filesScope = { read: '/srv/blog', write: '/srv/blog' }
    expect(r.asked.at(-1)).toEqual({ ...bare, filesScope })
    expect(rooted).toMatchObject({ ok: { acquire: { placement: { ...placement, filesScope } } } })

    // A scope pinned with the directory is asked for as it is; the setting is not read again here.
    await r.resolve({ path: '/srv/blog', roots: [], files: { write: '/srv/blog' } })
    expect(r.asked.at(-1)).toEqual({ ...bare, filesScope: { write: '/srv/blog' } })
  })

  it('asks for what the call was let into, not for what it is pinned to, and hands it on', async () => {
    const files = { read: ['/srv/blog'], write: [] }
    const admitted = { directory: { path: '/srv/blog', roots: [], files }, standing: [] }
    const r = resolver({ admitted })
    const pinned = { path: '/srv/blog', roots: [], files: { read: ['/srv/blog', '/srv/shop'] } }
    expect(await r.resolve(pinned)).toMatchObject({ ok: { admitted } })
    expect(r.asked).toEqual([{ scope: fixed.requesterScope, requirement, filesScope: files }])
  })

  it('denies a caller the Tool qualification denies, and is unavailable when it cannot tell', async () => {
    expect(await resolver({ qualified: 'denied' }).resolve()).toEqual(
      fail({ kind: 'denied', action: 'environment' }),
    )
    expect(await resolver({ qualified: 'unavailable' as never }).resolve()).toEqual(
      unavailable('current tool qualification unavailable'),
    )
  })

  it('denies a binding whose scope is not the scope of the request', async () => {
    const other = { ...fixed.requesterScope, ref: 'session-scope:other' }
    expect(await resolver({ scope: other as never }).resolve()).toEqual(
      fail({ kind: 'denied', action: 'environment-scope' }),
    )
  })

  it('names the reason of a refused placement and the cause of an unknown one', async () => {
    expect(
      await resolver({ placed: { kind: 'rejected', reason: 'noMatchingEnvironment' } }).resolve(),
    ).toEqual(unavailable('placement rejected: noMatchingEnvironment'))
    expect(
      await resolver({ placed: { kind: 'unknown', cause: 'authority' } as Placed }).resolve(),
    ).toEqual(unavailable('placement unknown: authority'))
  })

  it('refuses a placement that answers another requirement than the one asked', async () => {
    const other = { ...placement, requirement: { ...requirement, facilities: ['files'] } }
    expect(await resolver({ placed: other as Placed }).resolve()).toEqual(
      unavailable('placement requirement mismatch'),
    )
  })
})

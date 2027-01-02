import { noSandbox } from '../../support/tool-places.ts'
import { describe, expect, it } from 'vitest'
import { succeed } from '@omne-harness/operation-result'
import { decodeToolOperationId } from '@omne-harness/tool-contract'
import { canonicalDigest } from '@omne-harness/tool'
import { toolRuntimeHolder } from '../../../src/rows/tool-runtime/holder.ts'
import { createReleaseToolIdentity } from '../../../src/rows/tool-runtime/access.ts'
import {
  createReleaseEnvironment,
  RELEASE_ENVIRONMENT_ADOPTION,
} from '../../../src/rows/tool-runtime/environment.ts'
import { forwardWorld } from '../../entry/tool-forward-support.ts'
import { okOf } from '../../entry/support.ts'

it.each(['Tools', 'TodoItems', 'Web'] as const)(
  'prepares %s with no file or command facilities when it declares no environment',
  async name => {
    const w = await forwardWorld()
    try {
      const holder = toolRuntimeHolder(w.fixture.root)
      const environment = createReleaseEnvironment(holder, createReleaseToolIdentity(holder), {
        places: noSandbox,
        checkArguments: async () => ({ kind: 'valid' }),
        workspaces: () => undefined,
        kinds: () => undefined,
        commitAttempts: 4,
        schemaProvider: () => null,
      })
      const request = w.request(name)
      expect(request.availability.definition.declarations.environment).toBeNull()
      const answer = await environment.input.plan.requirement({
        principal: w.principal,
        tenant: w.tenant,
        call: w.call,
        preparation: {
          tenant: w.tenant,
          call: w.call,
          operation: okOf(decodeToolOperationId('prepare-no-facilities'), 'operation'),
          adoption: RELEASE_ENVIRONMENT_ADOPTION,
          inputDigest: canonicalDigest(request),
          purpose: 'initial',
        },
        request,
      })
      expect(answer).toEqual({
        ok: { allowedBindings: [{ kind: 'host_machine' }], facilities: [], isolation: [] },
      })
      const files = w.request('Files')
      expect(
        await environment.input.plan.requirement({
          principal: w.principal,
          tenant: w.tenant,
          call: w.call,
          preparation: {
            tenant: w.tenant,
            call: w.call,
            operation: okOf(decodeToolOperationId('prepare-files'), 'operation'),
            adoption: RELEASE_ENVIRONMENT_ADOPTION,
            inputDigest: canonicalDigest(files),
            purpose: 'initial',
          },
          request: files,
        }),
      ).toMatchObject({ failure: { kind: 'unavailable' } })
    } finally {
      await w.close()
    }
  },
)

describe.each([
  ['a machine with a sandbox', { sandbox: true, permission: 'computed' }],
  ['a machine without one', { sandbox: false, permission: 'computed' }],
] as const)('a command for the computer itself that carries no release, on %s', (_, place) => {
  const placed = async (params: object) => {
    const w = await forwardWorld()
    try {
      const holder = toolRuntimeHolder(w.fixture.root)
      const environment = createReleaseEnvironment(holder, createReleaseToolIdentity(holder), {
        places: async () => succeed(place),
        checkArguments: w.checkArguments,
        workspaces: () => undefined,
        kinds: () => undefined,
        commitAttempts: 4,
        schemaProvider: () => ({}) as never,
      })
      const text = JSON.stringify(params)
      const request = {
        ...w.request('Shell'),
        command: 'execute',
        arguments: { original: text, effective: text, complete: true },
      }
      return await environment.input.plan.requirement({
        principal: w.principal,
        tenant: w.tenant,
        call: w.call,
        preparation: {
          tenant: w.tenant,
          call: w.call,
          operation: okOf(decodeToolOperationId('prepare-for-the-host'), 'operation'),
          adoption: RELEASE_ENVIRONMENT_ADOPTION,
          inputDigest: canonicalDigest(request),
          purpose: 'initial',
        },
        request,
      })
    } finally {
      await w.close()
    }
  }

  it('runs nowhere: what it was released for changed', async () => {
    expect(
      await placed({
        command: 'execute',
        intent: 'see',
        params: { script: 'true', outside: 'host' },
      }),
    ).toMatchObject({
      failure: {
        kind: 'invalid',
        field: 'environment',
        reason: expect.stringContaining('a setting changed since'),
      },
    })
  })

  it('whose arguments its tool refuses gets nothing to run anything with, and the tool says why', async () => {
    expect(
      await placed({ command: 'execute', intent: 'see', params: { outside: 'host' } }),
    ).toEqual({
      ok: { allowedBindings: [{ kind: 'host_machine' }], facilities: [], isolation: [] },
    })
  })
})

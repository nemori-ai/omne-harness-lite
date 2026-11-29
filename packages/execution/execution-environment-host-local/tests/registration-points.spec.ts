import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { list } from '@omne-harness/dynamis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { filesFacility } from '@omne-harness/execution-environment-contract'
import {
  EXECUTION_FACILITIES_POINT,
  EXECUTION_PROVIDERS_POINT,
  executionEnvironmentKey,
} from '@omne-harness/execution-environment-cordis-contract/cordis'
import { createHostFilesDomain } from '@omne-harness/execution-environment-host-local'
import {
  ExecutionEnvironmentRegistry,
  createHostFilesPlugin,
} from '@omne-harness/execution-environment-host-local/cordis'
import { testPorts } from './ports.ts'

const tenant = tenantCodec.parse(
  JSON.stringify({
    organization: 'org_0123456789abcdefghjkmnpqrs',
    account: 'acc_0123456789abcdefghjkmnpqrs',
  }),
)
const scope = decodeScopeRef({ ref: 'registration-points' })
if (!tenant.ok || !('ok' in scope)) throw new Error('identity fixture')
const tenantId = tenant.value
const scopeRef = scope.ok

const declaring = (name: string) => ({
  name,
  inject: { [executionEnvironmentKey]: { caller: 'provider' } },
  apply(ctx: Context) {
    ctx.executionEnvironment.registerFacility(filesFacility)
  },
})

async function tree() {
  const ctx = new Context()
  await testPorts(tenantId).load(ctx)
  await ctx.plugin(ExecutionEnvironmentRegistry)
  await ctx.plugin(createHostFilesPlugin(createHostFilesDomain()))
  const placement = async () => {
    const service = ctx.get(executionEnvironmentKey)
    const requirement = {
      allowedBindings: [{ kind: 'host_machine' as const }],
      facilities: ['files' as const],
      isolation: [],
    }
    const asked = { principal: 'test', tenant: tenantId }
    return (await service?.resolvePlacement(asked, { scope: scopeRef, requirement }))?.kind
  }
  return { ctx, placement }
}

describe('the points execution.facilities and execution.providers', () => {
  it('offers a facility two plugins declare by neither; withdrawing one, the other is offered', async () => {
    const { ctx, placement } = await tree()
    try {
      const first = await ctx.plugin(declaring('first'))
      expect(await placement()).toBe('placement')
      await ctx.plugin(declaring('second'))
      expect(await placement()).toBe('rejected')
      await first.dispose()
      expect(await placement()).toBe('placement')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('are closed: what a tenant puts there is out for the reason of the rules', async () => {
    const { ctx, placement } = await tree()
    try {
      await ctx.plugin({
        inject: ['dynamis'],
        apply(child: Context) {
          child.dynamis.put([
            {
              point: EXECUTION_FACILITIES_POINT,
              key: 'files',
              id: '',
              scope: ['tenant', 't1'],
              rank: 0,
              digest: 'd',
              item: filesFacility,
            },
            {
              point: EXECUTION_PROVIDERS_POINT,
              key: 'mine@1',
              id: '',
              scope: ['tenant', 't1'],
              rank: 0,
              digest: 'd',
              item: {},
            },
          ])
        },
      })
      for (const point of [EXECUTION_FACILITIES_POINT, EXECUTION_PROVIDERS_POINT]) {
        const read = list(ctx.dynamis.registry(), point, null, ['tenant', 't1'])
        expect(read.kind === 'read' ? read.filtered.map(({ reason }) => reason) : read).toEqual([
          'closed',
        ])
      }
      expect(await placement()).toBe('rejected')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})

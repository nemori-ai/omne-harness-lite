import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { executionEnvironmentKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import { createHostFilesDomain } from '@omne-harness/execution-environment-host-local'
import {
  ExecutionEnvironmentRegistry,
  createHostFilesPlugin,
} from '@omne-harness/execution-environment-host-local/cordis'
import { browserFacilityPlugin } from '../src/cordis.ts'
import { browserDevice, type HostBrowser } from '../src/index.ts'
import {
  acquisitionRef,
  originRef,
  type FacilityGuard,
  type ResourceLedger,
} from '@omne-harness/execution-environment-contract'
import { testPorts } from './support/ports.ts'

const browser: HostBrowser = {
  seat: { ask: async () => ({ kind: 'absent' }) },
  prerequisites: async () => 'satisfied',
}

async function world(offered?: HostBrowser) {
  const tenant = tenantCodec.parse(
    JSON.stringify({
      organization: 'org_0123456789abcdefghjkmnpqrs',
      account: 'acc_0123456789abcdefghjkmnpqrs',
    }),
  )
  const scope = decodeScopeRef({ ref: 'browser-cordis' })
  if (!tenant.ok || !('ok' in scope)) throw new Error('identity fixture')
  const ctx = new Context()
  await testPorts(tenant.value).load(ctx)
  await ctx.plugin(ExecutionEnvironmentRegistry)
  const plugin = createHostFilesPlugin(createHostFilesDomain())
  const host = await ctx.plugin({
    name: plugin.name,
    inject: plugin.inject,
    apply: (inner: Context) =>
      plugin.apply(inner, {}, offered === undefined ? {} : { devices: [browserDevice(offered)] }),
  })
  const service = ctx.get(executionEnvironmentKey)
  if (service === undefined) throw new Error('service missing')
  const placement = () =>
    service.resolvePlacement(
      { principal: 'test', tenant: tenant.value },
      {
        scope: scope.ok,
        requirement: {
          allowedBindings: [{ kind: 'host_machine' }],
          facilities: ['browser'],
          isolation: [],
        },
      },
    )
  return { ctx, host, placement, tenant: tenant.value, scope: scope.ok, service }
}

it('a placement that needs the browser resolves while the declaration is there and the host reaches a seat', async () => {
  const { ctx, host, placement } = await world(browser)
  try {
    expect(await placement()).toMatchObject({ kind: 'rejected', reason: 'missingFacility' })
    const declaration = await ctx.plugin(browserFacilityPlugin)
    expect(await placement()).toMatchObject({ kind: 'placement', provider: { name: 'host-files' } })
    await declaration.dispose()
    expect(await placement()).toMatchObject({ kind: 'rejected', reason: 'missingFacility' })
  } finally {
    await host.dispose()
  }
})

it('on a host without a seat the placement is unqualified, with the declaration there', async () => {
  const { ctx, host, placement } = await world()
  try {
    await ctx.plugin(browserFacilityPlugin)
    expect(await placement()).toMatchObject({ kind: 'rejected', reason: 'missingFacility' })
  } finally {
    await host.dispose()
  }
})

it('refuses a request of another tenant on the lease of one, and the seat is not asked', async () => {
  const asked: unknown[] = []
  const counting: HostBrowser = {
    seat: {
      ask: async (...call: Parameters<HostBrowser['seat']['ask']>) => {
        asked.push(call)
        return { kind: 'answered', answer: { kind: 'done', value: [] } }
      },
    },
    prerequisites: async () => 'satisfied',
  }
  const { ctx, host, placement, tenant, scope, service } = await world(counting)
  try {
    await ctx.plugin(browserFacilityPlugin)
    const placed = await placement()
    if (placed.kind !== 'placement') throw new Error(`no placement: ${JSON.stringify(placed)}`)
    const ledger: ResourceLedger = {
      closed: new AbortController().signal,
      plan: async () => 'recorded',
      permit: async () => 'confirmed',
      adopt: async () => 'confirmed',
      stopped: async () => 'recorded',
    }
    const allow: FacilityGuard<unknown> = { authorize: async () => 'authorized' }
    const acquired = await service.acquire(
      { principal: 'test', tenant },
      {
        acquisition: acquisitionRef('acq-browser'),
        origin: originRef('call-browser'),
        scope,
        placement: placed,
        ledger,
        guard: allow,
      },
    )
    if (acquired.kind !== 'acquired') throw new Error('expected a lease')
    const browser = acquired.lease.facility('browser')
    if (browser === undefined) throw new Error('expected the browser facility')
    const other = tenantCodec.parse(
      JSON.stringify({
        organization: 'org_0123456789abcdefghjkmnpqrs',
        account: 'acc_1agv4vfym4e07zx6k6nt7md0nr',
      }),
    )
    if (!other.ok) throw new Error('identity fixture')
    const request = (who: typeof tenant) => ({
      requestId: 'request-browser',
      access: { principal: 'test', tenant: who },
      origin: originRef('call-browser'),
      binding: { kind: 'host_machine' } as const,
    })
    expect(await browser.tabs({ ...request(other.value), close: null })).toMatchObject({
      kind: 'rejected',
      reason: 'notAuthorized',
    })
    expect(asked).toEqual([])
    expect(await browser.tabs({ ...request(tenant), close: null })).toMatchObject({ kind: 'done' })
    expect(asked).toHaveLength(1)
  } finally {
    await host.dispose()
  }
})

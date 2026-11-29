import { Context } from '@deepseek-ai/cordis'
import { list } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { succeed } from '@omne-harness/operation-result'
import type { ToolCallId, ToolWaitId } from '@omne-harness/tool-contract'
import type { ToolDecisionBridge } from '@omne-harness/tool-contract/provider'
import { toolCommandsKey } from '@omne-harness/tool-cordis-contract/cordis'
import { expect, it } from 'vitest'
import {
  TOOL_DECISION_ROUTES_POINT,
  declareDecisionRoutes,
  mountDecisionRoute,
  releaseToolDecisions,
} from '../../../src/rows/tool-runtime/decision-routes.ts'
import { fixtureTenant } from '../../entry/support.ts'

const WAIT = 'w1' as ToolWaitId
const ACCESS = {
  principal: 'driver',
  tenant: fixtureTenant('a'),
  call: 'c1' as ToolCallId,
  wait: WAIT,
}
const person = { owner: 'human', name: 'decision-wait' }
const report = { owner: 'dispatch', name: 'report-wait' }

function bridgeNamed(name: string): ToolDecisionBridge<unknown> {
  const inspect = () =>
    Promise.resolve(
      succeed({
        registration: { owner: name, record: 'r', revision: '1', digest: 'sha256:r' },
        decision: null,
      }),
    )
  return { inspect } as never
}

/** A tree with the point declared and no Tool commands. */
async function treeWithRoutes() {
  const ctx = new Context()
  await ctx.plugin(DynamisService)
  declareDecisionRoutes(ctx)
  return ctx
}

/** A tree whose Tool commands answer that the one wait of the call has this request contract. */
async function treeWaitingBy(contract: typeof person) {
  const ctx = await treeWithRoutes()
  const waits = [{ phase: 'open', intent: { kind: 'ask', wait: WAIT, schemas: { contract } } }]
  ctx.provide(toolCommandsKey)
  ctx.set(toolCommandsKey, {
    loadRecovery: () => Promise.resolve(succeed({ waits, tasks: [] })),
  } as never)
  return ctx
}

const ownerOf = async (ctx: Context) => {
  const answer = await releaseToolDecisions(ctx).inspect(ACCESS)
  return 'ok' in answer ? answer.ok.registration.owner : answer.failure
}

it('sends a wait to the bridge mounted for its contract, among the bridges of several owners', async () => {
  const ctx = await treeWaitingBy(report)
  mountDecisionRoute(ctx, { contract: person, bridge: () => bridgeNamed('person') })
  mountDecisionRoute(ctx, { contract: report, bridge: () => bridgeNamed('report') })
  expect(await ownerOf(ctx)).toBe('report')
  expect(await ownerOf(await treeWaitingBy(person))).toMatchObject({ kind: 'unavailable' })
})

it('withdraws only the route of the scope that is disposed, and the bridge built before sees it', async () => {
  const ctx = await treeWaitingBy(report)
  const decisions = releaseToolDecisions(ctx)
  mountDecisionRoute(ctx, { contract: person, bridge: () => bridgeNamed('person') })
  const scope = ctx.plugin(inner => {
    mountDecisionRoute(inner, { contract: report, bridge: () => bridgeNamed('report') })
  })
  await scope
  expect(await decisions.inspect(ACCESS)).toMatchObject({
    ok: { registration: { owner: 'report' } },
  })
  await scope.dispose()
  expect(await decisions.inspect(ACCESS)).toMatchObject({
    failure: { kind: 'unavailable', dependency: 'tool-decisions' },
  })
  const withPerson = await treeWaitingBy(person)
  mountDecisionRoute(withPerson, { contract: person, bridge: () => bridgeNamed('person') })
  expect(await ownerOf(withPerson)).toBe('person')
})

it('answers that the basis is unavailable while the tree has no Tool commands', async () => {
  const ctx = await treeWithRoutes()
  mountDecisionRoute(ctx, { contract: report, bridge: () => bridgeNamed('report') })
  expect(await ownerOf(ctx)).toEqual({
    kind: 'unavailable',
    dependency: 'tool-decisions',
    diagnostic: 'tool commands are absent',
  })
})

const mounting = (name: string, contract: typeof person, owner: string) => ({
  name,
  apply: (inner: Context) =>
    mountDecisionRoute(inner, { contract, bridge: () => bridgeNamed(owner) }),
})

it('holds two routes of one wait contract and sends to neither, whatever came first; withdrawing one, the other counts', async () => {
  const ctx = await treeWaitingBy(report)
  const first = await ctx.plugin(mounting('first', report, 'first'))
  await ctx.plugin(mounting('second', report, 'second'))
  expect(await ownerOf(ctx)).toEqual({
    kind: 'unavailable',
    dependency: 'tool-decisions',
    diagnostic: 'no decision bridge is mounted for the wait contract dispatch/report-wait',
  })
  await first.dispose()
  expect(await ownerOf(ctx)).toBe('second')
})

it('is closed: a route a tenant puts carries no decision', async () => {
  const ctx = await treeWaitingBy(report)
  await ctx.plugin({
    name: 'plugin of t1',
    inject: ['dynamis'],
    apply(inner: Context) {
      const item = { contract: report, bridge: () => bridgeNamed('tenant') }
      inner.dynamis.put(by => [
        {
          point: TOOL_DECISION_ROUTES_POINT,
          key: 'dispatch/report-wait',
          id: '',
          scope: ['tenant', 't1'],
          rank: 0,
          digest: `report@${by.fiber}`,
          item,
        },
      ])
    },
  })
  expect(await ownerOf(ctx)).toMatchObject({ kind: 'unavailable' })
  const asTenant = list(ctx.dynamis.registry(), TOOL_DECISION_ROUTES_POINT, null, ['tenant', 't1'])
  const reasons = asTenant.kind === 'read' ? asTenant.filtered.map(out => out.reason) : asTenant
  expect(reasons).toEqual(['closed'])
})

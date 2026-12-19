import type { Context } from '@deepseek-ai/cordis'
import { declare, deployment, list, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { fail } from '@omne-harness/operation-result'
import { routeToolDecisions, type ToolDecisionRoute } from '@omne-harness/tool'
import type { ToolDecisionBridge } from '@omne-harness/tool-contract/provider'
import { toolCommandsKey } from '@omne-harness/tool-cordis-contract/cordis'

type Route = ToolDecisionRoute<unknown>

export const TOOL_DECISION_ROUTES_POINT = 'tool.decision-routes'

const DECISION_ROUTE_EXAMPLE = [
  'The deployment puts one, it is not published:',
  '{ point: "tool.decision-routes", key: "<wait contract>", item: { contract, bridge } }',
].join('\n')

const decisionRoutesContract: Contract = Object.freeze({
  name: TOOL_DECISION_ROUTES_POINT,
  title: '工具等待的决定路由',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the request contract of the wait, <owner>/<name>',
  gives: 'one call of the decision bridge: the principal, the tenant, the call and the wait',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ contract: 'object', bridge: 'function' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one way a decision on a waiting tool call is carried',
      fields: Object.freeze({
        contract: Object.freeze({
          shape: Object.freeze({ kind: 'json' }),
          says: 'which waits this route answers',
        }),
        bridge: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'decision', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'carries one decision to the waiting call',
        }),
      }),
    } as const),
  }),
  trial:
    'It is put by the deployment; a tool call that waits on this contract is settled through it.',
  example: DECISION_ROUTE_EXAMPLE,
  resolve: 'conflict',
  binding: 'run',
  onError: 'a wait contract with two routes has none: a decision on its waits answers unavailable',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  scopes: Object.freeze({
    only: 'deployment',
    why: 'judges-or-records',
    note: 'A route carries the decision whether a waiting call may go on; a tenant cannot put one.',
  }),
  summary:
    'The decision bridges of the waits of Tool, one per request contract. Read for the whole deployment.',
})

/** Declares the point the routes are put at, for as long as the scope lives. */
export function declareDecisionRoutes(ctx: Context): void {
  ;(ctx.get(dynamisKey) as DynamisService).put([declare(decisionRoutesContract)])
}

/** Puts the bridge of one wait contract for as long as the scope lives. Its disposal withdraws this route only. */
export function mountDecisionRoute(ctx: Context, route: Route): void {
  const key = `${route.contract.owner}/${route.contract.name}`
  ;(ctx.get(dynamisKey) as DynamisService).put(by => [
    {
      point: TOOL_DECISION_ROUTES_POINT,
      key,
      id: '',
      scope: deployment,
      rank: 0,
      digest: `${key}@${by.fiber}#${by.generation}`,
      item: route,
    },
  ])
}

function routesIn(ctx: Context): readonly Route[] {
  const tree = ctx.get(dynamisKey) as DynamisService | undefined
  const listing = tree && list<Route>(tree.registry(), TOOL_DECISION_ROUTES_POINT, null, deployment)
  return listing?.kind === 'read' ? listing.items.map(({ entry }) => entry.item) : []
}

/** The decision bridge the release hands to Tool: each wait goes to the bridge put for its contract now. */
export function releaseToolDecisions(ctx: Context): ToolDecisionBridge<unknown> {
  const root = ctx.root
  return routeToolDecisions({
    recoveryOf: async access => {
      const commands = root.get(toolCommandsKey)
      if (commands !== undefined) return commands.loadRecovery(access)
      return fail({
        kind: 'unavailable',
        dependency: 'tool-decisions',
        diagnostic: 'tool commands are absent',
      })
    },
    routes: () => routesIn(root),
  })
}

import { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import { deployment, type Entry } from '@omne-harness/dynamis'
import { DynamisService, dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { imPointsPlugin, providersFor } from '@omne-harness/im-cordis-contract/cordis'
import { IM_PROVIDERS_POINT } from '@omne-harness/im-cordis-contract'
import { expect, it } from 'vitest'

const entry = (key: string, scope: Entry<unknown>['scope'], digest = key): Entry<unknown> => ({
  point: IM_PROVIDERS_POINT,
  key,
  id: '',
  scope,
  rank: 0,
  digest,
  item: { about: {}, send: async () => ({ kind: 'unknown' }) },
  ...(scope.length === 0 ? { lock: true } : {}),
})

it('a tenant has the platforms of the deployment and its own, and is told which is which', async () => {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(imPointsPlugin)
  const tree = root.get(dynamisKey) as DynamisService
  const mine = scopeOfLayer('tenant', 't')
  tree.put([entry('slack', deployment), entry('chat', mine)])
  const has = (tenant: string) =>
    providersFor(tree.registry(), tenant).map(({ platform, ofDeployment }) => [
      platform,
      ofDeployment,
    ])
  expect(has('t').toSorted()).toEqual([
    ['chat', false],
    ['slack', true],
  ])
  expect(has('other')).toEqual([['slack', true]])

  // What a tenant puts under the name of one of the deployment does not take its place.
  tree.put([entry('slack', mine, 'another')])
  expect(has('t')).toContainEqual(['slack', true])
  expect(has('t')).not.toContainEqual(['slack', false])

  const second = root.plugin({
    name: 'another plugin',
    inject: [dynamisKey],
    apply(ctx: Context) {
      ;(ctx.get(dynamisKey) as DynamisService).put([entry('chat', mine, 'a second one')])
    },
  })
  await second.await()
  expect(has('t')).toEqual([['slack', true]])
  await second.dispose()
  expect(has('t')).toHaveLength(2)
})

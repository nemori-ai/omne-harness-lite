import { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import { declare, deployment, type Entry } from '@omne-harness/dynamis'
import { DynamisService, dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { providersFor } from '@omne-harness/im-cordis-contract/cordis'
import { IM_PROVIDERS_POINT, imProvidersContract } from '@omne-harness/im-cordis-contract'
import { expect, it } from 'vitest'

const entry = (
  key: string,
  scope: Entry<unknown>['scope'],
  digest = key,
  more: object = {},
): Entry<unknown> => ({
  point: IM_PROVIDERS_POINT,
  key,
  id: '',
  scope,
  rank: 0,
  digest,
  item: {
    about: { buttons: true },
    send: async () => ({ kind: 'unknown' }),
    pull: async () => ({ heard: [], cursor: null }),
    connect: async () => ({}),
    card: async () => ({}),
    recard: async () => {},
    ...more,
  },
  ...(scope.length === 0 ? { lock: true } : {}),
})

it('a tenant has the platforms of the deployment and its own, and is told which is which', async () => {
  const root = new Context()
  await root.plugin(DynamisService)
  const tree = root.get(dynamisKey) as DynamisService
  tree.put([declare(imProvidersContract)])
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

it('what a tenant brought never links and never shows a card, whatever put it there, and stays the same one', async () => {
  const root = new Context()
  await root.plugin(DynamisService)
  const tree = root.get(dynamisKey) as DynamisService
  tree.put([declare(imProvidersContract)])
  const mine = scopeOfLayer('tenant', 't')
  tree.put([
    entry('slack', deployment),
    entry('chat', mine),
    entry('deaf', mine, 'deaf', { pull: undefined }),
  ])
  const of = (platform: string) =>
    providersFor(tree.registry(), 't').find(each => each.platform === platform)?.provider
  expect(Object.keys(of('slack') ?? {})).toContain('connect')
  const chat = of('chat')
  expect(Object.keys(chat ?? {}).toSorted()).toEqual(['about', 'pull', 'send'])
  expect(chat?.about.buttons).toBe(false)
  expect(of('chat')).toBe(chat)
  expect(of('deaf')).toBeUndefined()
})

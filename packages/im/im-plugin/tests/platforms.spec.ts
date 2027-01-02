import { Context } from '@deepseek-ai/cordis'
import { createChangeFeed } from '@omne-harness/access-cordis-contract'
import { scopeOfLayer } from '@omne-harness/assets'
import { declare } from '@omne-harness/dynamis'
import { DynamisService, dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { IM_PROVIDERS_POINT, imProvidersContract } from '@omne-harness/im-cordis-contract'
import { expect, it } from 'vitest'
import { seenOn } from '../src/platforms.ts'

it('whoever looks at the page hears of what changed, and of a platform of theirs that came or went, until they look away', async () => {
  const root = new Context()
  await root.plugin(DynamisService)
  ;(root.get(dynamisKey) as DynamisService).put([declare(imProvidersContract)])
  const brings = (key: string, tenant: string) =>
    root.plugin({
      name: `brings ${key}`,
      inject: [dynamisKey],
      apply(ctx: Context) {
        const nothing = async () => ({})
        const item = { about: { buttons: false }, pull: nothing, send: nothing }
        const scope = scopeOfLayer('tenant', tenant)
        const entry = { point: IM_PROVIDERS_POINT, key, id: '', rank: 0, scope, digest: key, item }
        ;(ctx.get(dynamisKey) as DynamisService).put([entry])
      },
    })
  const settles = () => new Promise(resolve => setTimeout(resolve, 20))
  const changes = createChangeFeed()
  let told = 0
  const listener = { changed: () => void (told += 1), closed: () => {} }
  const looksAway = seenOn(root, changes).subscribe('t', 'im', listener)
  changes.changed('t', 'im')
  expect(told).toBe(1)
  await brings('theirs', 'other').await()
  await settles()
  expect(told).toBe(1)
  const chat = brings('chat', 't')
  await chat.await()
  await settles()
  expect(told).toBe(2)
  await chat.dispose()
  await settles()
  expect(told).toBe(3)
  looksAway()
  await brings('late', 't').await()
  await settles()
  changes.changed('t', 'im')
  expect(told).toBe(3)
})

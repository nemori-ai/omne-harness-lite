import type { MentionAt, MentionGiven } from '@omne-harness/session-cordis-contract/cordis'
import { workspaceMentionSource, type MentionPorts } from '@omne-harness/workspace-mention-source'
import { expect, it } from 'vitest'
import { files, given, identity, root, world, type Instance } from './fixtures.ts'

const SHOP = root(1, 'shop')
const APP = root(2, 'app', { directory: '/home/shop/packages/app' })
const instances = (): Record<string, Instance> => ({
  'i-shop': {
    files: {
      ...files('src/cart.ts', 'packages/app/a.ts', 'top.ts'),
      'src/current': { kind: 'link' },
      '.git/config': { kind: 'file', version: 'v' },
      'big.bin': { kind: 'file' },
    },
  },
  'i-app': { files: files('a.ts', 'cart.ts') },
})
const locating =
  (as: MentionGiven, over: Partial<MentionPorts<unknown>> = {}, held = instances()) =>
  (at: MentionAt) =>
    workspaceMentionSource({ ...world(held), ...over }).locate!(as, at)

it('tells what is at a path, in the deepest root it is in, with its version', async () => {
  const locate = locating(given([SHOP, APP]))
  expect(await locate({ path: '/home/shop/packages/app/a.ts' })).toMatchObject({
    identity: identity(2, 'app', 'a.ts'),
    version: 'v-a.ts',
    shown: '@a.ts',
  })
  expect(await locate({ path: '/home/shop/src/cart.ts' })).toMatchObject({
    shown: '@shop/cart.ts',
  })
  expect(await locate({ path: '/home/shop/top.ts' })).toMatchObject({ shown: '@top.ts' })
  expect(await locate({ path: '/home/shop/src' })).toMatchObject({ opens: true, version: null })
  expect(await locate({ path: '/home/shop/packages/app' })).toMatchObject({
    identity: identity(2, 'app'),
    kind: '工作区',
  })
})

it('tells it by the name a source gave it too', async () => {
  const locate = locating(given([SHOP]))
  const [byPath, byName] = [
    await locate({ path: '/home/shop/src/cart.ts' }),
    await locate({ identity: identity(1, 'shop', 'src/cart.ts') }),
  ]
  expect(byName).toEqual(byPath)
  expect(byName).toMatchObject({ version: 'v-src/cart.ts', shown: '@cart.ts', directory: 'src' })
})

it.each<readonly [string, MentionAt]>([
  ['beside the workspace', { path: '/home/shop-old/src/cart.ts' }],
  ['that is not there', { path: '/home/shop/none.ts' }],
  ['above the workspace', { path: '/home/shop/../x' }],
  ['of git itself', { path: '/home/shop/.git/config' }],
  ['of a workspace that is not attached', { identity: identity(3, 'blog', 'a.ts') }],
  ['with a name it does not know', { identity: 'cart.ts' }],
])('one %s is none, whatever the reason', async (_what, at) => {
  expect(await locating(given([SHOP]))(at)).toBeNull()
})

it('one that may not be read is told as one that is not there', async () => {
  const at = { path: '/home/shop/src/cart.ts' }
  for (const refused of [{ kind: 'not-permitted' }, { kind: 'refused', reason: 'no-access' }]) {
    const held = { 'i-shop': { files: {}, refused } }
    expect(await locating(given([SHOP]), {}, held)(at)).toBeNull()
  }
})

it('one that cannot be told of now is not told as none', async () => {
  const held = { 'i-shop': { files: {}, refused: { kind: 'unavailable', diagnostic: 'x' } } }
  const locate = locating(given([SHOP]), {}, held)
  await expect(locate({ path: '/home/shop/src/cart.ts' })).rejects.toThrow()
  await expect(locating(given([SHOP]))({ path: '/home/shop/big.bin' })).rejects.toThrow()
})

it('goes past the links on the way to it, and not past one it is itself', async () => {
  const canonical = async (path: string) =>
    ({ '/tmp/s': '/home/shop', '/tmp/s/src': '/home/shop/src', '/tmp': '/tmp' })[path] ?? null
  const locate = locating(given([SHOP]), { canonical })
  expect(await locate({ path: '/tmp/s/src/cart.ts' })).toMatchObject({ name: 'cart.ts' })
  expect(await locate({ path: '/tmp/s/src/current' })).toMatchObject({ isLink: true })
  expect(await locate({ path: '/tmp/s' })).toMatchObject({ identity: identity(1, 'shop') })
  expect(await locate({ path: '/nowhere/a.ts' })).toBeNull()
})

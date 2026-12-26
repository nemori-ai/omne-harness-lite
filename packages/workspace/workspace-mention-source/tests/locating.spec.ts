import type { MentionAt, MentionGiven } from '@omne-harness/session-cordis-contract/cordis'
import { workspaceMentionSource, type MentionPorts } from '@omne-harness/workspace-mention-source'
import { STILL_CHANGING } from '@omne-harness/workspace-contract'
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
  expect(await locate({ identity: identity(1, 'shop', 'packages/app/a.ts') })).toMatchObject({
    identity: identity(2, 'app', 'a.ts'),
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

it('a session that may not read files now is told of none, and of its workspaces', async () => {
  const locate = locating(given([SHOP]), { mayRead: async () => false })
  for (const path of ['src/cart.ts', 'src', 'none.ts'])
    expect(await locate({ path: `/home/shop/${path}` })).toBeNull()
  expect(await locate({ path: '/home/shop' })).toMatchObject({ kind: '工作区' })
  const untold = locating(given([SHOP]), { mayRead: async () => 'unavailable' })
  await expect(untold({ path: '/home/shop/none.ts' })).rejects.toThrow()
})

it('one that cannot be told of now is not told as none', async () => {
  const held = { 'i-shop': { files: {}, refused: { kind: 'unavailable', diagnostic: 'x' } } }
  const locate = locating(given([SHOP]), {}, held)
  await expect(locate({ path: '/home/shop/src/cart.ts' })).rejects.toThrow()
  await expect(locating(given([SHOP]))({ path: '/home/shop/big.bin' })).rejects.toThrow()
})

it('goes by the name a workspace was added under, and looks at nothing outside the workspaces', async () => {
  const asked: string[] = []
  const addressOf: MentionPorts<unknown>['addressOf'] = async (_access, { instance }) =>
    instance === 'i-shop' ? '/tmp/s' : null
  const ports = world(instances())
  const held = ports.files()!
  const locate = (at: MentionAt) =>
    workspaceMentionSource({
      ...ports,
      addressOf,
      files: () => ({
        ...held,
        look: (access, place) => {
          asked.push(place.path)
          return held.look(access, place)
        },
      }),
    }).locate!(given([SHOP, APP]), at)
  expect(await locate({ path: '/tmp/s/src/cart.ts' })).toMatchObject({ name: 'cart.ts' })
  expect(await locate({ path: '/tmp/s/src/current' })).toMatchObject({ isLink: true })
  expect(await locate({ path: '/tmp/s' })).toMatchObject({ identity: identity(1, 'shop') })
  expect(await locate({ path: '/tmp/s/packages/app/a.ts' })).toMatchObject({
    identity: identity(2, 'app', 'a.ts'),
  })
  asked.length = 0
  for (const path of ['/nowhere/a.ts', '/tmp/s-old/a.ts', '/tmp', '/'])
    expect(await locate({ path })).toBeNull()
  expect(asked).toEqual([])
})

it.runIf(process.platform === 'darwin')(
  'takes the two names macOS has for its temporary places as one',
  async () => {
    const shop = root(1, 'shop', { directory: '/private/tmp/shop' })
    expect(await locating(given([shop]))({ path: '/tmp/shop/top.ts' })).toMatchObject({
      name: 'top.ts',
    })
  },
)

it('waits for no other workspace to be read: until that is known the name of its own is written', async () => {
  const ports = world(instances())
  const names = ports.names()!
  const never = () => new Promise<never>(() => {})
  const locate = (known: (typeof names)['known']) =>
    workspaceMentionSource({
      ...ports,
      names: () => ({ ...names, find: never, known }),
    }).locate!(given([SHOP, APP]), { path: '/home/shop/top.ts' })
  expect(await locate(names.known)).toMatchObject({ shown: '@top.ts' })
  expect(await locate(async () => ({ kind: 'read', value: null }))).toMatchObject({
    shown: '@shop/top.ts',
  })
})

it('one that is written to all the time, or too long to read, has no version; one with another name is none', async () => {
  const held = instances()
  held['i-shop']!.files['film.mp4'] = { kind: 'file', bytes: 80 * 1024 ** 2 }
  held['i-shop']!.files['twice.mp4'] = { kind: 'file', bytes: 80 * 1024 ** 2, isBarred: true }
  const ports = world(held)
  const files = ports.files()!
  const read = async () => ({ kind: 'unavailable', diagnostic: STILL_CHANGING }) as const
  const locate = (path: string) =>
    workspaceMentionSource({ ...ports, files: () => ({ ...files, read }) }).locate!(given([SHOP]), {
      path,
    })
  expect(await locate('/home/shop/big.bin')).toMatchObject({ name: 'big.bin', version: null })
  expect(await locate('/home/shop/film.mp4')).toMatchObject({ name: 'film.mp4', version: null })
  expect(await locate('/home/shop/twice.mp4')).toBeNull()
})

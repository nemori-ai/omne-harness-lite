import { describe, expect, it } from 'vitest'
import type { Answer, ClaimedInstance } from '@omne-harness/workspace-contract'
import { fakeAccess } from '@omne-harness/workspace/testing'
import { op, world } from './world.ts'

const [ALICE, BOB] = [fakeAccess(1), fakeAccess(2)]

const put = (w: ReturnType<typeof world>, address: string, resource = address) =>
  w.things.put(address, { kinds: ['plain', 'versioned'], resource })
const claim = (w: ReturnType<typeof world>, address: string, name = address, who = ALICE) =>
  w.instances.claim(who, { operation: op(`c${name}`), address, register: true })
const valueOf = (answer: Answer<ClaimedInstance>): ClaimedInstance => {
  if (answer.kind !== 'done') throw new Error(JSON.stringify(answer))
  return answer.value
}
const workspacesOf = async (w: ReturnType<typeof world>) => {
  const read = await w.catalog.list(ALICE)
  return read.kind === 'read' ? read.value.length : read
}

describe('a directory a person points at is taken as an instance they can work in', () => {
  it('makes a workspace for a directory nobody holds, and answers that one from then on', async () => {
    const w = world()
    put(w, '/shop')
    const made = await claim(w, '/shop')
    expect(made).toMatchObject({ kind: 'done', changed: true, value: { by: 'registered' } })
    const { workspace, instance } = valueOf(made)
    const known = {
      kind: 'done',
      changed: false,
      value: { workspace, instance, by: 'known' },
    }
    expect(await claim(w, '/shop')).toEqual(known)
    expect(await claim(w, '/shop', 'another-time')).toEqual(known)
    expect(await workspacesOf(w)).toBe(1)
  })

  it('adds a directory to the one workspace it is another copy of', async () => {
    const w = world()
    for (const address of ['/a', '/b']) put(w, address, 'repo')
    put(w, '/other')
    const first = valueOf(await claim(w, '/a'))
    await claim(w, '/other')
    const second = await claim(w, '/b')
    expect(second).toMatchObject({
      kind: 'done',
      changed: true,
      value: { workspace: first.workspace, by: 'associated' },
    })
    expect(valueOf(second).instance).not.toBe(first.instance)
    expect(await workspacesOf(w)).toBe(2)
  })

  it('makes a workspace of its own when two could take it, and when the only one that could holds nothing now', async () => {
    const w = world()
    for (const address of ['/a', '/b', '/c']) put(w, address, 'repo')
    for (const address of ['/a', '/b'])
      await w.governance.register(ALICE, { operation: op(`r${address}`), address })
    expect(valueOf(await claim(w, '/c')).by).toBe('registered')

    const left = world()
    put(left, '/gone')
    put(left, '/new')
    const { workspace, instance } = valueOf(await claim(left, '/gone'))
    await left.instances.dissociate(ALICE, { operation: op('d'), workspace, instance })
    const made = valueOf(await claim(left, '/new'))
    expect(made.by).toBe('registered')
    expect(made.workspace).not.toEqual(workspace)
  })

  it('for a caller that may not register, answers an instance and takes another copy the same way, and leaves the rest to who may', async () => {
    const w = world()
    for (const address of ['/a', '/b']) put(w, address, 'repo')
    put(w, '/shop')
    const first = valueOf(await claim(w, '/a'))
    const only = (address: string) =>
      w.instances.claim(ALICE, { operation: op(`o${address}`), address, register: false })
    expect(await only('/a')).toMatchObject({
      kind: 'done',
      changed: false,
      value: { ...first, by: 'known' },
    })
    expect(await only('/b')).toMatchObject({
      kind: 'done',
      changed: true,
      value: { workspace: first.workspace, by: 'associated' },
    })
    expect(await only('/shop')).toEqual({ kind: 'not-performed', reason: 'not-registered' })
    expect(await only('/nowhere')).toEqual(await claim(w, '/nowhere'))
    expect(await workspacesOf(w)).toBe(1)
  })

  it('takes it into the preferred one when several could, and into the only one that could when the preferred cannot', async () => {
    const w = world()
    for (const address of ['/a', '/b', '/c', '/d']) put(w, address, 'repo')
    for (const address of ['/shop', '/shop-copy']) put(w, address, 'shop')
    const own = async (address: string) => {
      const made = await w.governance.register(ALICE, { operation: op(`r${address}`), address })
      if (made.kind !== 'done') throw new Error(JSON.stringify(made))
      return made.value.workspace
    }
    const [a, b, shop] = [await own('/a'), await own('/b'), await own('/shop')]
    const asked = (address: string, prefer: typeof a, register = false) =>
      w.instances.claim(ALICE, { operation: op(`p${address}`), address, register, prefer })
    expect(valueOf(await asked('/c', b))).toMatchObject({ workspace: b, by: 'associated' })
    expect(valueOf(await asked('/d', a, true))).toMatchObject({ workspace: a, by: 'associated' })
    expect(valueOf(await asked('/shop-copy', a))).toMatchObject({
      workspace: shop,
      by: 'associated',
    })
    put(w, '/e', 'repo')
    expect(await asked('/e', shop)).toEqual({ kind: 'not-performed', reason: 'not-registered' })
    expect(await w.instances.locate(ALICE, '/e')).toEqual({ kind: 'none' })
    expect(valueOf(await asked('/b', a))).toMatchObject({ workspace: b, by: 'known' })
    expect(await workspacesOf(w)).toBe(3)
  })

  it('does not say whose a directory is that another tenant holds', async () => {
    const w = world()
    put(w, '/shop')
    await claim(w, '/shop')
    const refused = await claim(w, '/shop', 'bob', BOB)
    expect(refused).toMatchObject({ kind: 'not-performed', reason: 'occupied' })
  })

  it('makes nothing when it cannot tell whose the directory is, or that it is one at all', async () => {
    const w = world()
    put(w, '/a')
    put(w, '/b')
    await claim(w, '/a')
    const { store } = w
    const state = store.state.bind(store)
    Object.assign(store, { state: async () => ({ kind: 'unavailable' }) })
    expect(await claim(w, '/b')).toEqual({ kind: 'unavailable', diagnostic: 'store' })
    Object.assign(store, { state })
    expect(await workspacesOf(w)).toBe(1)
    for (const address of ['', '/nowhere'])
      expect(await claim(w, address, 'x')).toMatchObject({ kind: 'not-performed' })
    expect(await workspacesOf(w)).toBe(1)
  })

  it('leaves out a workspace whose type is not there: it cannot say the directory is its own', async () => {
    const w = world()
    put(w, '/a', 'repo')
    await claim(w, '/a')
    w.withdrawVersioned()
    put(w, '/b', 'repo')
    expect(valueOf(await claim(w, '/b')).by).toBe('registered')
  })
})

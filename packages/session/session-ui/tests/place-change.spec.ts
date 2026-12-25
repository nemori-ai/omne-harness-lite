import { describe, expect, it, vi } from 'vitest'
import { attachedHere, attachedWorld, placed } from './fixtures/attached-world.ts'
import { PlaceChanges, type PlaceTarget } from '../src/model/place-change.ts'
import { nameOf, PlaceMemory } from '../src/model/place-memory.ts'
import { WorkspaceSelectionStore, type ClaimedDirectory } from '../src/model/workspace-selection.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const HERE = { tenant: TENANT, session: 'ses_a' }
const NEW = { tenant: TENANT, session: null }
const blog = { kind: 'workspace', workspace: 'wsp_blog', instance: 'wsi_blog' } as const
const shop = { kind: 'workspace', workspace: 'wsp_shop', instance: 'wsi_shop' } as const
const toShop: PlaceTarget = { kind: 'place', resource: shop, name: 'shop' }
const toDirectory: PlaceTarget = { kind: 'directory', directory: '/srv/shop' }
const DONE = { outcome: 'succeeded', body: { controlId: 'c', directory: null } }
const claimed = (registered: boolean): ClaimedDirectory => ({
  kind: 'claimed',
  workspace: shop.workspace,
  instance: shop.instance,
  label: 'shop',
  registered,
})

/** A session at the blog; a change that succeeds moves it, and any other answer leaves it. */
async function world(answers: readonly object[], claims: readonly ClaimedDirectory[] = []) {
  let at: object | null = blog
  let emptied = false
  let isAway = false
  const select = vi.fn(async ({ resource }: { resource: object | null }) => {
    const answer = answers[select.mock.calls.length - 1] ?? DONE
    if ('outcome' in answer && answer.outcome === 'succeeded') at = resource
    return answer
  })
  const client = {
    'read-resource-selection': async () =>
      isAway
        ? { outcome: 'unavailable' }
        : {
            outcome: 'succeeded',
            body: { resource: at, ...(emptied ? { emptied } : {}), reason: null, revision: '1' },
          },
    'select-resource': select,
  }
  const store = new WorkspaceSelectionStore(client as never)
  const claim = vi.fn(
    async (_tenant: string, _directory: string, _request: string) =>
      claims[claim.mock.calls.length - 1] ?? claimed(false),
  )
  store.attach({ list: async () => ({ kind: 'listed', choices: [] }), claim })
  const memory = new PlaceMemory()
  let id = 0
  const moved = vi.fn()
  const changes = new PlaceChanges(store, memory, moved, () => `request-${String((id += 1))}`)
  store.subscribe(HERE.tenant, HERE.session, () => changes.settle(HERE))
  await store.load(HERE.tenant, HERE.session)
  const last = () => {
    const place = memory.read(TENANT).last
    return place === null ? null : nameOf(place)
  }
  const move = (to: object | null, gone = false) => {
    at = to
    emptied = gone
  }
  const away = (is: boolean) => void (isAway = is)
  return { store, memory, changes, select, claim, last, move, moved, away }
}

describe('changing where a session works', () => {
  it('sends what was shown with the change; done, it is the last place used and nothing is said', async () => {
    const { changes, select, last, moved } = await world([])
    const going = changes.pick(HERE, toShop)
    expect(changes.read(HERE)).toMatchObject({ kind: 'going', name: 'shop' })
    expect(await changes.pick(HERE, toShop)).toBe(false)
    expect(await going).toBe(true)
    expect(select.mock.calls).toEqual([
      [
        {
          tenant: expect.anything(),
          session: 'ses_a',
          controlId: 'request-1',
          resource: shop,
          seen: { resource: blog, emptied: false },
        },
      ],
    ])
    expect(changes.read(HERE)).toEqual({ kind: 'idle' })
    expect(last()).toBe('shop')
    expect(moved.mock.calls).toEqual([[TENANT]])
  })

  it.each([
    [{ outcome: 'conflict', body: {} }, '刚才别处改过，再看一眼', 'neutral'],
    [
      { outcome: 'invalid', body: { reason: 'instance-unavailable' } },
      '没有换：这个实例现在用不了',
    ],
    [{ outcome: 'archived', body: {} }, '没有换：会话已归档'],
    [{ outcome: 'frozen', body: {} }, '没有换：会话已冻结'],
    [{ outcome: 'unavailable' }, '没有换：连不上服务'],
    [{ outcome: 'denied' }, '没有换：没有权限，或登录已失效'],
  ])(
    '%j changes nothing and says so until it is dismissed',
    async (answer, text, tone = 'danger') => {
      const { changes, last } = await world([answer])
      expect(await changes.pick(HERE, toShop)).toBe(false)
      expect(changes.read(HERE)).toMatchObject({ kind: 'told', text, tone, again: null })
      expect(last()).toBeNull()
      changes.dismiss(HERE)
      expect(changes.read(HERE)).toEqual({ kind: 'idle' })
    },
  )

  it.each([{ outcome: 'unknown' }, { outcome: 'uncertain' }])(
    'after %j it does not say done or not done, until the session is seen to stand there',
    async answer => {
      const { store, changes, last, move, moved } = await world([answer])
      expect(await changes.pick(HERE, toShop)).toBe(false)
      const told = changes.read(HERE)
      expect(told).toMatchObject({
        text: '不知道换成没有，以现在显示的为准',
        tone: 'unknown',
        again: { label: '再查一次' },
      })
      changes.tidy(HERE)
      expect(changes.read(HERE)).toBe(told)
      if (told.kind === 'told') told.again?.run()
      await vi.waitFor(() =>
        expect(changes.read(HERE)).toMatchObject({ text: '没有换成', tone: 'danger', again: null }),
      )
      expect(moved).not.toHaveBeenCalled()
      move(shop)
      await store.load(HERE.tenant, HERE.session)
      expect(changes.read(HERE)).toEqual({ kind: 'idle' })
      expect(last()).toBe('shop')
      expect(moved.mock.calls).toEqual([[TENANT]])
    },
  )

  it.each(['before', 'after'])(
    'not known, it can be closed %s asking what came of it, and stays closed',
    async when => {
      const { store, changes } = await world([{ outcome: 'unknown' }])
      await changes.pick(HERE, toShop)
      const told = changes.read(HERE)
      if (when === 'after' && told.kind === 'told') {
        told.again?.run()
        await vi.waitFor(() => expect(changes.read(HERE)).not.toBe(told))
      }
      changes.dismiss(HERE)
      expect(changes.read(HERE)).toEqual({ kind: 'idle' })
      await store.load(HERE.tenant, HERE.session)
      expect(changes.read(HERE)).toEqual({ kind: 'idle' })
    },
  )

  it('asked what came of it while the session cannot be read, it still does not know, and says so', async () => {
    const { changes, away } = await world([{ outcome: 'unknown' }])
    await changes.pick(HERE, toShop)
    away(true)
    const told = changes.read(HERE)
    if (told.kind === 'told') told.again?.run()
    await vi.waitFor(() =>
      expect(changes.read(HERE)).toMatchObject({
        text: '不知道换成没有，现在也读不出来',
        tone: 'unknown',
        again: { label: '再查一次' },
      }),
    )
  })

  it('all taken away is not the choice of working without a workspace that nobody knew the end of', async () => {
    const { store, changes, move } = await world([{ outcome: 'unknown' }])
    await changes.pick(HERE, { kind: 'place', resource: null, name: '不选工作区' })
    move(null, true)
    await store.load(HERE.tenant, HERE.session)
    expect(changes.read(HERE)).toMatchObject({ kind: 'told' })
    move(null)
    await store.load(HERE.tenant, HERE.session)
    expect(changes.read(HERE)).toEqual({ kind: 'idle' })
  })
})

describe('a directory that may be no workspace yet', () => {
  it('is taken as an instance and worked in at once, under one request', async () => {
    const { changes, claim, select, last } = await world([], [claimed(true)])
    const going = changes.pick(HERE, toDirectory)
    expect(changes.read(HERE)).toMatchObject({ kind: 'going', name: 'shop' })
    expect(await going).toBe(true)
    expect(claim.mock.calls).toEqual([[TENANT, '/srv/shop', 'request-1']])
    expect(select.mock.calls[0]?.[0]).toMatchObject({ controlId: 'request-1', resource: shop })
    expect(last()).toBe('shop')
  })

  it('registered and not worked in yet: says both, and doing it again does the second half only', async () => {
    const refused = { outcome: 'invalid', body: { reason: 'instance-unavailable' } }
    const { changes, claim, select } = await world([refused], [claimed(true)])
    expect(await changes.pick(HERE, toDirectory)).toBe(false)
    const told = changes.read(HERE)
    expect(told).toMatchObject({
      text: '已登记「shop」，还没挂上：这个实例现在用不了',
      again: { label: '再挂一次' },
    })
    if (told.kind === 'told') told.again?.run()
    await vi.waitFor(() => expect(changes.read(HERE)).toEqual({ kind: 'idle' }))
    expect([claim.mock.calls.length, select.mock.calls.length]).toEqual([1, 2])
    expect(select.mock.calls.map(([body]) => (body as { controlId?: string }).controlId)).toEqual([
      'request-1',
      'request-2',
    ])
  })

  it('not known whether it was worked in, it says it is registered too', async () => {
    const { changes, move, store } = await world([{ outcome: 'unknown' }], [claimed(true)])
    await changes.pick(HERE, toDirectory)
    const told = changes.read(HERE)
    expect(told).toMatchObject({
      text: '已登记「shop」，不知道换成没有，以现在显示的为准',
      again: { label: '再查一次' },
    })
    if (told.kind === 'told') told.again?.run()
    await vi.waitFor(() =>
      expect(changes.read(HERE)).toMatchObject({
        text: '已登记「shop」，还没挂上',
        again: { label: '再挂一次' },
      }),
    )
    move(shop)
    await store.load(HERE.tenant, HERE.session)
    expect(changes.read(HERE)).toEqual({ kind: 'idle' })
  })

  it('changed elsewhere meanwhile: it says it is registered and not worked in yet; that can be closed', async () => {
    const { changes } = await world([{ outcome: 'conflict', body: {} }], [claimed(true)])
    await changes.pick(HERE, toDirectory)
    expect(changes.read(HERE)).toMatchObject({
      text: '已登记「shop」，还没挂上：刚才别处改过，再看一眼',
      again: { label: '再挂一次' },
    })
    changes.dismiss(HERE)
    expect(changes.read(HERE)).toEqual({ kind: 'idle' })
  })

  it('still says it is registered when doing it again is refused too', async () => {
    const refused = { outcome: 'invalid', body: { reason: 'instance-unavailable' } }
    const { changes, select } = await world([refused, refused], [claimed(true)])
    await changes.pick(HERE, toDirectory)
    const told = changes.read(HERE)
    if (told.kind === 'told') told.again?.run()
    await vi.waitFor(() => expect(changes.read(HERE)).not.toBe(told))
    await vi.waitFor(() =>
      expect(changes.read(HERE)).toMatchObject({
        text: '已登记「shop」，还没挂上：这个实例现在用不了',
        again: { label: '再挂一次' },
      }),
    )
    expect(select).toHaveBeenCalledTimes(2)
  })

  it('one that was a workspace already says only that the session did not change', async () => {
    const { changes } = await world([{ outcome: 'unavailable' }], [claimed(false)])
    await changes.pick(HERE, toDirectory)
    expect(changes.read(HERE)).toMatchObject({ text: '没有换：连不上服务', again: null })
  })

  it('refused, it says why and the session is not asked; not known, the same request is asked again', async () => {
    const refusing = await world([], [{ kind: 'refused', reason: '这个目录不存在' }])
    expect(await refusing.changes.pick(HERE, toDirectory)).toBe(false)
    expect(refusing.changes.read(HERE)).toMatchObject({ text: '没有选成：这个目录不存在' })
    expect(refusing.select).not.toHaveBeenCalled()

    const { changes, claim, last } = await world([], [{ kind: 'unknown' }, claimed(true)])
    expect(await changes.pick(HERE, toDirectory)).toBe(false)
    const told = changes.read(HERE)
    expect(told).toMatchObject({
      text: '不知道这个目录登记成没有',
      tone: 'unknown',
      again: { label: '再查一次' },
    })
    if (told.kind === 'told') told.again?.run()
    await vi.waitFor(() => expect(last()).toBe('shop'))
    expect(claim.mock.calls.map(([, , request]) => request)).toEqual(['request-1', 'request-1'])
  })

  it('registered while the answer was lost and then refused: says it is registered and not worked in yet, and the second half can be done again', async () => {
    const { changes, claim, select, last } = await world(
      [{ outcome: 'invalid', body: { reason: 'instance-unavailable' } }],
      [{ kind: 'unknown' }, claimed(false)],
    )
    await changes.pick(HERE, toDirectory)
    const again = () => {
      const told = changes.read(HERE)
      if (told.kind === 'told') told.again?.run()
    }
    again()
    await vi.waitFor(() =>
      expect(changes.read(HERE)).toMatchObject({
        text: '已登记「shop」，还没挂上：这个实例现在用不了',
        again: { label: '再挂一次' },
      }),
    )
    again()
    await vi.waitFor(() => expect(last()).toBe('shop'))
    expect([claim.mock.calls.length, select.mock.calls.length]).toEqual([2, 2])
  })
})

describe('a directory registered while a keeper tells what is attached', () => {
  const kept = async (answers: Parameters<typeof attachedWorld>[0], claims = [claimed(true)]) => {
    const w = await world([], claims)
    const keeper = attachedWorld(answers)
    w.store.attachPlaces(keeper.source)
    await w.store.load(HERE.tenant, HERE.session)
    const again = () => {
      const told = w.changes.read(HERE)
      if (told.kind === 'told') told.again?.run()
    }
    return { ...w, keeper, again }
  }
  const one = attachedHere([placed('blog')])

  it('what is attached cannot be read: registered and not attached yet, and doing it again reads it first', async () => {
    const { store, changes, keeper, again } = await kept(one)
    keeper.goAway('连不上服务')
    await store.load(HERE.tenant, HERE.session)
    await changes.pick(HERE, toDirectory, 'attach')
    expect(changes.read(HERE)).toMatchObject({
      text: '已登记「shop」，还没挂上：现在读不出挂着的是哪几个',
      again: { label: '再挂一次' },
    })
    keeper.goAway(null)
    again()
    await vi.waitFor(() => expect(changes.read(HERE)).toEqual({ kind: 'idle' }))
    expect(keeper.asked).toMatchObject([{ change: { kind: 'attach', resource: shop } }])
  })

  it('others work with it and the person leaves it be: registered and not attached yet, however it is left', async () => {
    for (const leave of ['leave', 'dismiss', 'tidy'] as const) {
      const { changes, keeper } = await kept(one)
      keeper.answers.push({ kind: 'shared', sessions: ['ses_b'] })
      await changes.pick(HERE, toDirectory, 'attach')
      const asking = changes.read(HERE)
      if (asking.kind !== 'asking') throw new Error('not asked')
      if (leave === 'leave') asking.leave()
      else changes[leave](HERE)
      expect(changes.read(HERE)).toMatchObject({
        text: '已登记「shop」，还没挂上',
        again: { label: '再挂一次' },
      })
    }
  })

  it('refused after it was written down, doing it again is a request of its own with what is seen now; not known, the very same is asked', async () => {
    const { changes, keeper, again } = await kept(one)
    keeper.answers.push(
      { kind: 'refused', text: '会话正在收尾' },
      { kind: 'unknown' },
      { kind: 'refused', text: '会话正在收尾' },
    )
    await changes.pick(HERE, toDirectory, 'attach')
    again()
    await vi.waitFor(() => expect(changes.read(HERE)).toMatchObject({ tone: 'unknown' }))
    again()
    await vi.waitFor(() => expect(keeper.asked).toHaveLength(3))
    const [first, second, third] = keeper.asked
    expect(second?.request).not.toBe(first?.request)
    expect(third).toEqual(second)
  })
})

it('one session going or told says nothing of another, nor of new sessions', async () => {
  const { changes } = await world([{ outcome: 'denied' }])
  const others = [{ ...HERE, session: 'ses_b' }, NEW, { ...HERE, tenant: 'another' }]
  const going = changes.pick(HERE, toShop)
  for (const other of others) expect(changes.read(other)).toEqual({ kind: 'idle' })
  await going
  expect(changes.read(HERE)).toMatchObject({ kind: 'told' })
  for (const other of others) expect(changes.read(other)).toEqual({ kind: 'idle' })
})

it('for new sessions a pick is only remembered: no session is asked', async () => {
  const { changes, select, last } = await world([])
  expect(await changes.pick(NEW, toShop)).toBe(true)
  expect(last()).toBe('shop')
  expect(select).not.toHaveBeenCalled()
})

import { describe, expect, it } from 'vitest'
import { createWorkspaceChoices } from '../src/index.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const summary = (workspace: string) => ({ workspace, type: 'filesystem', standing: 'owner' })
const instance = (id: string, availability: Record<string, unknown>) => ({
  instance: id,
  address: `/srv/${id}`,
  availability,
})
const views: Record<string, unknown> = {
  wsp_blog: {
    ...summary('wsp_blog'),
    instances: [
      instance('wsi_main', { kind: 'available', directory: '/srv/wsi_main', basis: 'b' }),
      instance('wsi_old', { kind: 'unavailable', reason: 'gone' }),
    ],
  },
  wsp_shop: { ...summary('wsp_shop'), instances: [instance('wsi_shop', { kind: 'unknown' })] },
}

function client(
  list: unknown,
  describe: (workspace: string) => unknown = w => views[w],
  claim: () => unknown = () => ({ outcome: 'denied' }),
) {
  const asked: unknown[] = []
  return {
    asked,
    choices: createWorkspaceChoices({
      list: async body => {
        asked.push(['list', body])
        if (list === 'throw') throw new Error('down')
        return list as never
      },
      describe: async body => {
        asked.push(['describe', body.workspace])
        const view = describe(body.workspace)
        if (view === 'throw') throw new Error('down')
        return (
          typeof view === 'string' ? { outcome: view } : { outcome: 'succeeded', body: view }
        ) as never
      },
      claim: async body => {
        asked.push(['claim', body])
        const answer = claim()
        if (answer === 'throw') throw new Error('down')
        return answer as never
      },
    }),
  }
}

const listed = {
  outcome: 'succeeded',
  body: { workspaces: [summary('wsp_blog'), summary('wsp_shop')] },
}

describe('the instances a tenant can work in', () => {
  it('a copy made for work sent out is none of them', async () => {
    const at = { kind: 'available', directory: '/srv/x', basis: 'b' }
    const { choices } = client(
      { outcome: 'succeeded', body: { workspaces: [summary('wsp_blog')] } },
      () => ({
        ...summary('wsp_blog'),
        instances: [instance('wsi_main', at), { ...instance('wsc_1', at), copyOf: 'wsi_main' }],
      }),
    )
    const answer = await choices.list(TENANT)
    expect(answer.kind === 'listed' && answer.choices.map(each => each.instance)).toEqual([
      'wsi_main',
    ])
  })

  it('names each by the last part of its directory and says where it is, in the order of the names', async () => {
    const one = (id: string, address: string) => ({
      ...summary(id),
      instances: [{ instance: id, address, availability: { kind: 'unknown' } }],
    })
    const each: Record<string, unknown> = {
      wsp_a: one('wsp_a', 'C:\\work\\beta'),
      wsp_b: one('wsp_b', '/work/b/app/'),
      wsp_c: one('wsp_c', '/work/a/app'),
    }
    const { choices } = client(
      { outcome: 'succeeded', body: { workspaces: ['wsp_a', 'wsp_b', 'wsp_c'].map(summary) } },
      w => each[w],
    )
    const read = await choices.list(TENANT)
    expect(read.kind === 'listed' && read.choices.map(({ label, path }) => [label, path])).toEqual([
      ['app', '/work/a/app'],
      ['app', '/work/b/app/'],
      ['beta', 'C:\\work\\beta'],
    ])
  })

  it('lists each instance of each workspace; only an available one can be picked', async () => {
    const { asked, choices } = client(listed)
    expect(await choices.list(TENANT)).toEqual({
      kind: 'listed',
      choices: [
        {
          workspace: 'wsp_blog',
          instance: 'wsi_main',
          label: 'wsi_main',
          path: '/srv/wsi_main',
          selectable: true,
          note: null,
        },
        {
          workspace: 'wsp_blog',
          instance: 'wsi_old',
          label: 'wsi_old',
          path: '/srv/wsi_old',
          selectable: false,
          note: '用不了：这个工作区已经不在了',
        },
        {
          workspace: 'wsp_shop',
          instance: 'wsi_shop',
          label: 'wsi_shop',
          path: '/srv/wsi_shop',
          selectable: false,
          note: '现在不知道能不能用',
        },
      ],
    })
    expect(asked).toEqual([
      ['list', { tenant: expect.anything() }],
      ['describe', 'wsp_blog'],
      ['describe', 'wsp_shop'],
    ])
  })

  it.each([
    ['basis-unavailable', '工作区暂时读不到'],
    ['throw', '连不上服务'],
    ['unavailable', '连不上服务'],
  ])('one that cannot be read (%s) marks only itself', async (outcome, note) => {
    const { choices } = client(listed, w => (w === 'wsp_shop' ? outcome : views[w]))
    const read = await choices.list(TENANT)
    expect(read.kind === 'listed' && read.choices).toHaveLength(3)
    expect(read.kind === 'listed' && read.choices.find(each => each.instance === null)).toEqual({
      workspace: 'wsp_shop',
      instance: null,
      label: '读不出的工作区',
      path: null,
      selectable: false,
      note,
    })
  })

  it('leaves out one that went away since it was listed', async () => {
    const { choices } = client(listed, w => (w === 'wsp_shop' ? 'not-found' : views[w]))
    const read = await choices.list(TENANT)
    expect(read.kind === 'listed' && read.choices.map(each => each.workspace)).toEqual([
      'wsp_blog',
      'wsp_blog',
    ])
  })

  it('lists nothing when the list cannot be read, and says why', async () => {
    for (const [answer, reason] of [
      [{ outcome: 'denied' }, '没有权限看工作区'],
      [{ outcome: 'odd' }, '原因不明'],
      ['throw', '连不上服务'],
    ])
      expect(await client(answer).choices.list(TENANT)).toEqual({ kind: 'unavailable', reason })
  })

  it('asks nothing for a tenant it cannot read', async () => {
    const { asked, choices } = client(listed)
    expect(await choices.list('not a tenant')).toEqual({
      kind: 'unavailable',
      reason: '读不出当前账户',
    })
    expect(asked).toEqual([])
  })
})

describe('taking a directory as an instance', () => {
  const claimed = (by: string) => ({ workspace: 'wsp_a', instance: 'wsi_a', by })
  const claim = (answer: unknown) => {
    const { asked, choices } = client(listed, undefined, () => answer)
    let changed = 0
    choices.changed(() => void (changed += 1))
    return choices
      .claim(TENANT, '/srv/new/', 'request')
      .then(result => ({ result, asked, changed }))
  }

  it.each([
    ['succeeded', 'registered', true],
    ['succeeded', 'associated', false],
    ['no-change', 'known', false],
  ])(
    '%s, %s: answers the instance, its name and whether a workspace was made for it',
    async (outcome, by, registered) => {
      const { result, asked, changed } = await claim({ outcome, body: claimed(by) })
      expect(result).toEqual({
        kind: 'claimed',
        workspace: 'wsp_a',
        instance: 'wsi_a',
        label: 'new',
        registered,
      })
      expect(asked).toEqual([
        ['claim', { tenant: expect.anything(), operation: 'request', address: '/srv/new/' }],
      ])
      expect(changed).toBe(1)
    },
  )

  it.each([
    [{ outcome: 'invalid', body: { reason: 'not-found' } }, '这个目录不存在'],
    [{ outcome: 'invalid', body: { reason: 'odd' } }, '服务端没有接受这个目录'],
    [{ outcome: 'conflict', body: {} }, '刚好有别的改动，再试一次'],
    [{ outcome: 'denied' }, '没有权限登记目录'],
    [{ outcome: 'unavailable' }, '连不上服务'],
    ['throw', '连不上服务'],
  ])('%j says why it was not', async (answer, reason) => {
    const { result, changed } = await claim(answer)
    expect([result, changed]).toEqual([{ kind: 'refused', reason }, 0])
  })

  it.each(['unknown', 'uncertain'])('%s is neither done nor refused', async outcome => {
    expect((await claim({ outcome })).result).toEqual({ kind: 'unknown' })
  })
})

it('tells those who listen when this client changed the workspaces, until they stop', () => {
  const choices = createWorkspaceChoices({
    list: async () => ({}) as never,
    describe: async () => ({}) as never,
    claim: async () => ({}) as never,
  })
  const heard: string[] = []
  const stop = choices.changed(() => heard.push('one'))
  choices.changed(() => heard.push('two'))
  choices.touch()
  stop()
  choices.touch()
  expect(heard).toEqual(['one', 'two', 'two'])
})

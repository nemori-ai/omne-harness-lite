// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import type { HeldPermission, HeldTools, Permissions, Workspaces } from '../src/model/lent.ts'
import { briefOf, exchangeOf, SCOPE, SLACK, succeeded, turns } from './fixtures/client.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { started } from './fixtures/started.tsx'

beforeAll(stubAnimation)
afterEach(cleanup)

const WORKSPACES: Workspaces = {
  list: async tenant => ({
    kind: 'listed',
    choices:
      tenant === SCOPE
        ? [{ workspace: 'w-1', instance: 'i-1', label: '华东项目', selectable: true }]
        : [],
  }),
  changed: () => () => {},
}
/** The permissions of the tools as the settings keep them, in the hands of the test: one truth, whoever shows it. */
function fakeSettings(item = 'reply') {
  const writes: unknown[][] = []
  const listeners = new Set<() => void>()
  let targets: { target: string; pick: string }[] = []
  let write: HeldPermission['write'] = { kind: 'none' }
  let held: HeldTools = { kind: 'reading' }
  const told = (): void => {
    const view = {
      kind: 'permission',
      item,
      targets,
      effective: { kind: 'value', value: 'ask' },
    } as const
    held = { kind: 'read', holdings: [{ name: 'IM', rows: [{ key: 'k', view, write }] }] }
    for (const listener of listeners) listener()
  }
  told()
  const without = (target?: string) => targets.filter(each => each.target !== target)
  const permissions: Permissions = {
    open: (...asked) => (
      writes.push(['open', ...asked]),
      {
        subscribe: listener => (listeners.add(listener), () => listeners.delete(listener)),
        getSnapshot: () => held,
        read: () => {},
        set(key, pick, target = '') {
          writes.push(['set', key, pick, target])
          targets = [...without(target), { target, pick }]
          told()
        },
        clear(key, target) {
          writes.push(['clear', key, target])
          targets = without(target)
          told()
        },
        confirm: key => void writes.push(['confirm', key]),
        close: () => void writes.push(['close']),
      }
    ),
  }
  return {
    permissions,
    writes,
    elsewhere: (change: typeof targets) => ((targets = change), told()),
    answers: (answer: HeldPermission['write']) => ((write = answer), told()),
  }
}
const press = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
    await turns()
  })
const writes = (label: string, value: string) =>
  act(() => void fireEvent.change(screen.getByLabelText(label), { target: { value } }))
const picks = async (label: string, name: string) => {
  await act(
    async () =>
      void fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'Enter' }),
  )
  await act(
    async () => void fireEvent.keyDown(screen.getByRole('option', { name }), { key: 'Enter' }),
  )
}
const pickWorkspace = (name: string) => picks('给它看哪个工作区', name)

it('tells what has to be known before anybody is answered: who is, and where the words go', async () => {
  const { shows, script } = await started()
  await shows()
  const section = screen.getByRole('region', { name: '代答说明' })
  expect(section.textContent).toContain('没写到的，只告诉你有人找')
  expect(section.textContent).toContain('openai/gpt-5')
  expect(section.textContent).not.toContain('收不到')
  cleanup()
  script['read-briefs'] = succeeded({ briefs: [], most: 2_000, model: null })
  script['read-accounts'] = succeeded({
    accounts: [],
    platforms: [{ ...SLACK, deaf: true }],
  })
  await shows()
  const again = screen.getByRole('region', { name: '代答说明' })
  expect(again.textContent).toContain('你选的那个模型')
  expect(again.textContent).toContain('Slack 的群里，没点名助理的话它收不到')
  expect(screen.queryByRole('button', { name: '写一份代答说明' })).toBeNull()
})

it('is not shown by a server that keeps none', async () => {
  const { shows } = await started(({ script }) => {
    script['read-briefs'] = { outcome: 'unsupported' }
  })
  await shows()
  expect(screen.queryByRole('region', { name: '代答说明' })).toBeNull()
  expect(screen.getByText('你的对话在谈')).toBeDefined()
})

it('is written for a group that was looked for by name, with the one workspace it may look at', async () => {
  const { shows, asked, script } = await started(undefined, { workspaces: WORKSPACES })
  await shows()
  await press('写一份代答说明')
  const save = () => screen.getByRole<HTMLButtonElement>('button', { name: '保存' })
  script['find-whom'] = succeeded({
    found: [
      { kind: 'group', id: 'C1', name: '华东', title: null, outside: true },
      { kind: 'private', id: 'U1', name: '小李', title: '运营', outside: false },
    ],
  })
  await writes('哪个群，或者哪位同事', ' 华东 ')
  await press('找')
  expect(asked('find-whom')).toMatchObject([{ name: '华东' }])
  expect(screen.getByText(/有公司外的人/u)).toBeDefined()
  await act(() => void fireEvent.click(screen.getByRole('radio', { name: '#华东' })))
  expect(save().disabled).toBe(true)
  await writes('怎样答', '问进度照台账答')
  expect(screen.queryByRole('switch', { name: '直接在这个工作区里做' })).toBeNull()
  await pickWorkspace('华东项目')
  const made = screen.getByRole('switch', { name: '直接在这个工作区里做' })
  expect(made.getAttribute('aria-checked')).toBe('false')
  expect(screen.getByText(/另开一份副本做/u)).toBeDefined()
  script['write-brief'] = succeeded({ brief: briefOf() })
  script['read-briefs'] = succeeded({ briefs: [briefOf()], most: 2_000, model: null })
  await press('保存')
  expect(asked('write-brief')).toMatchObject([
    {
      account: 'slack',
      kind: 'group',
      whom: 'C1',
      name: '华东',
      says: '问进度照台账答',
      workspace: 'w-1',
      instance: 'i-1',
      madeThere: false,
      version: null,
    },
  ])
  expect(screen.queryByRole('form')).toBeNull()
  expect(screen.getByText('给它看「华东项目」')).toBeDefined()
})

it('has what colleagues want made right in the workspace where the person chose so, and keeps that', async () => {
  const { shows, asked } = await started(
    ({ script }) => {
      const brief = { ...briefOf(), madeThere: true }
      script['read-briefs'] = succeeded({ briefs: [brief], most: 2_000, model: null })
      script['write-brief'] = succeeded({ brief })
    },
    { workspaces: WORKSPACES },
  )
  await shows()
  await press(/^改/u)
  const made = screen.getByRole('switch', { name: '直接在这个工作区里做' })
  expect(made.getAttribute('aria-checked')).toBe('true')
  expect(screen.getByText(/答话都先给你看/u)).toBeDefined()
  await press('保存')
  expect(asked('write-brief')).toMatchObject([{ madeThere: true }])
  await press(/^改/u)
  await act(
    () => void fireEvent.click(screen.getByRole('switch', { name: '直接在这个工作区里做' })),
  )
  await press('保存')
  expect(asked('write-brief')).toMatchObject([{ madeThere: true }, { madeThere: false }])
})

it('looks for the workspaces again each time the list is opened, and says so while they cannot be read', async () => {
  let isAway = true
  const workspaces: Workspaces = {
    ...WORKSPACES,
    list: async tenant => (isAway ? { kind: 'unavailable' } : WORKSPACES.list(tenant)),
  }
  const { shows } = await started(undefined, { workspaces })
  await shows()
  await press('写一份代答说明')
  const opens = () =>
    act(async () => {
      fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
      await turns()
    })
  await opens()
  expect(screen.getByRole('option', { name: /工作区现在读不到/u })).toBeDefined()
  await act(async () => void fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' }))
  isAway = false
  await opens()
  expect(screen.getByRole('option', { name: '华东项目' })).toBeDefined()
  expect(screen.queryByRole('option', { name: /工作区现在读不到/u })).toBeNull()
})

it('says so when nobody of that name is found, and when it cannot be asked', async () => {
  const { shows, script } = await started()
  await shows()
  await press('写一份代答说明')
  await writes('哪个群，或者哪位同事', '无此人')
  script['find-whom'] = succeeded({ found: [] })
  await press('找')
  expect(screen.getByRole('status').textContent).toContain('没找到')
  script['find-whom'] = { outcome: 'basis-unavailable' }
  await press('找')
  expect(screen.getByRole('status').textContent).toContain('现在问不到')
})

it('is changed over the version that was read, and no more is taken than fits', async () => {
  const { shows, asked, script } = await started(
    ({ script: at }) => {
      at['read-briefs'] = succeeded({ briefs: [briefOf({ version: '7' })], most: 10, model: null })
    },
    { workspaces: WORKSPACES },
  )
  await shows()
  await press('改 #华东 的代答说明')
  await writes('怎样答', '长'.repeat(11))
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存' }).disabled).toBe(true)
  await writes('怎样答', '只答进度')
  script['write-brief'] = succeeded({ brief: briefOf({ version: '8' }) })
  await press('保存')
  expect(asked('write-brief')).toMatchObject([
    { says: '只答进度', version: '7', workspace: 'w-1', instance: 'i-1' },
  ])
  expect(screen.queryByRole('form')).toBeNull()
})

it('changed elsewhere meanwhile is shown, and goes only once that was seen; what was typed stays', async () => {
  const one = (more: Parameters<typeof briefOf>[0]) =>
    succeeded({ briefs: [briefOf(more)], most: 2_000, model: null })
  const { shows, asked, script, streams } = await started(
    ({ script: at }) => void (at['read-briefs'] = one({})),
    { workspaces: WORKSPACES },
  )
  await shows()
  await press('改 #华东 的代答说明')
  await writes('怎样答', '只答进度')
  script['read-briefs'] = one({ version: '2', says: '那边写的', workspace: null, instance: null })
  await act(async () => {
    streams[0]!.push()
    await turns()
  })
  expect(screen.getByText(/在别处改过了，那边写的是：「那边写的」/u)).toBeDefined()
  await press('知道了，照我的')
  expect(asked('write-brief')).toEqual([])
  expect(screen.getByLabelText<HTMLTextAreaElement>('怎样答').value).toBe('只答进度')
  script['write-brief'] = { outcome: 'conflict', body: { reason: 'no-workspace' } }
  await press('保存')
  expect(asked('write-brief')).toMatchObject([
    { says: '只答进度', version: '2', workspace: 'w-1', instance: 'i-1' },
  ])
  expect(screen.getByText(/这个工作区现在打不开/u)).toBeDefined()
  await press('取消')
  expect(screen.queryByRole('form')).toBeNull()
})

it('is not written over one that is there already', async () => {
  const { shows, script } = await started()
  await shows()
  await press('写一份代答说明')
  script['find-whom'] = succeeded({
    found: [{ kind: 'private', id: 'U1', name: '小李', title: null, outside: false }],
  })
  await writes('哪个群，或者哪位同事', '小李')
  await press('找')
  await act(() => void fireEvent.click(screen.getByRole('radio', { name: '小李' })))
  await writes('怎样答', '只答进度')
  script['write-brief'] = { outcome: 'conflict', body: { reason: 'changed' } }
  await press('保存')
  expect(screen.getByText(/在别处改过了，没有动它/u)).toBeDefined()
  expect(screen.getByLabelText<HTMLTextAreaElement>('怎样答').value).toBe('只答进度')
})

it('is taken off after one more press, which says what that ends', async () => {
  const { shows, asked, script } = await started(({ script: at }) => {
    at['read-briefs'] = succeeded({ briefs: [briefOf()], most: 2_000, model: null })
  })
  await shows()
  await press('撤掉 #华东 的代答说明')
  expect(asked('remove-brief')).toEqual([])
  expect(screen.getByText('那里正在答的随即停下')).toBeDefined()
  script['remove-brief'] = succeeded({})
  script['read-briefs'] = succeeded({ briefs: [], most: 2_000, model: null })
  await press('撤掉')
  expect(asked('remove-brief')).toMatchObject([{ id: 'slack/group/C1', version: '1' }])
  expect(screen.queryByText('#华东')).toBeNull()
})

it('lets the assistant answer by itself by the permission of that place, and shows what the settings say', async () => {
  const settings = fakeSettings()
  const { shows } = await started(
    ({ script }) => {
      script['read-briefs'] = succeeded({ briefs: [briefOf()], most: 2_000, model: null })
    },
    { permissions: settings.permissions },
  )
  await shows()
  const toggle = () => screen.getByRole('switch', { name: '自己回' })
  expect(toggle().getAttribute('aria-checked')).toBe('false')
  await act(async () => void fireEvent.click(toggle()))
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  await act(async () => settings.elsewhere([]))
  expect(toggle().getAttribute('aria-checked')).toBe('false')
  await act(async () => settings.elsewhere([{ target: 'slack/group/C1', pick: 'auto' }]))
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  await act(async () => void fireEvent.click(toggle()))
  expect(settings.writes).toEqual([
    ['open', SCOPE, 'tool'],
    ['set', 'k', 'auto', 'slack/group/C1'],
    ['clear', 'k', 'slack/group/C1'],
  ])
  await act(async () => settings.answers({ kind: 'unknown', notice: { text: '不知道存没存上' } }))
  expect(screen.getByText('不知道存没存上')).toBeDefined()
  await press('再看一眼')
  expect(settings.writes.at(-1)).toEqual(['confirm', 'k'])
  cleanup()
  expect(settings.writes.at(-1)).toEqual(['close'])
})

it('offers to have words from while nobody was here drafted, and nothing more', async () => {
  const { shows } = await started(({ script }) => {
    const exchanges = [
      exchangeOf('e1', { state: 'stopped', late: true, answers: 'assistant', session: null }),
    ]
    script['list-exchanges'] = succeeded({ exchanges, before: null })
  })
  await shows()
  const row = within(screen.getByRole('region', { name: '往来' }))
  expect(row.getByText(/你不在线时来找过/u)).toBeDefined()
  expect(row.getByRole('button', { name: '让助理起草给 小李 的回话' })).toBeDefined()
})

const AGENDA = {
  tool: 'mcp__agenda',
  name: 'agenda',
  reach: 'ready',
  actions: [
    {
      action: 'free-busy',
      says: '哪几个钟头被占了',
      takes: [
        { field: 'calendar', says: '', type: 'text', needed: true },
        { field: 'day', says: '哪一天', type: 'text', needed: true },
      ],
      gives: [{ field: 'busy', says: '被占的钟头' }],
      seen: 'd1',
    },
    { action: 'list-events', says: '', takes: [], gives: null, seen: 'd1' },
  ],
}
const LOOK = {
  name: '看忙闲',
  tool: 'mcp__agenda',
  action: 'free-busy',
  seen: 'd1',
  fixed: [{ field: 'calendar', value: '"mine"' }],
  asks: ['day'],
}
const LOOKS_AT = 'slack/group/C1/look/abc'

it('one action can be opened for colleagues, once the person has read what it gives and said who fills in what', async () => {
  const { shows, asked } = await started(({ script }) => {
    script['read-briefs'] = succeeded({
      briefs: [briefOf({ looks: [] })],
      most: 2_000,
      model: null,
    })
    script['read-services'] = succeeded({ services: [AGENDA] })
    script['write-brief'] = succeeded({ brief: briefOf() })
  })
  await shows()
  await press('改 #华东 的代答说明')
  await press('开一样给他们查')
  await picks('哪个动作', 'agenda：list-events')
  expect(screen.getByText(/它没写会交回什么/u)).toBeDefined()
  await picks('哪个动作', 'agenda：free-busy')
  const gives = screen.getByRole('group', { name: '它会交回什么' })
  expect(gives.textContent).toContain('busy：被占的钟头')
  await writes('叫它什么', '看忙闲')
  await picks('day 怎么给', '让它填')
  await press('加上这一样')
  expect(screen.getByText(/「calendar」要写死/u)).toBeDefined()
  await writes('calendar', 'mine')
  await press('加上这一样')
  expect(screen.getByText('calendar 写死为 "mine"；day 由它每次填')).toBeDefined()
  await press('保存')
  expect(asked('write-brief')).toMatchObject([{ looks: [LOOK] }])
})

it('what is opened is taken back with the note, and the rest of the note keeps it as it was read', async () => {
  const { shows, asked } = await started(({ script }) => {
    const brief = briefOf({ looks: [{ ...LOOK, target: LOOKS_AT }] })
    script['read-briefs'] = succeeded({ briefs: [brief], most: 2_000, model: null })
    script['write-brief'] = { outcome: 'unknown' }
  })
  await shows()
  await press('改 #华东 的代答说明')
  await press('保存')
  await press('撤掉「看忙闲」')
  await press('保存')
  expect(asked('write-brief').map(({ looks }) => looks)).toEqual([[LOOK], []])
})

it('nothing can be opened while no service can be read, and it says so', async () => {
  const { shows, script } = await started(({ script }) => {
    script['read-briefs'] = succeeded({ briefs: [briefOf()], most: 2_000, model: null })
  })
  await shows()
  await press('改 #华东 的代答说明')
  await press('开一样给他们查')
  expect(screen.getByText(/现在读不到你接好的服务/u)).toBeDefined()
  script['read-services'] = succeeded({ services: [] })
  await press('开一样给他们查')
  expect(screen.getByText(/还没有能开的/u)).toBeDefined()
})

it('whether it looks by itself is the permission of that one look; a service that changed says that nothing is looked up', async () => {
  const settings = fakeSettings('check')
  const { shows, script, streams } = await started(
    ({ script }) => {
      const brief = briefOf({ looks: [{ ...LOOK, target: LOOKS_AT }] })
      script['read-briefs'] = succeeded({ briefs: [brief], most: 2_000, model: null })
      script['read-services'] = succeeded({ services: [AGENDA] })
    },
    { permissions: settings.permissions },
  )
  await shows()
  const look = screen.getByRole('switch', { name: '自己查「看忙闲」' })
  expect(look.getAttribute('aria-checked')).toBe('false')
  await act(async () => void fireEvent.click(look))
  expect(settings.writes.at(-1)).toEqual(['set', 'k', 'auto', LOOKS_AT])
  expect(screen.getByText('同事问起就查，不先问你。')).toBeDefined()
  cleanup()
  const [free] = AGENDA.actions
  script['read-services'] = succeeded({
    services: [{ ...AGENDA, actions: [{ ...free, seen: 'd2' }] }],
  })
  await shows()
  expect(screen.getByText(/那边改过这个动作，现在不查了/u)).toBeDefined()
  expect(streams.length).toBeGreaterThan(0)
})

it('a look that cannot be opened now is said to be what kept the note from being saved', async () => {
  const { shows } = await started(({ script }) => {
    const brief = briefOf({ looks: [{ ...LOOK, target: LOOKS_AT }] })
    script['read-briefs'] = succeeded({ briefs: [brief], most: 2_000, model: null })
    script['write-brief'] = {
      outcome: 'conflict',
      body: { reason: 'changed', look: { name: '看忙闲', why: 'changed' } },
    }
  })
  await shows()
  await press('改 #华东 的代答说明')
  await press('保存')
  expect(screen.getByText(/单独开的那几样里，有一样此刻开不成/u)).toBeDefined()
})

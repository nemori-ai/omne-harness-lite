// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { DrbPage, type DrbSessionPicker } from '../src/index.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { scriptedClient, tree, type Script } from './fixtures/fake-client.ts'
import {
  IMPACT,
  NAPPING,
  RELEASED,
  RELEASED_VIEW,
  SPRING,
  TENANT,
  VIEW,
  at,
  person,
  refusal,
} from './fixtures/samples.ts'

const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 0)))
const LISTED: Script = {
  list: body => ({
    outcome: 'succeeded',
    body: { drbs: body.state === 'open' ? [SPRING, NAPPING] : [RELEASED] },
  }),
  show: body => ({ outcome: 'succeeded', body: body.drb === RELEASED.id ? RELEASED_VIEW : VIEW }),
}
const readerOf = (picker: DrbSessionPicker) => ({ get: () => picker, subscribe: () => () => {} })

beforeAll(stubAnimation)
afterEach(cleanup)

async function drawn(script: Script = {}, more: Partial<Parameters<typeof DrbPage>[0]> = {}) {
  const fake = scriptedClient({ ...LISTED, ...script })
  const page = render(
    <DrbPage client={fake.client} tenant={TENANT} newId={() => 'req-1'} {...more} />,
  )
  await settle()
  return { fake, page }
}

async function opened(title: string, script: Script = {}, more = {}) {
  const shown = await drawn(script, more)
  fireEvent.click(shown.page.getByRole('button', { name: new RegExp(title) }))
  await settle()
  return shown
}

async function menu(button: HTMLElement, item: string) {
  fireEvent.pointerDown(button, { button: 0, ctrlKey: false })
  const found = await screen.findByRole('menu')
  fireEvent.click(within(found).getByRole('menuitem', { name: item }))
  await settle()
}

it('lists the DRBs in use of the tenant with their state words, finds by words, and lists the released apart', async () => {
  const { fake, page } = await drawn()
  expect(fake.last('list')).toMatchObject({ state: 'open', text: '', limit: 100 })
  const rows = page.getAllByRole('button', { name: /Spring|Nap/ })
  expect(rows.map(row => row.textContent?.includes('休眠'))).toEqual([false, true])
  fireEvent.change(page.getByRole('textbox', { name: '按标题、用途找' }), {
    target: { value: '海报' },
  })
  await settle()
  expect(fake.last('list')).toMatchObject({ state: 'open', text: '海报' })
  fireEvent.click(page.getByRole('button', { name: '已释放的' }))
  await settle()
  expect(fake.last('list')).toMatchObject({ state: 'released' })
  expect(page.getByRole('button', { name: /Old/ }).textContent).toContain('已释放')
})

it('says there is none when there is none, and why nothing could be read with a retry', async () => {
  const empty = await drawn({ list: () => ({ outcome: 'succeeded', body: { drbs: [] } }) })
  expect(empty.page.getByText('为一件事凑在一起的资源会列在这里。')).toBeTruthy()
  cleanup()
  let answer = 'basis-unavailable'
  const failed = await drawn({
    list: () =>
      answer === 'succeeded'
        ? { outcome: 'succeeded', body: { drbs: [SPRING] } }
        : { outcome: answer },
  })
  expect(failed.page.getByText('读不出：服务暂时不可用，稍后再试。')).toBeTruthy()
  answer = 'succeeded'
  fireEvent.click(failed.page.getByRole('button', { name: '重试' }))
  await settle()
  expect(failed.page.getByRole('button', { name: /Spring/ })).toBeTruthy()
})

it('opens one: what it is, who made it, its members with only what is wrong with them, who uses it and its record', async () => {
  const { fake, page } = await opened('Spring')
  expect(fake.last('show')).toEqual({ tenant: expect.anything(), drb: SPRING.id })
  const text = page.container.textContent ?? ''
  for (const said of [
    'agent（一个会话）建的',
    '春季活动的海报',
    '今年春天',
    'the drafts · /drafts：一个目录',
    '不可用：磁盘不在',
    '此刻读不到：通知暂时不在',
    'agent（一个会话）建了它',
  ])
    expect([said, text.includes(said)]).toEqual([said, true])
  for (const unsaid of ['session-', '第 1 版', '第几版'])
    expect([unsaid, text.includes(unsaid)]).toEqual([unsaid, false])
  const facts = page.getByLabelText('DRB 的说明').textContent ?? ''
  for (const unsaid of ['状态', '在用'])
    expect([unsaid, facts.includes(unsaid)]).toEqual([unsaid, false])
  expect(text.replace('不可用', '').includes('可用')).toBe(false)
  expect(screen.getAllByText('此刻')).toHaveLength(1)
  expect(within(page.getByRole('region', { name: '谁在用' })).getByText('一个会话')).toBeTruthy()
})

it('says nothing of a purpose or a scope that was not written', async () => {
  const { page } = await opened('Spring', {
    show: () => ({
      outcome: 'succeeded',
      body: {
        ...VIEW,
        drb: { ...VIEW.drb, definition: { ...VIEW.drb.definition, purpose: '', scope: '' } },
      },
    }),
  })
  const facts = page.getByLabelText('DRB 的说明').textContent ?? ''
  for (const unsaid of ['用途', '范围', '没写'])
    expect([unsaid, facts.includes(unsaid)]).toEqual([unsaid, false])
})

it('draws no section that has nothing in it: no members, no users, no subscribers, no record', async () => {
  const { page } = await opened('Spring', {
    show: () => ({
      outcome: 'succeeded',
      body: {
        ...VIEW,
        drb: { ...VIEW.drb, definition: { ...VIEW.drb.definition, members: [] } },
        members: [],
        users: { kind: 'read', value: [] },
        subscribers: { kind: 'read', value: [] },
        recent: [],
      },
    }),
  })
  for (const id of ['drb-members', 'drb-users', 'drb-subscribers', 'drb-record'])
    expect([id, document.getElementById(id)]).toEqual([id, null])
  expect(page.queryByText(/没有会话在用它|没有谁订它|还没有记录/)).toBeNull()
})

it('says a released one once, as who released it and when, and a sleeping one by its state word', async () => {
  const { page } = await opened('Spring', {
    show: () => ({
      outcome: 'succeeded',
      body: { ...VIEW, standing: 'released', drb: { ...VIEW.drb, life: RELEASED.life } },
    }),
  })
  const facts = () =>
    [...page.getByLabelText('DRB 的说明').querySelectorAll('dt')].map(term => term.textContent)
  expect(facts()).toEqual(['用途', '范围', '释放'])
  cleanup()
  const asleep = await opened('Spring', {
    show: () => ({
      outcome: 'succeeded',
      body: { ...VIEW, standing: 'sleeping', drb: { ...VIEW.drb, life: NAPPING.life } },
    }),
  })
  expect(
    [...asleep.page.getByLabelText('DRB 的说明').querySelectorAll('dt')].map(
      term => term.textContent,
    ),
  ).toEqual(['用途', '范围', '状态'])
})

it('names the sessions as the session interface names them, and one it does not list only as a session', async () => {
  const long = 'b0d9ae489ae5f8713ffc941384613ecf7a5598671f02e19a0084d8f660967c50'
  const picker: DrbSessionPicker = {
    list: async () => ({
      kind: 'listed',
      sessions: [
        { session: 'session-1', label: '春季筹备' },
        { session: 'session-7', label: '写海报' },
      ],
    }),
  }
  const { page } = await opened(
    'Spring',
    {
      show: () => ({
        outcome: 'succeeded',
        body: {
          ...VIEW,
          users: {
            kind: 'read',
            value: [
              { ref: 'session-7', idleSince: null },
              { ref: long, idleSince: null },
            ],
          },
        },
      }),
    },
    { sessions: readerOf(picker) },
  )
  const text = page.container.textContent ?? ''
  for (const said of ['agent（会话「春季筹备」）建的', '「写海报」', '一个会话'])
    expect([said, text.includes(said)]).toEqual([said, true])
  expect(text.includes(long.slice(0, 8))).toBe(false)
})

it('cuts a long session name, and names sessions on the impact panel too', async () => {
  const name = '我要办一场春季新品活动，会跨好几次对话。请把这两样东西放在一起'
  const picker: DrbSessionPicker = {
    list: async () => ({ kind: 'listed', sessions: [{ session: 'session-7', label: name }] }),
  }
  const { page } = await opened(
    'Spring',
    { impact: () => ({ outcome: 'succeeded', body: IMPACT }) },
    { sessions: readerOf(picker) },
  )
  const text = page.container.textContent ?? ''
  expect(text.includes('会话「我要办一场春季新品活动，会跨好…」')).toBe(true)
  expect(text.includes(name)).toBe(false)
  await menu(page.getByRole('button', { name: '更多' }), '释放…')
  const panel = screen.getByRole('dialog').textContent ?? ''
  expect(IMPACT.impact.users).toEqual(['session-7'])
  expect(panel.includes('会话「我要办一场春季新品活动，会跨好…」')).toBe(true)
})

it('names the member of an operation by its role and says it was asked for, not that it was done', async () => {
  const first = VIEW.drb.definition.members[0]
  if (first === undefined) throw new Error('the fixture has no member')
  const recent = [
    {
      ...VIEW.recent[0],
      seq: 2,
      by: person,
      what: {
        kind: 'operation',
        member: [first.id],
        operation: 'list',
        request: null,
        intent: 'x',
      },
    },
    {
      ...VIEW.recent[0],
      seq: 3,
      by: person,
      what: { kind: 'no-call', of: 2, reason: 'nobody makes it' },
    },
    {
      ...VIEW.recent[0],
      seq: 4,
      by: person,
      what: {
        kind: 'operation',
        member: [first.id],
        operation: 'frobnicate',
        request: null,
        intent: 'y',
      },
    },
  ]
  const { page } = await opened('Spring', {
    show: () => ({ outcome: 'succeeded', body: { ...VIEW, recent } }),
  })
  const text = page.container.textContent ?? ''
  expect(text.slice(text.indexOf('经手记录'))).toContain(
    `你经成员「${first.role.name}」发起了列目录`,
  )
  expect(text.includes('有一次操作没有发出：nobody makes it')).toBe(true)
  expect(text.includes(`你经成员「${first.role.name}」发起了一次操作`)).toBe(true)
  expect(text.includes('list') || text.includes('frobnicate')).toBe(false)
  expect(text.includes('第 2 条')).toBe(false)
})

it('says the DRB is not found, and that the basis is unavailable, when show answers so', async () => {
  const gone = await opened('Spring', {
    show: () => ({ outcome: 'not-found', body: refusal('not-found', 'no such DRB', 'list') }),
  })
  expect(gone.page.getByText('找不到这份 DRB：它不在，或已删除。')).toBeTruthy()
  cleanup()
  const away = await opened('Spring', { show: () => ({ outcome: 'basis-unavailable' }) })
  expect(away.page.getByText('读不出：服务暂时不可用，稍后再试。')).toBeTruthy()
})

async function doWrite(answer: Script['do'], recent: readonly unknown[] = VIEW.recent) {
  const shown = await opened('Spring', {
    do: answer!,
    show: () => ({ outcome: 'succeeded', body: { ...VIEW, recent } }),
  })
  await menu(shown.page.getByRole('button', { name: 'drafts 能做的操作' }), '在草稿箱里写一份')
  fireEvent.change(shown.page.getByLabelText('路径'), { target: { value: 'a.md' } })
  fireEvent.click(shown.page.getByRole('button', { name: '发出' }))
  await settle()
  return shown
}

it('does an operation of a member with the parameters it takes, and shows only its result', async () => {
  const { fake, page } = await doWrite(() => ({
    outcome: 'succeeded',
    body: { call: 'call-1', result: { written: 'a.md' } },
  }))
  expect(fake.last('do')).toMatchObject({
    drb: SPRING.id,
    operation: 'm1.write',
    input: tree({ path: 'a.md' }),
    request: null,
  })
  const result = page.container.querySelector('[data-omne-part="drb.operation"] code')
  expect(JSON.parse(result?.textContent ?? '')).toEqual({ written: 'a.md' })
  const text = page.container.textContent ?? ''
  for (const unsaid of ['做完了', 'call-1', '详情'])
    expect([unsaid, text.includes(unsaid)]).toEqual([unsaid, false])
})

it('takes a text parameter on several lines as it was typed: a draft keeps its lines', async () => {
  const shown = await opened('Spring', {
    do: () => ({ outcome: 'succeeded', body: { call: 'call-1', result: null } }),
    show: () => ({ outcome: 'succeeded', body: VIEW }),
  })
  await menu(shown.page.getByRole('button', { name: 'drafts 能做的操作' }), '在草稿箱里写一份')
  const path = shown.page.getByLabelText('路径')
  expect(path.tagName).toBe('TEXTAREA')
  fireEvent.change(path, { target: { value: '# 标题\n\n周六见。\n' } })
  fireEvent.click(shown.page.getByRole('button', { name: '发出' }))
  await settle()
  expect(shown.fake.last('do')).toMatchObject({ input: tree({ path: '# 标题\n\n周六见。\n' }) })
})

it('shows a refusal with its reason and next step, and an unknown result pointing at the record, without a call id', async () => {
  const refused = await doWrite(() => ({
    outcome: 'invalid',
    body: refusal('out-of-scope', '越出了成员的范围', '待在它管的目录里'),
  }))
  expect(refused.page.getByText('越出了成员的范围。下一步：待在它管的目录里')).toBeTruthy()
  cleanup()
  const recent = [
    ...VIEW.recent,
    {
      seq: 2,
      at,
      by: person,
      what: {
        kind: 'operation',
        member: ['m1'],
        operation: 'write',
        request: null,
        intent: 'x',
      },
    },
    { seq: 3, at, by: person, what: { kind: 'call', of: 2, call: 'call-9' } },
  ]
  const unknown = await doWrite(() => ({ outcome: 'unknown' }), recent)
  expect(unknown.page.getByText('结果不知道')).toBeTruthy()
  expect(
    unknown.page.getByText('不知道它做了没有。在经手记录里看它的结局，先别再做一次。'),
  ).toBeTruthy()
  expect(unknown.page.container.textContent?.includes('call-9')).toBe(false)
})

it('gives an operation with an effect outside one request key, so sending it again recalls', async () => {
  const { fake, page } = await opened('Spring', {
    do: () => ({ outcome: 'no-change', body: { call: 'call-2', result: null } }),
  })
  await menu(page.getByRole('button', { name: 'drafts 能做的操作' }), '发出去')
  fireEvent.change(page.getByLabelText('路径'), { target: { value: 'b.md' } })
  fireEvent.click(page.getByRole('button', { name: '发出' }))
  await settle()
  fireEvent.click(page.getByRole('button', { name: '发出' }))
  await settle()
  expect(fake.sent.filter(each => each.name === 'do').map(each => each.body.request)).toEqual([
    'req-1',
    'req-1',
  ])
  const operation = page.container.querySelector('[data-omne-part="drb.operation"]')!
  expect(operation.querySelector('code')).toBeNull()
  expect(within(operation as HTMLElement).queryByRole('status')).toBeNull()
})

it('says an unknown end of an operation with an effect outside may be asked again with the same key, and asks with it', async () => {
  const answers = [
    { outcome: 'unknown' },
    { outcome: 'no-change', body: { call: 'c', result: null } },
  ]
  const { fake, page } = await opened('Spring', { do: () => answers.shift()! })
  await menu(page.getByRole('button', { name: 'drafts 能做的操作' }), '发出去')
  fireEvent.change(page.getByLabelText('路径'), { target: { value: 'b.md' } })
  fireEvent.click(page.getByRole('button', { name: '发出' }))
  await settle()
  expect(page.getByText('结果不知道')).toBeTruthy()
  expect(
    page.getByText('不知道它做了没有。再按一次发出会用同一个请求键问它的结局，不会重做。'),
  ).toBeTruthy()
  fireEvent.click(page.getByRole('button', { name: '发出' }))
  await settle()
  expect(fake.sent.filter(each => each.name === 'do').map(each => each.body.request)).toEqual([
    'req-1',
    'req-1',
  ])
  expect(page.queryByText('结果不知道')).toBeNull()
})

it('hands it to a session picked from those that can take it, none chosen by default, and closes when it is handed', async () => {
  const askedOf: string[] = []
  const picker: DrbSessionPicker = {
    list: async tenant => {
      askedOf.push(tenant)
      return {
        kind: 'listed',
        sessions: [
          { session: 'session-7', label: '写海报' },
          { session: 'session-8', label: '回信' },
        ],
      }
    },
  }
  const { fake, page } = await opened(
    'Spring',
    { use: () => ({ outcome: 'succeeded', body: {} }) },
    { sessions: readerOf(picker) },
  )
  fireEvent.click(page.getByRole('button', { name: '交给某个会话' }))
  await settle()
  // The picker is another module's: it is asked with the tenant as the shell writes it, which it reads itself.
  expect([...new Set(askedOf)]).toEqual([TENANT])
  const give = screen.getByRole('button', { name: '交给它' }) as HTMLButtonElement
  expect(give.disabled).toBe(true)
  fireEvent.click(screen.getByRole('radio', { name: /回信/ }))
  fireEvent.click(give)
  await settle()
  expect(fake.last('use')).toMatchObject({ drb: SPRING.id, session: 'session-8' })
  expect(screen.queryByRole('button', { name: '交给它' })).toBeNull()
  expect(screen.queryByText('那个会话下一轮起用它。')).toBeNull()
})

it('has no handing to a session without the picker, and says so when no session can take it', async () => {
  const without = await opened('Spring')
  expect(without.page.queryByRole('button', { name: '交给某个会话' })).toBeNull()
  cleanup()
  const none = await opened(
    'Spring',
    {},
    {
      sessions: readerOf({ list: async () => ({ kind: 'listed', sessions: [] }) }),
    },
  )
  fireEvent.click(none.page.getByRole('button', { name: '交给某个会话' }))
  await settle()
  expect(screen.getByText('没有能用它的会话：先开一个会话再交。')).toBeTruthy()
})

it('a session that cannot take it is said with the reason, and an answer that is not known says where to look', async () => {
  const picker: DrbSessionPicker = {
    list: async () => ({ kind: 'listed', sessions: [{ session: 'session-8', label: '回信' }] }),
  }
  const answers = [
    { outcome: 'invalid', body: refusal('not-usable', '那个会话已归档', '换一个会话') },
    { outcome: 'basis-unavailable' },
    { outcome: 'unknown' },
  ]
  const { fake, page } = await opened(
    'Spring',
    { use: () => answers.shift()! },
    { sessions: readerOf(picker) },
  )
  fireEvent.click(page.getByRole('button', { name: '交给某个会话' }))
  await settle()
  fireEvent.click(screen.getByRole('radio', { name: /回信/ }))
  for (const text of [
    '那个会话已归档。下一步：换一个会话',
    '这次没有交：服务暂时不可用，稍后再试。',
    '不知道交没交上。看「谁在用」里有没有那个会话。',
  ]) {
    fireEvent.click(screen.getByRole('button', { name: '交给它' }))
    await settle()
    expect(screen.getByText(text)).toBeTruthy()
  }
  expect(fake.sent.filter(each => each.name === 'use').map(each => each.body)).toEqual(
    Array(3).fill({
      tenant: expect.anything(),
      drb: SPRING.id,
      session: 'session-8',
      controlId: expect.any(String),
    }),
  )
  expect(screen.queryByText('那个会话下一轮起用它。')).toBeNull()
})

const HANDOFF_PICKER: DrbSessionPicker = {
  list: async () => ({
    kind: 'listed',
    sessions: [
      { session: 'session-7', label: '写海报' },
      { session: 'session-8', label: '回信' },
    ],
  }),
}
const HANDED = {
  ...VIEW,
  recent: [
    ...VIEW.recent,
    { seq: 2, at, by: person, what: { kind: 'handoff', to: 'session-8', input: 'req-1' } },
  ],
}

async function handing(script: Script, more: Partial<Parameters<typeof DrbPage>[0]> = {}) {
  const shown = await opened('Spring', script, { sessions: readerOf(HANDOFF_PICKER), ...more })
  await menu(shown.page.getByRole('button', { name: '更多' }), '请求接手…')
  return { ...shown, dialog: await screen.findByRole('dialog') }
}

const words = (text: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: '要它接手什么' }), {
    target: { value: text },
  })
const sendButton = () => screen.getByRole('button', { name: '请求接手' }) as HTMLButtonElement

it('asks a session picked from those that can take it to take the DRB over, with what to take over; sends only with both', async () => {
  let handed = false
  const { fake, page, dialog } = await handing({
    handoff: () => {
      handed = true
      return { outcome: 'succeeded', body: {} }
    },
    show: () => ({ outcome: 'succeeded', body: handed ? HANDED : VIEW }),
  })
  expect(
    within(dialog)
      .getAllByRole('radio')
      .map(row => row.textContent),
  ).toEqual(['写海报', '回信'])
  expect(sendButton().disabled).toBe(true)
  fireEvent.click(within(dialog).getByRole('radio', { name: '回信' }))
  expect(sendButton().disabled).toBe(true)
  words('   ')
  expect(sendButton().disabled).toBe(true)
  words('接着把海报的第二稿写完')
  expect(sendButton().disabled).toBe(false)
  fireEvent.click(sendButton())
  await settle()
  expect(fake.sent.filter(each => each.name === 'handoff').map(each => each.body)).toEqual([
    {
      tenant: expect.anything(),
      drb: SPRING.id,
      to: 'session-8',
      request: 'req-1',
      words: '接着把海报的第二稿写完',
    },
  ])
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(page.getByText(/^你请会话「回信」 接手 ·$/)).toBeTruthy()
})

it('asks again with the same request when it is not known whether it was handed, and a new opening has a new request', async () => {
  let id = 0
  const answers = [{ outcome: 'unknown' }, { outcome: 'succeeded', body: {} }]
  const { fake, dialog } = await handing(
    { handoff: () => answers.shift()! },
    { newId: () => `req-${(id += 1)}` },
  )
  fireEvent.click(within(dialog).getByRole('radio', { name: '写海报' }))
  words('回一封信')
  fireEvent.click(sendButton())
  await settle()
  expect(
    screen.getByText('不知道交没交上：再按「请求接手」用的是同一个请求，不会多交。'),
  ).toBeTruthy()
  expect(screen.getByRole('textbox', { name: '要它接手什么' })).toHaveProperty('disabled', true)
  fireEvent.click(sendButton())
  await settle()
  const requests = () =>
    fake.sent.filter(each => each.name === 'handoff').map(each => each.body.request)
  expect(requests()).toEqual(['req-1', 'req-1'])
  expect(screen.queryByRole('dialog')).toBeNull()
  answers.push({ outcome: 'succeeded', body: {} })
  await menu(screen.getByRole('button', { name: '更多' }), '请求接手…')
  const again = await screen.findByRole('dialog')
  fireEvent.click(within(again).getByRole('radio', { name: '写海报' }))
  words('再回一封')
  fireEvent.click(sendButton())
  await settle()
  expect(requests()).toEqual(['req-1', 'req-1', expect.not.stringMatching(/^req-1$/)])
})

it('a session that cannot take it over is said with the reason, and the panel stays open to pick another', async () => {
  const answers = [
    { outcome: 'invalid', body: refusal('not-able', '那个会话已归档', '换一个会话') },
    { outcome: 'denied' },
  ]
  const { dialog } = await handing({ handoff: () => answers.shift()! })
  fireEvent.click(within(dialog).getByRole('radio', { name: '回信' }))
  words('接着做')
  for (const text of ['那个会话已归档。下一步：换一个会话', '你没有权限做这件事。']) {
    fireEvent.click(sendButton())
    await settle()
    expect(screen.getByText(text)).toBeTruthy()
    expect(screen.getByRole('dialog')).toBeTruthy()
  }
  expect(screen.getByRole('textbox', { name: '要它接手什么' })).toHaveProperty('disabled', false)
})

it('has no asking to take over on a released DRB or without the picker, and says so when no session can', async () => {
  const without = await opened('Spring')
  fireEvent.pointerDown(without.page.getByRole('button', { name: '更多' }), { button: 0 })
  const items = () =>
    within(screen.getByRole('menu'))
      .getAllByRole('menuitem')
      .map(item => item.textContent)
  expect(items()).toEqual(['留下反馈…', '释放…'])
  cleanup()
  const none = await handing(
    {},
    { sessions: readerOf({ list: async () => ({ kind: 'listed', sessions: [] }) }) },
  )
  expect(within(none.dialog).getByText('没有能接手的会话：先开一个会话再请求。')).toBeTruthy()
  expect(sendButton().disabled).toBe(true)
  cleanup()
  const released = await drawn({}, { sessions: readerOf(HANDOFF_PICKER) })
  fireEvent.click(released.page.getByRole('button', { name: '已释放的' }))
  await settle()
  fireEvent.click(released.page.getByRole('button', { name: /Old/ }))
  await settle()
  fireEvent.pointerDown(released.page.getByRole('button', { name: '更多' }), { button: 0 })
  expect(items()).toEqual(['删除…'])
})

it('releases after the impact: only the groups it changes, what is unfinished, what stays; on a changed impact shows the new one', async () => {
  let basis = 'basis-1'
  const { fake, page } = await opened('Spring', {
    impact: () => ({ outcome: 'succeeded', body: { ...IMPACT, basis } }),
    release: body =>
      body.basis === basis
        ? { outcome: 'succeeded', body: { drb: RELEASED, pending: [] } }
        : {
            outcome: 'invalid',
            body: { ...refusal('impact-changed', 'changed', 'read again'), detail: { basis } },
          },
  })
  await menu(page.getByRole('button', { name: '更多' }), '释放…')
  const dialog = await screen.findByRole('dialog')
  for (const said of [
    '在用它的会话一个会话',
    '订了它的会话一个会话',
    '1 次经它发出的调用还没有结局',
    '成员指向的目录与里面的文件',
  ])
    expect([said, dialog.textContent?.includes(said)]).toEqual([said, true])
  for (const unsaid of ['打算用它的日程', '没有。', 'session-7', 'session-8', 'call-3'])
    expect([unsaid, dialog.textContent?.includes(unsaid)]).toEqual([unsaid, false])
  basis = 'basis-2'
  fireEvent.click(within(dialog).getByRole('button', { name: '释放' }))
  await settle()
  expect(fake.last('release')).toMatchObject({ basis: 'basis-1' })
  expect(within(dialog).getByText('确认之后影响变了：下面是新的影响，看过再确认。')).toBeTruthy()
  expect(fake.names().filter(name => name === 'impact')).toHaveLength(2)
  fireEvent.click(within(dialog).getByRole('button', { name: '释放' }))
  await settle()
  expect(fake.last('release')).toMatchObject({ basis: 'basis-2' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('offers delete only on a released one, says it cannot be undone, and sends only after the person says so', async () => {
  const open = await opened('Spring')
  fireEvent.pointerDown(open.page.getByRole('button', { name: '更多' }), {
    button: 0,
    ctrlKey: false,
  })
  expect(
    within(await screen.findByRole('menu')).queryByRole('menuitem', { name: '删除…' }),
  ).toBeNull()
  cleanup()
  const deleting = { ...IMPACT, action: 'delete', basis: 'basis-d' }
  const { fake, page } = await drawn({
    impact: () => ({ outcome: 'succeeded', body: deleting }),
    delete: () => ({ outcome: 'succeeded', body: { drb: RELEASED, pending: [] } }),
  })
  fireEvent.click(page.getByRole('button', { name: '已释放的' }))
  await settle()
  fireEvent.click(page.getByRole('button', { name: /Old/ }))
  await settle()
  await menu(page.getByRole('button', { name: '更多' }), '删除…')
  const dialog = await screen.findByRole('dialog')
  expect(dialog.textContent).toContain('删除之后不能恢复')
  const confirm = within(dialog).getByRole('button', { name: '删除' }) as HTMLButtonElement
  expect(confirm.disabled).toBe(true)
  fireEvent.click(within(dialog).getByRole('checkbox'))
  expect(confirm.disabled).toBe(false)
  fireEvent.click(confirm)
  await settle()
  expect(fake.last('delete')).toMatchObject({ drb: RELEASED.id, basis: 'basis-d' })
  expect(page.getByText('选一份 DRB 看它的成员与谁在用。')).toBeTruthy()
})

it('reads the list and the open one again when the server says they may have changed', async () => {
  const { fake } = await opened('Spring')
  const before = [
    fake.names().filter(n => n === 'list').length,
    fake.names().filter(n => n === 'show').length,
  ]
  fake.change()
  await settle()
  expect([
    fake.names().filter(n => n === 'list').length - before[0]!,
    fake.names().filter(n => n === 'show').length - before[1]!,
  ]).toEqual([1, 1])
})

it('says where each handoff went, opens the round that took it, keeps a handoff that fell out of the recent entries, and shows remarks among them', async () => {
  const handoff = (seq: number, to: string, fate: unknown) => ({
    seq,
    at,
    by: person,
    what: { kind: 'handoff', to, input: `req-${String(seq)}` },
    fate,
  })
  const older = handoff(2, 'session-7', { kind: 'ended', outcome: 'completed', run: 'run-2' })
  const waiting = handoff(5, 'session-8', { kind: 'waiting', returnedFrom: null })
  const said = { seq: 4, at, by: person, member: null, words: '日期是 12 号', request: null }
  const opens: (readonly [string, string | undefined])[] = []
  const { page } = await opened(
    'Spring',
    {
      show: () => ({
        outcome: 'succeeded',
        body: { ...VIEW, recent: [waiting], handoffs: [older, waiting], notes: [said] },
      }),
    },
    {
      sessions: readerOf(HANDOFF_PICKER),
      onOpenSession: (session: string, run?: string) => opens.push([session, run]),
    },
  )
  const lines = within(page.getByRole('region', { name: '经手记录' }))
    .getAllByRole('listitem')
    .map(item => item.textContent)
  expect(lines.map(text => text?.split(' · ').slice(0, -1).join(' · '))).toEqual([
    expect.stringMatching(/接手 · 处理完了$/u),
    '你留了反馈：日期是 12 号',
    expect.stringMatching(/接手 · 在等$/u),
  ])
  const buttons = page.getAllByRole('button', { name: '打开这次处理' })
  expect(buttons).toHaveLength(1)
  fireEvent.click(buttons[0]!)
  expect(opens).toEqual([['session-7', 'run-2']])
})

it('says of a handoff whose work was handed on that it goes on in that session, and opens that one', async () => {
  const fate = { kind: 'working', run: 'run-2', session: 'session-8' }
  const what = { kind: 'handoff', to: 'session-7', input: 'req-1' }
  const opens: (readonly [string, string | undefined])[] = []
  const { page } = await opened(
    'Spring',
    {
      show: () => ({
        outcome: 'succeeded',
        body: { ...VIEW, recent: [{ seq: 2, at, by: person, what, fate }] },
      }),
    },
    { onOpenSession: (session: string, run?: string) => opens.push([session, run]) },
  )
  expect(page.getByText(/接手 · 在.*里接着做/u)).toBeTruthy()
  fireEvent.click(page.getByRole('button', { name: '打开这次处理' }))
  expect(opens).toEqual([['session-8', undefined]])
})

it('leaves a remark on the whole DRB or one member under one request key, and reads the page again', async () => {
  const { fake, page } = await opened('Spring', {
    note: () => ({ outcome: 'succeeded', body: { seq: 9 } }),
  })
  await menu(page.getByRole('button', { name: '更多' }), '留下反馈…')
  const dialog = await screen.findByRole('dialog')
  const leave = () => screen.getByRole('button', { name: '留下' }) as HTMLButtonElement
  expect(leave().disabled).toBe(true)
  fireEvent.change(within(dialog).getByRole('textbox', { name: '反馈' }), {
    target: { value: '日期是 12 号' },
  })
  fireEvent.click(leave())
  await settle()
  expect(fake.sent.filter(each => each.name === 'note').map(each => each.body)).toEqual([
    {
      tenant: expect.anything(),
      drb: SPRING.id,
      member: null,
      words: '日期是 12 号',
      request: expect.any(String),
    },
  ])
  expect(screen.queryByRole('dialog')).toBeNull()
})

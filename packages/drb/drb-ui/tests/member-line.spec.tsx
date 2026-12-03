// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { DrbPage } from '../src/view/drb-page.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { scriptedClient, type Script } from './fixtures/fake-client.ts'
import { at, MEMBERS, SPRING, TENANT, VIEW } from './fixtures/samples.ts'

const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 0)))
const LISTED: Script = { list: () => ({ outcome: 'succeeded', body: { drbs: [SPRING] } }) }

beforeAll(stubAnimation)
afterEach(cleanup)

const mail = {
  id: 'm3',
  ref: { kind: 'mail', identity: 't1' },
  role: { name: '往来', purpose: '' },
}
const KEEP = {
  name: 'keep',
  summary: 'Keep one version: a new file named by name with the time before its extension.',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'The name of the file.' },
      text: { type: 'string' },
      from: { type: 'object', properties: { member: { type: 'string' } } },
    },
    required: ['name'],
  },
  effect: 'external',
  conditions: [],
}
const SUMMARIZE = { ...KEEP, name: 'summarize', summary: 'Summarize the thread for the reader.' }
const watched = {
  state: 'observable',
  source: 'mcp.mail',
  filter: null,
  subscriptions: [{ type: 'reply.received' }],
  standing: { state: 'watching' },
}
const line = (over: object) => ({
  member: mail,
  resolved: { state: 'found', title: 't1', describe: '一组往来' },
  availability: { state: 'ready' },
  operations: { state: 'unsupported', reason: 'read only' },
  changes: watched,
  ...over,
})
const viewOf = (members: readonly object[], follows: readonly object[] = []) => ({
  ...VIEW,
  drb: { ...SPRING, definition: { ...SPRING.definition, members: [...MEMBERS, mail] } },
  members,
  follows,
})

type More = Partial<Parameters<typeof DrbPage>[0]>
async function opened(view: object, script: Script = {}, more: More = {}) {
  const fake = scriptedClient({
    ...LISTED,
    show: () => ({ outcome: 'succeeded', body: view }),
    ...script,
  })
  const page = render(
    <DrbPage client={fake.client} tenant={TENANT} newId={() => 'req-1'} {...more} />,
  )
  await settle()
  fireEvent.click(page.getByRole('button', { name: /Spring/ }))
  await settle()
  return { fake, page }
}
const member = (name: string) => within(screen.getByLabelText(`成员 ${name}`))
async function menuOf(name: string) {
  const button = screen.getByRole('button', { name: `${name} 能做的操作` })
  fireEvent.pointerDown(button, { button: 0, ctrlKey: false })
  return within(await screen.findByRole('menu'))
}
/** What the menu of a member lists; the menu is closed again. */
async function itemsOf(name: string) {
  const menu = await menuOf(name)
  const listed = menu.getAllByRole('menuitem').map((item: HTMLElement) => item.textContent)
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
  await settle()
  return listed
}

it('says of each member whether its changes can be followed: to follow, only to read, or not at all', async () => {
  await opened(
    viewOf([
      line({}),
      line({ member: MEMBERS[0], changes: { state: 'query-only', how: 'read it again' } }),
      line({ member: MEMBERS[1], changes: { state: 'unsupported', reason: 'none' } }),
    ]),
  )
  expect(member('往来').getByText('能订')).toBeTruthy()
  expect(member('drafts').getByText('只能查')).toBeTruthy()
  expect(member('archive').getByText('订不了')).toBeTruthy()
  expect(screen.queryByText(/read it again|none/u)).toBeNull()
})

it('the person follows a member from its menu, sees it is followed, and ends it there', async () => {
  let follows: object[] = []
  const done = (now: object[]) => () => {
    follows = now
    return { outcome: 'succeeded', body: { following: now.length, waiting: [] } }
  }
  const mine = { recipient: { kind: 'person' }, member: ['m3'], level: 'weak' }
  const { fake } = await opened(
    {},
    {
      show: () => ({ outcome: 'succeeded', body: viewOf([line({})], follows) }),
      follow: done([mine]),
      unfollow: done([]),
    },
  )
  expect(await itemsOf('往来')).toEqual(['订它的变化', '留反馈…'])
  fireEvent.click((await menuOf('往来')).getByRole('menuitem', { name: '订它的变化' }))
  await settle()
  expect(fake.last('follow')).toMatchObject({ drb: SPRING.id, member: 'm3' })
  expect(Object.keys(fake.last('follow')).sort()).toEqual(['drb', 'member', 'tenant'])
  expect(member('往来').getByText('你订着')).toBeTruthy()
  expect(await itemsOf('往来')).toEqual(['退订', '留反馈…'])
  fireEvent.click((await menuOf('往来')).getByRole('menuitem', { name: '退订' }))
  await settle()
  expect(fake.last('unfollow')).toMatchObject({ drb: SPRING.id, member: 'm3' })
  expect(member('往来').getByText('能订')).toBeTruthy()
})

it('a follow of a session or of the whole DRB is not the person following this member', async () => {
  const others = [
    { recipient: { kind: 'session', consumer: 's1' }, member: ['m3'], level: 'weak' },
    { recipient: { kind: 'person' }, member: null, level: 'weak' },
    { recipient: { kind: 'person' }, member: ['m1'], level: 'weak' },
  ]
  await opened(viewOf([line({})], others))
  expect(member('往来').getByText('能订')).toBeTruthy()
})

it('a follow that was refused or not answered is told at the member, and nothing is drawn as followed', async () => {
  const refusal = { code: 'unsupported', reason: 'none', next: 'show says how' }
  const { page } = await opened(viewOf([line({})]), {
    follow: () => ({ outcome: 'invalid', body: refusal }),
  })
  fireEvent.click((await menuOf('往来')).getByRole('menuitem', { name: '订它的变化' }))
  await settle()
  expect(page.getAllByRole('alert').map(each => each.textContent)).toContain(
    '这一样成员现在做不了这件事。',
  )
  expect(member('往来').getByText('能订')).toBeTruthy()
})

it('says when the watching of a member broke and since when; watching as usual says nothing', async () => {
  const broken = { ...watched, standing: { state: 'interrupted', since: at, reason: 'socket' } }
  await opened(viewOf([line({ changes: broken })]))
  const row = member('往来')
  expect(row.getByText('已断开')).toBeTruthy()
  expect(row.getByText(/之后的变化收不到/u)).toBeTruthy()
  expect(screen.queryByText(/socket/u)).toBeNull()
  cleanup()
  await opened(viewOf([line({})]))
  expect(screen.queryByText('已断开')).toBeNull()
})

it('when it cannot tell now, says what it last was and when that was verified', async () => {
  const lastKnown = { state: 'ready', at }
  await opened(
    viewOf([
      line({ availability: { state: 'basis-unavailable', reason: 'timeout', lastKnown } }),
      line({
        member: MEMBERS[0],
        availability: {
          state: 'unavailable',
          reason: 'down',
          lastKnown: { state: 'missing', at },
        },
      }),
      line({ member: MEMBERS[1], availability: { state: 'basis-unavailable', reason: 'boom' } }),
    ]),
  )
  expect(member('往来').getByText(/此刻问不到；最后一次核实是/u)).toBeTruthy()
  expect(member('往来').getByText('可用')).toBeTruthy()
  expect(member('drafts').getByText(/最后一次核实是缺条件/u)).toBeTruthy()
  expect(member('archive').getByText('此刻问不到，稍后再试。')).toBeTruthy()
  expect(screen.queryByText(/timeout|down|boom/u)).toBeNull()
})

it('a missing condition has a place to go when the assembly gives one for the kind, and only words when it gives none', async () => {
  const gone: string[] = []
  const missing = { state: 'missing', condition: 'a grant', next: 'grant it in the settings' }
  const placeOf = (ref: { kind: string; identity: string }) =>
    ref.kind === 'mail' ? () => gone.push(ref.identity) : undefined
  await opened(
    viewOf([
      line({ availability: missing }),
      line({
        member: MEMBERS[0],
        availability: { state: 'missing', condition: '目录没授权', next: '去工作区页授权' },
      }),
    ]),
    {},
    { placeOf },
  )
  expect(member('往来').getByText('缺条件')).toBeTruthy()
  expect(screen.queryByText(/a grant|grant it/u)).toBeNull()
  fireEvent.click(member('往来').getByRole('button', { name: '去补上' }))
  expect(gone).toEqual(['t1'])
  expect(member('drafts').getByText('缺 目录没授权：去工作区页授权')).toBeTruthy()
  expect(member('drafts').queryByRole('button', { name: '去补上' })).toBeNull()
})

it('lists what a member can do by what it asks for in the words of the page, never by a text written for the model', async () => {
  const operations = { state: 'supported', list: [KEEP, SUMMARIZE] }
  await opened(viewOf([line({ operations, changes: { state: 'unsupported', reason: '' } })]))
  expect(await itemsOf('往来')).toEqual(['存一版', 'summarize', '留反馈…'])
})

it('leaving a remark from a member opens it on that member', async () => {
  const { fake } = await opened(viewOf([line({})]), {
    note: () => ({ outcome: 'succeeded', body: { seq: 9 } }),
  })
  fireEvent.click((await menuOf('往来')).getByRole('menuitem', { name: '留反馈…' }))
  await settle()
  const panel = within(screen.getByRole('dialog'))
  expect(panel.getByRole('radio', { name: '往来' }).getAttribute('aria-checked')).toBe('true')
  fireEvent.change(panel.getByRole('textbox', { name: '反馈' }), { target: { value: '主色再暖' } })
  fireEvent.click(panel.getByRole('button', { name: '留下' }))
  await settle()
  expect(fake.last('note')).toMatchObject({ member: 'm3', words: '主色再暖' })
})

it('a form takes the plain fields of an operation and leaves out an optional one a person cannot type', async () => {
  const operations = { state: 'supported', list: [KEEP] }
  const { fake } = await opened(viewOf([line({ operations })]), {
    do: () => ({ outcome: 'succeeded', body: { call: 'call-1', result: null } }),
  })
  fireEvent.click((await menuOf('往来')).getByRole('menuitem', { name: '存一版' }))
  await settle()
  const form = within(screen.getByRole('group', { name: '存一版' }))
  expect(form.getAllByRole('textbox')).toHaveLength(2)
  fireEvent.change(form.getByRole('textbox', { name: '名字' }), { target: { value: '海报.md' } })
  fireEvent.change(form.getByRole('textbox', { name: /^内容/u }), { target: { value: '稿' } })
  fireEvent.click(form.getByRole('button', { name: '发出' }))
  await settle()
  expect(fake.last('do')).toMatchObject({ operation: 'm3.keep', request: 'req-1' })
  expect(JSON.stringify(fake.last('do').input)).toContain('海报.md')
})

it('a released DRB draws its members without anything to do on them', async () => {
  await opened({ ...viewOf([line({})]), standing: 'released' })
  expect(screen.queryByRole('button', { name: '往来 能做的操作' })).toBeNull()
})

it('while a handoff shown is waiting or being worked on the page reads again by itself, and stops once it ended', async () => {
  const handoff = (fate: object) => ({
    seq: 2,
    at,
    by: { kind: 'person', principal: 'p1' },
    what: { kind: 'handoff', to: 'session-8', input: 'req-1' },
    fate,
  })
  let reads = 0
  const fake = scriptedClient({
    ...LISTED,
    show: () => {
      reads += 1
      const fate =
        reads < 3
          ? { kind: 'working', run: 'run-1' }
          : { kind: 'ended', outcome: 'completed', run: 'run-1' }
      return { outcome: 'succeeded', body: { ...VIEW, recent: [...VIEW.recent, handoff(fate)] } }
    },
  })
  const page = render(
    <DrbPage client={fake.client} tenant={TENANT} newId={() => 'req-1'} followMs={20} />,
  )
  await settle()
  fireEvent.click(page.getByRole('button', { name: /Spring/ }))
  await settle()
  expect(page.getByText(/接手 · 正在处理/u)).toBeTruthy()
  // Each wait is one act: what the timer asked for while it lasted is drawn when it ends.
  const wait = () => act(() => new Promise(resolve => setTimeout(resolve, 60)))
  await wait()
  await wait()
  expect(page.getByText(/接手 · 处理完了/u)).toBeTruthy()
  const settled = reads
  await wait()
  await wait()
  expect([settled, reads]).toEqual([3, 3])
})

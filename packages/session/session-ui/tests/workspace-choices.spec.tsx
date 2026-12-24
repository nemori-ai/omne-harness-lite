// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeAll, expect, it } from 'vitest'
import type { DrbChoiceSource, WorkspaceChoiceSource } from '../src/cordis.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'
import { listed, listPage, page } from './fixtures/frames.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const BLOG = { workspace: 'wsp_blog', instance: 'wsi_blog' }
const SHOP = { workspace: 'wsp_shop', instance: 'wsi_shop' }
const OLD = { workspace: 'wsp_old', instance: 'wsi_old' }
const at = (target: typeof BLOG) => ({ kind: 'workspace', ...target })

const list: WorkspaceChoiceSource = {
  list: async () => ({
    kind: 'listed',
    choices: [
      { ...BLOG, label: 'blog', selectable: true, note: null },
      { ...SHOP, label: 'shop', selectable: true, note: null },
      { ...OLD, label: 'old', selectable: false, note: '实例用不了' },
    ],
  }),
}

beforeAll(() => {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  })
})
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const picker = () => screen.queryByRole('button', { name: '新会话的工作区' })
const newRow = () => document.querySelector('.omne-sessions-new-row')
async function placeMenu(): Promise<HTMLElement> {
  fireEvent.pointerDown(picker()!, { button: 0, ctrlKey: false })
  await settle()
  return screen.getByRole('menu')
}
const chooser = () =>
  within(document.querySelector<HTMLElement>('.omne-composer')!).queryByRole('combobox', {
    name: '工作区',
  })
const holderOf = (root: Context) => providerOf(root, TAKEN.workspaceChoices)

async function pickOption(trigger: HTMLElement, name: RegExp): Promise<void> {
  fireEvent.keyDown(trigger, { key: 'Enter' })
  fireEvent.click(await screen.findByRole('option', { name }))
  await settle()
}

async function openFromList(
  fake: FakeClient,
  name: string,
  selection: Record<string, unknown>,
): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page([], '1') })
  await settle()
  const read = await fake.next('read-resource-selection')
  read.answer({
    outcome: 'succeeded',
    body: { revision: '1', reason: null, roots: [], ...selection },
  })
  await settle()
}

async function opened(fake: FakeClient, selection: Record<string, unknown>): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: '新建会话' }))
  ;(await fake.next('create-session')).answer({
    outcome: 'succeeded',
    body: { session: 'ses_a', recovered: false },
  })
  await settle()
  const read = await fake.next('read-resource-selection')
  expect(read.body).toMatchObject({ session: 'ses_a' })
  read.answer({
    outcome: 'succeeded',
    body: { revision: '1', reason: null, roots: [], ...selection },
  })
  await settle()
}

it('nobody lists workspaces: the interface is whole, the composer names the directory, a new session names none', async () => {
  const fake = createFakeClient()
  const { shell } = await mountModule(fake.client, TENANT)
  await settle()
  expect(shell.items('pages').map(item => item.id)).toEqual(['conversation', 'history-search'])
  expect(picker()).toBeNull()
  await opened(fake, { resource: null, state: 'default', directory: '/srv/default' })
  expect(fake.calls.find(call => call.operation === 'create-session')?.body).toEqual({
    createCallId: expect.any(String),
    purpose: '',
  })
  expect(screen.getByText('工作目录：/srv/default')).toBeTruthy()
  expect(chooser()).toBeNull()
  expect(document.querySelector('.omne-session-workspace [role="status"]')).toBeNull()
})

it('a list is handed over: a new session starts in the instance picked; taken away: the rest stays', async () => {
  const fake = createFakeClient()
  const { root, shell } = await mountModule(fake.client, TENANT)
  let withdraw: () => void = () => {}
  await act(async () => {
    withdraw = holderOf(root).attach(list)
  })
  await settle()
  expect(picker()!.closest('.omne-sessions-new-row')).toBe(newRow())
  expect(newRow()?.children).toHaveLength(2)
  const menu = await placeMenu()
  const radios = within(menu).getAllByRole('menuitemradio')
  expect(radios.map(item => [item.textContent, item.getAttribute('aria-checked')])).toEqual([
    ['不选工作区', 'true'],
    ['blog', 'false'],
    ['shop', 'false'],
    ['old（实例用不了）', 'false'],
  ])
  expect(radios[3]?.getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'shop' }))
  await settle()
  expect(newRow()?.querySelector('.omne-sessions-new-place')?.textContent).toBe('shop')
  fireEvent.click(screen.getByRole('button', { name: '新建会话' }))
  const create = await fake.next('create-session')
  expect(create.body).toEqual({ createCallId: expect.any(String), purpose: '', resource: at(SHOP) })

  await act(async () => {
    withdraw()
  })
  await settle()
  expect(picker()).toBeNull()
  expect(shell.items('sidebar').map(item => item.id)).toEqual(['session-list', 'archived-sessions'])
  expect(shell.items('pages').map(item => item.id)).toEqual(['conversation', 'history-search'])
})

it('a session whose workspaces were all taken away says so, and can still be set to work without one', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  await act(async () => {
    holderOf(root).attach(list)
  })
  const emptied = { resource: null, state: 'default', directory: '/srv/default', emptied: true }
  await opened(fake, emptied)
  expect(chooser()!.textContent).toContain('没有工作区')
  expect(screen.getByText('读写都不许；要不限目录，选「不选工作区」')).toBeTruthy()
  await pickOption(chooser()!, /不选工作区/u)
  expect((await fake.next('select-resource')).body).toMatchObject({ resource: null })
})

it('the composer shows where the session works and changes it, to another instance or to none', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  await act(async () => {
    holderOf(root).attach(list)
  })
  await opened(fake, { resource: at(BLOG), state: 'attached', directory: '/srv/blog' })
  expect(screen.getByText('工作目录：/srv/blog')).toBeTruthy()
  expect(chooser()!.textContent).toContain('blog')

  await pickOption(chooser()!, /shop/u)
  const moved = await fake.next('select-resource')
  expect(moved.body).toEqual({
    tenant: expect.anything(),
    session: 'ses_a',
    controlId: expect.any(String),
    resource: at(SHOP),
  })
  moved.answer({ outcome: 'succeeded', body: { controlId: 'c', directory: '/srv/shop' } })
  await settle()
  const reread = await fake.next('read-resource-selection')
  reread.answer({
    outcome: 'succeeded',
    body: {
      resource: at(SHOP),
      state: 'attached',
      directory: '/srv/shop',
      roots: [],
      reason: null,
      revision: '2',
    },
  })
  await settle()
  expect(screen.queryByText(/已换到/u)).toBeNull()
  expect(screen.getByText('工作目录：/srv/shop')).toBeTruthy()
  fireEvent.keyDown(chooser()!, { key: 'Enter' })
  expect((await screen.findAllByRole('option')).map(option => option.textContent)).toEqual([
    '不选工作区',
    'blog',
    'shop',
    'old（实例用不了）',
  ])
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  await settle()

  await pickOption(chooser()!, /不选工作区/u)
  const cleared = await fake.next('select-resource')
  expect(cleared.body).toMatchObject({ session: 'ses_a', resource: null })
  cleared.answer({ outcome: 'succeeded', body: { controlId: 'c', directory: null } })
  await settle()
  ;(await fake.next('read-resource-selection')).answer({
    outcome: 'succeeded',
    body: {
      resource: null,
      state: 'default',
      directory: '/srv/default',
      roots: [],
      reason: null,
      revision: '3',
    },
  })
  await settle()
  expect(chooser()!.textContent).toContain('不选工作区')
  expect(screen.getByText('工作目录：/srv/default')).toBeTruthy()
  fireEvent.keyDown(chooser()!, { key: 'Enter' })
  expect((await screen.findAllByRole('option')).map(option => option.textContent)).toEqual([
    '不选工作区',
    'blog',
    'shop',
    'old（实例用不了）',
  ])
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  await settle()

  await pickOption(chooser()!, /blog/u)
  ;(await fake.next('select-resource')).answer({
    outcome: 'invalid',
    body: { reason: 'not-permitted' },
  })
  await settle()
  ;(await fake.next('read-resource-selection')).answer({ outcome: 'unknown' })
  await settle()
  expect(screen.getByText('没有换：没有在这个工作区里工作的权限')).toBeTruthy()
  expect(screen.getByText('工作目录读不到：没有收到答复。')).toBeTruthy()
})

it('an instance it cannot work in now is said, and one nobody offers any more stays shown', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  await act(async () => {
    holderOf(root).attach({ list: async () => ({ kind: 'listed', choices: [] }) })
  })
  await opened(fake, {
    resource: at(OLD),
    state: 'unusable',
    directory: null,
    roots: [],
    reason: 'not-permitted',
  })
  const said = screen.getByText('工作区用不了：没有在这个工作区里工作的权限')
  expect(said.textContent).not.toMatch(/隔离|保证/u)
  expect(picker()).toBeNull()
  expect(chooser()!.textContent).toContain(OLD.instance)
  fireEvent.keyDown(chooser()!, { key: 'Enter' })
  const kept = await screen.findByRole('option', { name: new RegExp(OLD.instance, 'u') })
  expect([kept.getAttribute('aria-disabled'), kept.textContent]).toEqual([
    'true',
    `${OLD.instance}（不在现在的列表里）`,
  ])
})

it('another session opened in the same page reads its own place, and what was said goes', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  await act(async () => {
    holderOf(root).attach(list)
  })
  ;(await fake.next('list-sessions')).answer(
    listPage([listed('ses_a', '甲'), listed('ses_b', '乙')]),
  )
  await settle()
  await openFromList(fake, '甲', { resource: at(BLOG), state: 'attached', directory: '/srv/blog' })
  await pickOption(chooser()!, /shop/u)
  ;(await fake.next('select-resource')).answer({ outcome: 'archived', body: {} })
  await settle()
  ;(await fake.next('read-resource-selection')).answer({
    outcome: 'succeeded',
    body: {
      resource: at(BLOG),
      state: 'attached',
      directory: '/srv/blog',
      roots: [],
      reason: null,
      revision: '2',
    },
  })
  await settle()
  expect(screen.getByText('没有换：会话已归档')).toBeTruthy()
  await openFromList(fake, '乙', { resource: at(SHOP), state: 'attached', directory: '/srv/shop' })
  expect(screen.getByText('工作目录：/srv/shop')).toBeTruthy()
  expect(screen.queryByText('没有换：会话已归档')).toBeNull()
})

it('while the session protocol is away the module is not adopted, whatever is provided to it', async () => {
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT)
  await mounted.withdraw()
  expect(mounted.shell.items('sidebar')).toEqual([])
  expect(mounted.shell.adoption('session-ui')).toMatchObject({ kind: 'unavailable' })
  await act(async () => {
    holderOf(mounted.root).attach({ list: async () => ({ kind: 'listed', choices: [] }) })
  })
  await settle()
  expect(mounted.shell.adoption('session-ui')).toMatchObject({ kind: 'unavailable' })
})

const DRB = { kind: 'drb', drb: 'drb_00000000000000000000000001' }

const ROOTS = [
  { member: 'repo', directory: '/srv/drb/repo' },
  { member: 'notes', directory: '/srv/drb/notes' },
]
const OTHER = 'drb_00000000000000000000000002'
const drbs = (title: (drb: string) => Promise<string | null>): DrbChoiceSource => ({
  list: async () => ({
    kind: 'listed',
    choices: [
      { drb: DRB.drb, label: '写论文', selectable: true, note: null },
      { drb: OTHER, label: '修房子', selectable: true, note: null },
    ],
  }),
  title: async (_tenant, drb) => title(drb),
})
const optionTexts = async (trigger: HTMLElement) => {
  fireEvent.keyDown(trigger, { key: 'Enter' })
  const options = await screen.findAllByRole('option')
  const texts = options.map(option => [option.textContent, option.getAttribute('aria-disabled')])
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  await settle()
  return texts
}

it('nobody lists DRBs: a session at one is named by its identity, its first root is the directory, every root is in the hint', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  await act(async () => {
    holderOf(root).attach(list)
  })
  await opened(fake, { resource: DRB, state: 'drb', directory: '/srv/drb/repo', roots: ROOTS })
  const place = screen.getByText('工作目录：/srv/drb/repo')
  expect(place.getAttribute('title')).toBe('repo：/srv/drb/repo\nnotes：/srv/drb/notes')
  expect(chooser()!.textContent).toBe(`DRB ${DRB.drb}`)
  expect(await optionTexts(chooser()!)).toEqual([
    ['不选工作区', null],
    ['blog', null],
    ['shop', null],
    ['old（实例用不了）', 'true'],
    [`DRB ${DRB.drb}（不在现在的列表里）`, 'true'],
  ])
})

it('DRBs are listed beside workspaces: the composer writes the title, and a DRB is selected as a workspace is', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  await act(async () => {
    holderOf(root).attach(list)
    providerOf(root, TAKEN.drbChoices).attach(drbs(async () => '写论文'))
  })
  await opened(fake, { resource: DRB, state: 'drb', directory: '/srv/drb/repo', roots: ROOTS })
  expect(chooser()!.textContent).toBe('写论文')
  expect(screen.getByText('工作目录：/srv/drb/repo')).toBeTruthy()
  expect(await optionTexts(chooser()!)).toEqual([
    ['不选工作区', null],
    ['blog', null],
    ['shop', null],
    ['old（实例用不了）', 'true'],
    ['写论文', null],
    ['修房子', null],
  ])
  await pickOption(chooser()!, /修房子/u)
  const moved = await fake.next('select-resource')
  expect(moved.body).toEqual({
    tenant: expect.anything(),
    session: 'ses_a',
    controlId: expect.any(String),
    resource: { kind: 'drb', drb: OTHER },
  })
  moved.answer({ outcome: 'invalid', body: { reason: 'not-in-use' } })
  await settle()
  ;(await fake.next('read-resource-selection')).answer({
    outcome: 'succeeded',
    body: {
      resource: DRB,
      state: 'drb',
      directory: '/srv/drb/repo',
      roots: ROOTS,
      reason: null,
      revision: '2',
    },
  })
  await settle()
  expect(screen.getByText('没有换：这份 DRB 不在用')).toBeTruthy()
  await pickOption(chooser()!, /blog/u)
  expect((await fake.next('select-resource')).body).toMatchObject({ resource: at(BLOG) })
})

it('a session at a DRB opens that DRB where the assembly says its page is; at a workspace, or without such a place, there is nothing to open', async () => {
  const fake = createFakeClient()
  const place = (drb: string) => ({ page: 'drbs', subject: drb })
  const { root, shell } = await mountModule(fake.client, TENANT, { drbPlace: place })
  const gone: unknown[] = []
  shell.navigate = (page: string, subject?: string) => void gone.push([page, subject])
  await act(async () => {
    holderOf(root).attach(list)
    providerOf(root, TAKEN.drbChoices).attach(drbs(async () => '写论文'))
  })
  await opened(fake, { resource: DRB, state: 'drb', directory: '/srv/drb/repo', roots: ROOTS })
  gone.length = 0
  fireEvent.click(screen.getByRole('button', { name: '打开这份 DRB' }))
  expect(gone).toEqual([['drbs', DRB.drb]])
  cleanup()
  const plain = createFakeClient()
  const other = await mountModule(plain.client, TENANT, { drbPlace: place })
  await act(async () => void holderOf(other.root).attach(list))
  await opened(plain, { resource: at(BLOG), state: 'attached', directory: '/srv/blog' })
  expect(screen.queryByRole('button', { name: '打开这份 DRB' })).toBeNull()
  cleanup()
  const bare = createFakeClient()
  const none = await mountModule(bare.client, TENANT)
  await act(async () => {
    providerOf(none.root, TAKEN.drbChoices).attach(drbs(async () => '写论文'))
  })
  await opened(bare, { resource: DRB, state: 'drb', directory: '/srv/drb/repo', roots: ROOTS })
  expect(screen.queryByRole('button', { name: '打开这份 DRB' })).toBeNull()
})

it('an archived session shows what it works in, and offers no other', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  await act(async () => void holderOf(root).attach(list))
  await opened(fake, { resource: at(BLOG), state: 'attached', directory: '/srv/blog' })
  expect(chooser()).not.toBeNull()
  fireEvent.pointerDown(screen.getByRole('button', { name: '更多' }), { button: 0 })
  await settle()
  fireEvent.click(screen.getByRole('menuitem', { name: '归档' }))
  ;(await fake.next('archive-session')).answer({
    outcome: 'succeeded',
    body: { controlId: 'c', recalled: false },
  })
  await settle()
  expect(document.querySelector('.omne-composer')).toBeNull()
  expect(screen.queryByRole('combobox', { name: '工作区' })).toBeNull()
  expect(document.querySelector('.omne-session-workspace')?.textContent).toBe('工作目录：/srv/blog')
})

it('the title of the DRB cannot be read: the composer writes its identity', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  await act(async () => {
    providerOf(root, TAKEN.drbChoices).attach(drbs(async () => null))
  })
  await opened(fake, {
    resource: DRB,
    state: 'drb',
    directory: '/srv/drb/repo',
    roots: ROOTS.slice(0, 1),
  })
  expect(chooser()!.textContent).toBe(`DRB ${DRB.drb}`)
  expect(screen.getByText('工作目录：/srv/drb/repo').getAttribute('title')).toBe(
    '工作目录：/srv/drb/repo',
  )
})

it('a new session can start at a DRB picked beside the workspaces', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  await act(async () => {
    providerOf(root, TAKEN.drbChoices).attach(drbs(async () => null))
  })
  await settle()
  const menu = await placeMenu()
  expect(
    within(menu)
      .getAllByRole('menuitemradio')
      .map(item => item.textContent),
  ).toEqual(['不选工作区', '写论文', '修房子'])
  expect(within(menu).getByText('DRB')).toBeTruthy()
  fireEvent.click(within(menu).getByRole('menuitemradio', { name: '修房子' }))
  await settle()
  expect(newRow()?.querySelector('.omne-sessions-new-place')?.textContent).toBe('修房子')
  fireEvent.click(screen.getByRole('button', { name: /新建会话/u }))
  expect((await fake.next('create-session')).body).toEqual({
    createCallId: expect.any(String),
    purpose: '',
    resource: { kind: 'drb', drb: OTHER },
  })
})

it('a DRB that cannot be used is said with its reason, not as no workspace', async () => {
  const fake = createFakeClient()
  await mountModule(fake.client, TENANT)
  await settle()
  await opened(fake, { resource: DRB, state: 'unusable', directory: null, reason: 'not-in-use' })
  expect(screen.getByText(`DRB ${DRB.drb}用不了：这份 DRB 不在用`)).toBeTruthy()
  expect(screen.queryByText(/不选工作区|工作区用不了/u)).toBeNull()
})

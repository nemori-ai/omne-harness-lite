// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ClientOf } from '@omne-harness/sdk/core'
import { workspaceProtocol, type WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { REGISTER_HINT, RULES_HINT, WorkspacesPage } from '../src/index.ts'
import { copiesKit } from '../src/copies-kit.ts'
import { crewWorld } from './fixtures/crew-beside.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'

type Fake = FakeClient<ClientOf<WorkspaceProtocol>>

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const OTHER =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000002"}'
const OPERATIONS = Object.keys(workspaceProtocol.operations)
const BLOG = { workspace: 'wsp_blog', type: 'directory', standing: 'owner' }
const SHOP = { workspace: 'wsp_shop', type: 'directory', standing: 'participant' }
const INSTANCES: Readonly<Record<string, readonly unknown[]>> = {
  wsp_blog: [
    {
      instance: 'wsi_main',
      address: '/srv/blog',
      availability: { kind: 'available', directory: '/srv/blog', basis: 'b' },
    },
    { instance: 'wsi_old', address: '/srv/old', availability: { kind: 'unknown' } },
    {
      instance: 'wsi_link',
      address: '/srv/link',
      availability: { kind: 'available', directory: '/data/blog', basis: 'b' },
    },
  ],
  wsp_shop: [
    {
      instance: 'wsi_shop',
      address: '/srv/shop',
      availability: { kind: 'available', directory: '/srv/shop', basis: 'b' },
    },
  ],
}

beforeAll(stubAnimation)
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const describedBody = (workspace: { workspace: string }) => ({
  ...workspace,
  instances: INSTANCES[workspace.workspace] ?? [],
})

/** Answers one read of the list: the list, then the describe of each workspace in it. */
async function listed(fake: Fake, workspaces: readonly { workspace: string }[]) {
  ;(await fake.next('list')).answer({ outcome: 'succeeded', body: { workspaces } })
  await settle()
  for (const workspace of workspaces)
    (await fake.next('describe')).answer({ outcome: 'succeeded', body: describedBody(workspace) })
  await settle()
}

async function shown(workspaces: readonly { workspace: string }[] = [BLOG]) {
  const fake = createFakeClient<ClientOf<WorkspaceProtocol>>(OPERATIONS)
  let id = 0
  render(
    <WorkspacesPage client={fake.client} tenant={TENANT} newId={() => `op-${String((id += 1))}`} />,
  )
  await listed(fake, workspaces)
  return fake
}

const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`, 'u') })

async function opened(fake: Fake, workspace = BLOG) {
  fireEvent.click(row(workspace === BLOG ? 'blog' : 'shop'))
  const described = await fake.next('describe')
  expect(described.body).toMatchObject({ workspace: workspace.workspace })
  described.answer({ outcome: 'succeeded', body: describedBody(workspace) })
  await settle()
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const count = (fake: Fake, name: string) =>
  fake.calls.filter(call => call.operation === name).length
const section = (title: string) =>
  screen.getByRole('heading', { name: title }).closest('section') as HTMLElement

describe('the workspaces page', () => {
  it('with no workspace, the register form is what the reading pane shows, and says what registering does', async () => {
    await shown([])
    expect(screen.getByText(REGISTER_HINT)).toBeTruthy()
    expect(REGISTER_HINT).not.toMatch(/隔离|保证/u)
    expect(REGISTER_HINT).toContain('管谁能在这里工作、能不能读它的来源')
    expect(REGISTER_HINT).toContain(
      '它不拦原本就能做的文件读写；命令在这个目录之外读写，也不归它管',
    )
    expect(screen.getByText('登记过的目录会列在这里。')).toBeTruthy()
    const button = screen.getByRole('button', { name: '登记' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    type('要登记的目录', '   ')
    expect(button.disabled).toBe(true)
    expect(screen.queryByRole('button', { name: '回到列表' })).toBeNull()
  })

  it('with workspaces, the list is what is read first and registering is the page action', async () => {
    await shown([BLOG])
    expect(screen.queryByLabelText('要登记的目录')).toBeNull()
    expect(screen.getByText('选一个工作区，看它的目录与参与。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '登记目录' }))
    expect(screen.getByLabelText('要登记的目录')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '回到列表' }))
    expect(screen.queryByLabelText('要登记的目录')).toBeNull()
  })

  it('a row names the directory a person knows, its whole path and the standing, and no code', async () => {
    await shown([BLOG, SHOP])
    const blog = row('blog')
    expect(within(blog).getByText('blog')).toBeTruthy()
    expect(within(blog).getByText('/srv/blog')).toBeTruthy()
    expect(within(blog).getByText('拥有者')).toBeTruthy()
    expect(blog.textContent).not.toMatch(/wsp_|directory/u)
    expect(within(row('shop')).getByText('参与者')).toBeTruthy()
  })

  it('pressing 登记 twice sends once; only 登记 waits, and when done the field is empty, the row arrives and nothing is said', async () => {
    const fake = await shown([])
    type('要登记的目录', '/srv/blog')
    const button = screen.getByRole('button', { name: '登记' })
    fireEvent.click(button)
    fireEvent.click(button)
    await settle()
    expect(count(fake, 'register')).toBe(1)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(button.hasAttribute('disabled')).toBe(false)
    const registered = await fake.next('register')
    expect(registered.body).toEqual({
      tenant: expect.anything(),
      operation: 'op-1',
      address: '/srv/blog',
    })
    registered.answer({
      outcome: 'succeeded',
      body: { workspace: 'wsp_blog', instance: 'wsi_main', type: 'directory' },
    })
    await settle()
    await listed(fake, [BLOG])
    expect((screen.getByLabelText('要登记的目录') as HTMLInputElement).value).toBe('')
    expect(screen.getByRole('button', { name: '登记' }).getAttribute('aria-busy')).toBeNull()
    expect(row('blog')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('says a change was made only after a commit that changed something', async () => {
    const fake = createFakeClient<ClientOf<WorkspaceProtocol>>(OPERATIONS)
    let changes = 0
    render(<WorkspacesPage client={fake.client} tenant={TENANT} onChange={() => (changes += 1)} />)
    await listed(fake, [])
    for (const answer of [
      { outcome: 'invalid', body: { reason: 'occupied' } },
      { outcome: 'succeeded', body: {} },
      { outcome: 'no-change', body: {} },
    ]) {
      fireEvent.click(screen.getByRole('button', { name: '登记目录' }))
      type('要登记的目录', '/srv/blog')
      fireEvent.click(screen.getByRole('button', { name: '登记' }))
      ;(await fake.next('register')).answer(answer)
      await settle()
    }
    expect(changes).toBe(2)
  })

  it('a list shown stays while it is read again after a change; a list read before it does not win', async () => {
    const fake = await shown([BLOG])
    fireEvent.click(screen.getByRole('button', { name: '登记目录' }))
    type('要登记的目录', '/srv/shop')
    fireEvent.click(screen.getByRole('button', { name: '登记' }))
    ;(await fake.next('register')).answer({ outcome: 'succeeded', body: {} })
    await settle()
    expect(screen.queryByText('正在读取工作区')).toBeNull()
    expect(row('blog')).toBeTruthy()
    await listed(fake, [BLOG, SHOP])
    expect(row('shop')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('without a way to name an operation, each commit still gets a name of its own', async () => {
    const fake = createFakeClient<ClientOf<WorkspaceProtocol>>(OPERATIONS)
    render(<WorkspacesPage client={fake.client} tenant={TENANT} />)
    await listed(fake, [])
    type('要登记的目录', '/srv/blog')
    fireEvent.click(screen.getByRole('button', { name: '登记' }))
    const { body } = await fake.next('register')
    expect((body as { operation: unknown }).operation).toMatch(/^[0-9a-f-]{36}$/u)
  })

  it('shows the instances of a workspace once each, and says only of one that may not be worked in', async () => {
    const fake = await shown()
    await opened(fake)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.querySelector('[data-state-word="available"]')).toBeNull()
    expect(screen.queryByText('可用')).toBeNull()
    const instances = [...document.querySelectorAll('[data-omne-part="workspace.instance"]')]
    expect(instances.map(instance => instance.textContent)).toEqual([
      '/srv/blog',
      '/srv/old现在不知道能不能用',
      '/srv/link/data/blog',
    ])
    expect(screen.getByText('现在不知道能不能用')).toBeTruthy()
  })

  it('a workspace still being read, or one it cannot see, is said', async () => {
    const fake = await shown()
    fireEvent.click(row('blog'))
    await settle()
    expect(screen.getByText('正在读取目录')).toBeTruthy()
    expect((screen.getByLabelText('对方的租户') as HTMLInputElement).value).toBe('')
    ;(await fake.next('describe')).answer({ outcome: 'not-found', body: {} })
    await settle()
    expect(screen.getByText('看不了：没有这个工作区')).toBeTruthy()
    expect(screen.queryByText('正在读取目录')).toBeNull()
  })

  it('P0 each part of the page is on its own element', async () => {
    const fake = await shown()
    const on = (name: string) => document.querySelectorAll(`[data-omne-part="${name}"]`)
    expect(on('workspace.page')).toHaveLength(1)
    expect(on('workspace.item')[0]?.tagName).toBe('BUTTON')
    expect(on('workspace.instance')).toHaveLength(0)
    await opened(fake)
    expect(on('workspace.instance')[0]?.textContent).toContain('/srv/blog')
  })

  it('grants participation to a tenant it can read, once while it is on its way, and refuses one it cannot', async () => {
    const fake = await shown()
    await opened(fake)
    type('对方的租户', 'nobody')
    fireEvent.click(screen.getByRole('button', { name: '授予参与' }))
    await settle()
    expect(screen.getByText('这不是一个租户标识')).toBeTruthy()
    expect(count(fake, 'grant-participation')).toBe(0)

    type('对方的租户', `  ${OTHER}  `)
    const grant = screen.getByRole('button', { name: '授予参与' })
    fireEvent.click(grant)
    fireEvent.click(grant)
    await settle()
    expect(count(fake, 'grant-participation')).toBe(1)
    expect(grant.getAttribute('aria-busy')).toBe('true')
    const granted = await fake.next('grant-participation')
    expect(granted.body).toEqual({
      tenant: expect.anything(),
      operation: 'op-1',
      workspace: BLOG.workspace,
      target: expect.anything(),
    })
    granted.answer({ outcome: 'invalid', body: { reason: 'owner-needs-none' } })
    await settle()
    const told = within(section('参与')).getByRole('status')
    expect(told.textContent).toBe('没有授予：拥有者不需要授予')
    expect(told.getAttribute('data-tone')).toBe('danger')
    expect(screen.queryByText('这不是一个租户标识')).toBeNull()
  })

  it('the rules hold everywhere at a press, shown at once, sent once, and go back with the reason when it was not done', async () => {
    const mine = { ...BLOG, rules: 'own-files' }
    const fake = await shown([mine])
    await opened(fake)
    const reach = screen.getByRole('switch', { name: '这里的规矩处处算数' })
    expect(reach.getAttribute('aria-checked')).toBe('false')
    expect(reach.getAttribute('aria-describedby')).toBe(screen.getByText(RULES_HINT).id)
    expect(RULES_HINT).toMatch(/拦不住/u)
    fireEvent.click(reach)
    fireEvent.click(reach)
    await settle()
    expect(reach.getAttribute('aria-checked')).toBe('true')
    expect(reach.getAttribute('aria-busy')).toBe('true')
    expect(count(fake, 'set-rules-reach')).toBe(1)
    const sent = await fake.next('set-rules-reach')
    expect(sent.body).toEqual({
      tenant: expect.anything(),
      operation: 'op-1',
      workspace: BLOG.workspace,
      rules: 'everywhere',
    })
    sent.answer({ outcome: 'basis-unavailable', body: {} })
    await settle()
    expect(reach.getAttribute('aria-checked')).toBe('false')
    expect(within(section('规矩')).getByRole('status').textContent).toContain('没有改')

    fireEvent.click(reach)
    ;(await fake.next('set-rules-reach')).answer({ outcome: 'succeeded', body: {} })
    await listed(fake, [{ ...BLOG, rules: 'everywhere' } as typeof BLOG])
    expect(reach.getAttribute('aria-checked')).toBe('true')
    expect(within(section('规矩')).queryByRole('status')).toBeNull()
  })

  it('a server that does not tell how far the rules reach has no such switch', async () => {
    const fake = await shown()
    await opened(fake)
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('移除 asks first, says what follows, and is said under the block it was sent from', async () => {
    const fake = await shown()
    await opened(fake)
    type('对方的租户', OTHER)
    fireEvent.click(screen.getByRole('button', { name: '移除' }))
    await settle()
    expect(count(fake, 'remove')).toBe(0)
    expect(screen.getByText('移除后，对方不能再在这个工作区里工作。')).toBeTruthy()
    const confirm = screen.getByRole('button', { name: '移除' })
    fireEvent.click(confirm)
    await settle()
    expect(count(fake, 'remove')).toBe(1)
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    const removed = await fake.next('remove')
    expect(removed.body).toMatchObject({ operation: 'op-1', workspace: BLOG.workspace })
    removed.answer({ outcome: 'invalid', body: { reason: 'not-a-participant' } })
    await settle()
    const told = within(section('参与')).getByRole('status')
    expect(told.textContent).toBe('没有移除：对方还不是这个工作区的参与者')
    expect(told.getAttribute('data-tone')).toBe('danger')
    expect(screen.queryByText('移除后，对方不能再在这个工作区里工作。')).toBeNull()
    expect(document.activeElement?.textContent).toBe('移除')

    fireEvent.click(screen.getByRole('button', { name: '移除' }))
    fireEvent.click(screen.getByRole('button', { name: '移除' }))
    ;(await fake.next('remove')).answer({ outcome: 'succeeded', body: {} })
    await settle()
    expect(within(section('参与')).queryByRole('status')).toBeNull()
    expect((screen.getByLabelText('对方的租户') as HTMLInputElement).value).toBe('')
    await listed(fake, [BLOG])
    expect(count(fake, 'list')).toBe(2)
  })

  it('a commit whose end it does not learn is asked again, and can be asked once more', async () => {
    const fake = await shown()
    await opened(fake)
    type('对方的租户', OTHER)
    fireEvent.click(screen.getByRole('button', { name: '授予参与' }))
    ;(await fake.next('grant-participation')).answer({ outcome: 'unknown' })
    await settle()
    const asked = await fake.next('query-grant-participation')
    asked.answer({ outcome: 'basis-unavailable' })
    await settle()
    expect(within(section('参与')).getByRole('status').textContent).toContain('不知道授予成没有')
    fireEvent.click(screen.getByRole('button', { name: '再确认一次' }))
    const again = await fake.next('query-grant-participation')
    expect(again.body).toEqual(asked.body)
    again.answer({ outcome: 'not-committed', body: {} })
    await settle()
    expect(within(section('参与')).getByRole('status').textContent).toBe('没有授予成。')
  })

  it('an answer it does not know is said in words, never with its raw name', async () => {
    const fake = await shown([])
    type('要登记的目录', '/srv/blog')
    fireEvent.click(screen.getByRole('button', { name: '登记' }))
    ;(await fake.next('register')).answer({ outcome: 'protocol-rejected' })
    await settle()
    const told = screen.getByRole('status')
    expect(told.textContent).toBe('没有登记成。')
    expect(document.body.textContent).not.toContain('protocol-rejected')
    expect(screen.queryByText('详情')).toBeNull()
  })

  it('a list it cannot read is said, and a tenant it cannot read asks nothing', async () => {
    const fake = createFakeClient<ClientOf<WorkspaceProtocol>>(OPERATIONS)
    render(<WorkspacesPage client={fake.client} tenant={TENANT} />)
    ;(await fake.next('list')).answer({ outcome: 'denied' })
    await settle()
    expect(screen.getByText('列不出：没有权限看工作区')).toBeTruthy()
    cleanup()
    const lost = createFakeClient<ClientOf<WorkspaceProtocol>>(OPERATIONS)
    render(
      <WorkspacesPage
        client={{ ...lost.client, list: async () => Promise.reject(new Error('down')) }}
        tenant={TENANT}
      />,
    )
    await settle()
    expect(screen.getByText('列不出：连不上服务')).toBeTruthy()
    cleanup()
    const none = createFakeClient<ClientOf<WorkspaceProtocol>>(OPERATIONS)
    render(<WorkspacesPage client={none.client} tenant="not a tenant" />)
    await settle()
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toBe('读不出当前账户，这一页打不开。重新登录再试。')
    expect(alert.getAttribute('data-tone')).toBe('danger')
    expect(none.calls).toEqual([])
  })
})

it('its copies have a part of their own between the directories and who takes part, and are no directories of it', async () => {
  const world = crewWorld({ workspace: BLOG.workspace, source: 'wsi_main' })
  world.fake.copy({ name: '税', copy: 'wsi_old' })
  const fake = createFakeClient<ClientOf<WorkspaceProtocol>>(OPERATIONS)
  const client = { ...world.fake.calls, observe: world.fake.observe } as never
  const absent = { get: () => undefined, subscribe: () => () => undefined }
  const copies = copiesKit({
    client,
    isServed: () => true,
    scope: () => TENANT,
    opening: absent,
    titles: absent,
    side: 'workspace.files',
  })
  render(<WorkspacesPage client={fake.client} tenant={TENANT} copies={copies} />)
  await listed(fake, [BLOG])
  fireEvent.click(screen.getByRole('button', { name: /blog/u }))
  await settle()
  const view = describedBody(BLOG)
  const instances = (view.instances as readonly { instance: string }[]).map(each =>
    each.instance === 'wsi_old' ? { ...each, copyOf: 'wsi_main' } : each,
  )
  ;(await fake.next('describe')).answer({ outcome: 'succeeded', body: { ...view, instances } })
  await settle()
  await settle()
  const parts = [...document.querySelectorAll('.workspace-detail > section')]
  expect(parts.map(part => part.querySelector('h2, h3, h4')?.textContent)).toEqual([
    '目录',
    '副本',
    '参与',
  ])
  expect(parts[0]?.textContent).not.toContain('/srv/old')
  expect(parts[1]?.textContent).toContain('税')
})

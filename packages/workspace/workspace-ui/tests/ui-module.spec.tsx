// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ClientOf } from '@omne-harness/sdk/core'
import { workspaceProtocol, type WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { fakeCopies } from '@omne-harness/workspace-protocol/testing'
import { definePoint, partsOn, serviceKey } from '@omne-harness/shell-contract'
import { providedOn, provideOn, serveProtocol } from '@omne-harness/shell-contract/testing'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import {
  createWorkspaceUiModule,
  workspaceFileOpenerKey,
  workspaceChoicesKey,
  type AttachedReader,
  type FilePlace,
  type MentionOpener,
  type MentionOpenSink,
  type SideOpener,
  type WorkspaceFileOpener,
} from '../src/cordis.ts'
import type { SurfacePlace } from '../src/ports.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { fakeFiles, place as placeOf, TENANT } from './fixtures/fake-files.ts'
import { stubSight } from './fixtures/in-sight.ts'
import { startShell } from './fixtures/reference-shell.ts'

const workspaceUiModule = createWorkspaceUiModule()
const OPERATIONS = Object.keys(workspaceProtocol.operations)
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const choicesOf = (shell: Parameters<typeof providedOn>[0]) =>
  providedOn(shell, workspaceChoicesKey)

beforeAll(stubAnimation)
afterEach(cleanup)

it('the workspace client present: the page and the list of instances; withdrawn: the page stays, the list goes', async () => {
  const { root, shell } = await startShell()
  const client = createFakeClient<ClientOf<WorkspaceProtocol>>(OPERATIONS).client
  const served = await serveProtocol(root, workspaceProtocol, client)
  await root.plugin(workspaceUiModule)
  expect(shell.items('pages')).toMatchObject([
    { id: 'workspaces', title: '工作区', order: 14, icon: 'folder' },
  ])
  expect(shell.items('sidebar')).toEqual([])
  expect(choicesOf(shell)).toMatchObject({ list: expect.any(Function) })
  expect(shell.adoption('workspace-ui')).toMatchObject({
    kind: 'adopted',
    bindings: { workspace: { key: 'workspace/v1' } },
  })
  await served.dispose()
  await tick()
  expect(shell.items('pages').map(page => page.id)).toEqual(['workspaces'])
  expect(choicesOf(shell)).toBeUndefined()
})

it('no tenant yet: nothing is drawn and nothing is read', async () => {
  const { root, shell } = await startShell()
  const fake = createFakeClient<ClientOf<WorkspaceProtocol>>(OPERATIONS)
  await serveProtocol(root, workspaceProtocol, fake.client)
  await root.plugin(workspaceUiModule)
  const view = render(<>{shell.items('pages')[0]!.render({ scope: undefined })}</>)
  expect(view.container.textContent).toBe('')
  expect(fake.calls).toEqual([])
  cleanup()
  const tenant =
    '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
  const drawn = render(<>{shell.items('pages')[0]!.render({ scope: tenant })}</>)
  expect(drawn.getByRole('heading', { name: '工作区' })).toBeTruthy()
  expect(fake.calls.map(call => call.operation)).toEqual(['list'])
})

it('a change made on the page is told to whoever listens to the list of instances', async () => {
  const { root, shell } = await startShell()
  const fake = createFakeClient<ClientOf<WorkspaceProtocol>>(OPERATIONS)
  await serveProtocol(root, workspaceProtocol, fake.client)
  await root.plugin(workspaceUiModule)
  let told = 0
  ;(choicesOf(shell) as { changed(listener: () => void): () => void }).changed(() => (told += 1))
  const tenant =
    '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
  render(<>{shell.items('pages')[0]!.render({ scope: tenant })}</>)
  ;(await fake.next('list')).answer({ outcome: 'succeeded', body: { workspaces: [] } })
  fireEvent.change(await screen.findByLabelText('要登记的目录'), { target: { value: '/srv/blog' } })
  fireEvent.click(screen.getByRole('button', { name: '登记' }))
  ;(await fake.next('register')).answer({ outcome: 'succeeded', body: {} })
  await act(async () => {
    await tick()
  })
  expect(told).toBe(1)
})

it('the files beside a session: a tab that fills its place, drawn once it is told what the session works in', async () => {
  const { root, shell } = await startShell()
  const attached = serviceKey<AttachedReader>('test.attached')
  const place = serviceKey<FilePlace>('test.place')
  const side = definePoint<{ session: string }>({
    name: 'test.side',
    title: '旁边',
    subject: { encode: value => value.session, decode: session => ({ session }) },
  })
  await root.plugin({
    name: 'host',
    inject: ['shell'],
    apply: (ctx: typeof root) => side.declare(ctx.shell),
  })
  const fake = createFakeClient<ClientOf<WorkspaceProtocol>>(OPERATIONS)
  await serveProtocol(root, workspaceProtocol, fake.client)
  await root.plugin(createWorkspaceUiModule({ files: { side, attached, place } }))
  const [tab, ...others] = shell.items('attached')
  expect(others).toEqual([])
  expect(tab).toMatchObject({ id: 'workspace.files', order: 0, label: '文件', fills: true })
  const tenant =
    '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
  const view = render(<>{tab!.render({ scope: tenant, subject: 'ses_a' })}</>)
  expect(view.container.textContent).toBe('')
  const none = { kind: 'none' } as const
  const read = vi.fn(() => none)
  await act(async () => {
    await provideOn(root, attached, {
      read,
      subscribe: () => () => undefined,
      choose: () => '不在这里',
    })
    await tick()
  })
  expect(screen.getByText('这个会话没有挂工作区。')).toBeTruthy()
  expect(read).toHaveBeenCalledWith(tenant, 'ses_a')
})

it.each([
  [3, 1],
  [2, 0],
  [undefined, 0],
])('of a server at revision %s the tree has %i ways to change it', async (peerRevision, count) => {
  stubSight()
  const { root, shell } = await startShell()
  const attached = serviceKey<AttachedReader>('test.attached')
  const side = definePoint<{ session: string }>({
    name: 'test.side',
    title: '旁边',
    subject: { encode: value => value.session, decode: session => ({ session }) },
  })
  await root.plugin({
    name: 'host',
    inject: ['shell'],
    apply: (ctx: typeof root) => side.declare(ctx.shell),
  })
  const { client } = fakeFiles({ 'a.md': 'a' })
  await serveProtocol(root, workspaceProtocol, client)
  const place = serviceKey<FilePlace>('test.place')
  await root.plugin(createWorkspaceUiModule({ files: { side, attached, place } }))
  const shop = { kind: 'attached', through: null, places: [placeOf()] } as const
  await provideOn(root, attached, {
    read: () => shop,
    subscribe: () => () => undefined,
    choose: () => true,
  })
  const [tab] = shell.items('attached')
  const now = shell.registry()
  const told = now.placed.map(each =>
    each.key === 'workspace/v1'
      ? { ...each, item: { ...(each.item as object), peerRevision } }
      : each,
  )
  vi.spyOn(shell, 'registry').mockReturnValue({ ...now, placed: told })
  render(<>{tab!.render({ scope: TENANT, subject: 'ses_a' })}</>)
  await screen.findByRole('treeitem', { name: 'a.md' })
  expect(screen.queryAllByRole('button', { name: '新建目录' })).toHaveLength(count)
  expect(screen.queryAllByRole('button', { name: 'a.md 能做的操作' })).toHaveLength(count)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('declares its parts', async () => {
  const { root, shell } = await startShell()
  const client = createFakeClient<ClientOf<WorkspaceProtocol>>(OPERATIONS).client
  await serveProtocol(root, workspaceProtocol, client)
  await root.plugin(workspaceUiModule)
  const read = partsOn(shell.registry())
  expect(read.kind === 'read' && read.conflicts).toEqual([])
  expect(read.kind === 'read' && read.parts.map(part => [part.name, part.within])).toEqual([
    ['workspace.changes', 'workspace.files'],
    ['workspace.copies', 'workspace.detail'],
    ['workspace.crew', 'session.transcript'],
    ['workspace.detail', 'workspace.page'],
    ['workspace.elsewhere', 'session.side'],
    ['workspace.file', 'workspace.files'],
    ['workspace.files', 'session.side'],
    ['workspace.instance', 'workspace.detail'],
    ['workspace.item', 'workspace.list'],
    ['workspace.landing', 'workspace.changes'],
    ['workspace.landing-changes', 'session.side'],
    ['workspace.list', 'workspace.page'],
    ['workspace.page', 'shell.workspace.page'],
    ['workspace.register', 'workspace.page'],
  ])
})

it('opens a file the conversation names beside its session, and says its workspace where there are several', async () => {
  const { root, shell } = await startShell()
  const attached = serviceKey<AttachedReader>('test.attached')
  const place = serviceKey<FilePlace>('test.place')
  const side = definePoint<{ session: string }>({
    name: 'test.side',
    title: '旁边',
    subject: { encode: value => value.session, decode: session => ({ session }) },
  })
  await root.plugin({
    name: 'host',
    inject: ['shell'],
    apply: (ctx: typeof root) => side.declare(ctx.shell),
  })
  await serveProtocol(root, workspaceProtocol, fakeFiles({ 'src/cart.ts': 'a\n' }).client as never)
  await root.plugin(createWorkspaceUiModule({ files: { side, attached, place } }))
  const shown: string[] = []
  await provideOn(root, place, {
    here:
      () =>
      ({ source }) => (shown.push(source.facts().origin), 'opened'),
  })
  const opener = providedOn(shell, workspaceFileOpenerKey) as WorkspaceFileOpener
  const file = { workspace: 'wsp_1', instance: 'wsi_1', path: 'src/cart.ts' }
  const at = { scope: TENANT, session: 'ses_a' }
  for (const name of [null, 'shop']) expect(await opener.open(at, { ...file, name })).toBeNull()
  expect(shown).toEqual(['src/cart.ts', 'shop · src/cart.ts'])
  const gone = { ...file, path: 'src/gone.ts', name: null }
  expect(await opener.open(at, gone)).toBe('打不开 src/gone.ts：它已经不在了。')
  expect(await opener.open({ ...at, scope: '?' }, gone)).toMatch(/^打不开 src\/gone.ts：/u)
})

it('opens what was pointed at in a message as it is now, and tells one that is gone from one it cannot open', async () => {
  const { root, shell } = await startShell()
  const attached = serviceKey<AttachedReader>('test.attached')
  const place = serviceKey<FilePlace>('test.place')
  const side = definePoint<{ session: string }>({
    name: 'test.side',
    title: '旁边',
    subject: { encode: value => value.session, decode: session => ({ session }) },
  })
  await root.plugin({
    name: 'host',
    inject: ['shell'],
    apply: (ctx: typeof root) => side.declare(ctx.shell),
  })
  const world = fakeFiles({ 'src/cart.ts': 'a' })
  const { workspace, instance } = placeOf()
  const copies = fakeCopies({ workspace, source: instance })
  copies.land(copies.copy({ name: '运费' }), { 'a.ts': [null, 'a'] }, { landing: 'lnd_1' })
  const client = { ...world.client, ...copies.calls }
  await serveProtocol(root, workspaceProtocol, client as typeof world.client)
  const openers = new Map<string, MentionOpener>()
  const mentionOpen: MentionOpenSink = {
    put: (_shell, key, opener) => (openers.set(key, opener), () => undefined),
  }
  const sideOpener = serviceKey<SideOpener>('test.side-opener')
  const surfaces = serviceKey<SurfacePlace>('test.surfaces')
  const files = { side, attached, place, mentionOpen, sideOpener, surfaces }
  await root.plugin(createWorkspaceUiModule({ files }))
  const shown: string[] = []
  const turned: string[][] = []
  await provideOn(root, attached, {
    read: () => ({ kind: 'attached', through: null, places }) as never,
    subscribe: () => () => undefined,
    choose: () => true,
  })
  await provideOn(root, place, {
    here: () => file => (shown.push(file.source.facts().name), 'opened'),
  })
  let places: readonly object[] = [placeOf()]
  const open = (...path: string[]) =>
    openers.get('workspace')?.open({
      tenant: TENANT,
      session: 'ses_a',
      mention: { identity: JSON.stringify(['workspace', workspace, instance, ...path]) },
    })
  expect(await open('src/cart.ts')).toBe('opened')
  expect(await open('src/gone.ts')).toBe('gone')
  expect(await open('src')).toBe('cannot')
  await provideOn(root, sideOpener, { open: (...to) => void turned.push(to) })
  expect(await open('src')).toBe('opened')
  expect(await open()).toBe('opened')
  expect(turned).toEqual([
    ['ses_a', 'workspace.files'],
    ['ses_a', 'workspace.files'],
  ])
  const unusable = { kind: 'unusable', reason: '目录不在了' }
  for (const now of [[], [placeOf({ standing: unusable })], [placeOf({ subdirectory: 'docs' })]]) {
    places = now
    expect(await open('src')).toBe('gone')
  }
  const landing = (...named: unknown[]) => {
    const mention = { identity: JSON.stringify(['landing', workspace, ...named]) }
    return { tenant: TENANT, session: 'ses_a', mention }
  }
  const opener = openers.get('workspace')!
  expect(await opener.open(landing('lnd_1'))).toBe('cannot')
  const surfaced: string[] = []
  await provideOn(root, surfaces, {
    here: () => surface => (surfaced.push(surface.title), 'opened'),
  })
  expect(await opener.open(landing('lnd_1'))).toBe('opened')
  expect(await opener.open({ ...landing('lnd_1'), tenant: '?' })).toBe('cannot')
  expect(surfaced).toEqual(['运费'])
  expect(await opener.copy(landing('lnd_1'))).toBeNull()
  for (const named of [['lnd_2'], [], ['lnd_1', 'x'], [7]])
    expect(await opener.open(landing(...named))).toBe('cannot')
  places = []
  expect(await open()).toBe('gone')
  expect(turned).toHaveLength(2)
  expect(shown).toEqual(['cart.ts'])
  const copy = (...path: string[]) =>
    openers.get('workspace')!.copy({
      tenant: TENANT,
      session: 'ses_a',
      mention: { identity: JSON.stringify(['workspace', workspace, instance, ...path]) },
    })
  for (const path of [[], ['src'], ['src/gone.ts'], ['src/cart.ts', 'v1']])
    expect(await copy(...path)).toBeNull()
  const long = 'x'.repeat(600 * 1024)
  world.write('src/cart.ts', long)
  const file = await copy('src/cart.ts')
  expect(file?.name).toBe('cart.ts')
  expect((await file!.read(3)).byteLength).toBe(3)
  expect(new TextDecoder().decode(await file!.read())).toBe(long)
  world.remove('src/cart.ts')
  await expect(file!.read()).rejects.toThrow('它已经不在了')
  expect(shell.items('attached')).toHaveLength(1)
})

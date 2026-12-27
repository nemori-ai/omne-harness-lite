// @vitest-environment happy-dom
import type { Context } from '@deepseek-ai/cordis'
import { definePoint, serviceKey, type KeyRender } from '@omne-harness/shell-contract'
import { provideOn, serveProtocol } from '@omne-harness/shell-contract/testing'
import { workspaceProtocol } from '@omne-harness/workspace-protocol'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { conventionView, createWorkspaceUiModule } from '../src/cordis.ts'
import type { ConventionViewSubject } from '../src/convention-point.ts'
import type {
  Attached,
  AttachedReader,
  FilePlace,
  ShownSurface,
  SurfacePlace,
} from '../src/ports.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { VAULT } from './fixtures/fake-conventions.ts'
import { fakeFiles, place as placeOf, TENANT, versionOf } from './fixtures/fake-files.ts'
import { idle } from './fixtures/files-beside.tsx'
import { stubSight } from './fixtures/in-sight.ts'
import { startShell } from './fixtures/reference-shell.ts'

const NAME = 'obsidian-vault'
const FILES = {
  'docs/.obsidian/app.json': '{}',
  'docs/定价规则.md': '# 定价规则',
  'docs/流程/退货.md': '[[定价规则]]',
  'src/cart.ts': 'x',
  '.omne/workspace.json': JSON.stringify({ conventions: { docs: NAME } }),
}

let sight: ReturnType<typeof stubSight>
beforeEach(() => {
  stubAnimation()
  sight = stubSight()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

type Drawn = { subject: ConventionViewSubject | null; times: number }
/** A drawing that only keeps what it was given. */
function drawing(words = '画出来的样子') {
  const drawn: Drawn = { subject: null, times: 0 }
  const render: KeyRender<ConventionViewSubject> = ({ subject }) => {
    drawn.subject = subject
    drawn.times += 1
    return <p>{words}</p>
  }
  return { drawn, render }
}

const put = (root: Context, name: string, render: KeyRender<ConventionViewSubject>) =>
  root.plugin({
    name,
    inject: ['shell'],
    apply: (ctx: Context) => void conventionView.put(ctx.shell, NAME, render),
  })

async function opened(
  drawings: readonly KeyRender<ConventionViewSubject>[],
  { places = [placeOf()] as readonly object[], store = {} as Record<string, string> } = {},
) {
  const { root, shell } = await startShell()
  const attached = serviceKey<AttachedReader>('test.attached')
  const place = serviceKey<FilePlace>('test.place')
  const surfaces = serviceKey<SurfacePlace>('test.surfaces')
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
  const fake = fakeFiles(FILES)
  fake.conventions.know(NAME, { ...VAULT, isHere: true })
  await serveProtocol(root, workspaceProtocol, fake.client)
  const now = shell.registry
  vi.spyOn(shell, 'registry').mockImplementation(() => {
    const registry = now.call(shell)
    const placed = registry.placed.map(each =>
      each.key === 'workspace/v1'
        ? { ...each, item: { ...(each.item as object), peerRevision: 4 } }
        : each,
    )
    return { ...registry, placed }
  })
  const keeping = () => ({
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => void (store[key] = value),
  })
  await root.plugin(
    createWorkspaceUiModule({ files: { side, attached, place, surfaces }, store: keeping }),
  )
  const listeners = new Set<() => void>()
  let current = { kind: 'attached', through: null, places } as unknown as Attached
  await provideOn(root, attached, {
    read: () => current,
    subscribe: (_tenant, _session, listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    choose: () => true,
  })
  const files: string[] = []
  await provideOn(root, place, {
    here:
      () =>
      ({ source }) => (files.push(source.facts().origin), 'opened'),
  })
  const shown: ShownSurface[] = []
  await provideOn(root, surfaces, { here: () => surface => (shown.push(surface), 'opened') })
  const fibers = []
  for (const [at, each] of drawings.entries()) {
    const fiber = put(root, `plugin:vault-${String(at)}`, each)
    await fiber
    fibers.push(fiber)
  }
  const [tab] = shell.items('attached')
  const tree = render(<>{tab!.render({ scope: TENANT, subject: 'ses_a' })}</>)
  await idle()
  for (const title of screen.getAllByRole('button', { name: 'Obsidian 库' })) fireEvent.click(title)
  const [surface] = shown
  if (surface === undefined) throw new Error('nothing was opened')
  tree.unmount()
  const view = render(<>{surface.draw()}</>)
  await idle()
  return {
    root,
    fake,
    surface,
    shown,
    files,
    fibers,
    view,
    again: async () => {
      fake.tell()
      await idle()
    },
    become: async (next: readonly object[]) => {
      current = { kind: 'attached', through: null, places: next } as unknown as Attached
      act(() => listeners.forEach(listener => listener()))
      await idle()
    },
  }
}
const told = () => screen.getAllByRole('status').map(({ textContent }) => textContent)
const rows = () => screen.queryAllByRole('treeitem').map(each => each.getAttribute('aria-label'))

it('the title opens one tab, drawn by what is put on the convention, over the files of that directory', async () => {
  const { drawn, render: draw } = drawing()
  const { surface, fake, files } = await opened([draw])
  expect(surface).toMatchObject({ title: 'Obsidian 库', origin: 'docs' })
  expect(screen.getByText('画出来的样子')).toBeTruthy()
  const subject = drawn.subject!
  expect(subject).toMatchObject({
    convention: NAME,
    title: 'Obsidian 库',
    workspace: 'shop',
    directory: 'docs',
    canWrite: true,
  })
  const read = await subject.files.read('定价规则.md')
  expect(read.kind === 'read' && new TextDecoder().decode(read.value.bytes)).toBe('# 定价规则')
  expect(await subject.files.read('../src/cart.ts')).toMatchObject({ kind: 'not-read' })
  expect(await subject.open('流程/退货.md')).toBe(true)
  expect(files).toEqual(['docs/流程/退货.md'])
  expect(await subject.open('没有.md')).toBe('打不开 没有.md：它已经不在了。')
  expect(await subject.open('../src/cart.ts')).toMatch(/^打不开/u)
  const heard: unknown[] = []
  const stop = subject.watch({
    changed: paths => void heard.push(paths),
    moved: (from, to) => void heard.push([from, to]),
  })
  await idle()
  heard.length = 0
  const before = drawn.subject
  fake.write('docs/价格怎么算.md', '# 定价规则')
  fake.remove('docs/定价规则.md')
  fake.record('agent', { kind: 'moved', from: 'docs/定价规则.md', path: 'docs/价格怎么算.md' })
  await idle()
  expect(heard[0]).toEqual(['定价规则.md', '价格怎么算.md'])
  expect(drawn.subject).toBe(before)
  stop()
})

it('the same directory of another instance is another tab, and is drawn anew though it looks the same', async () => {
  let mounted = 0
  const Counting = () => {
    useEffect(() => void (mounted += 1), [])
    return <p>库</p>
  }
  const places = [placeOf(), placeOf({ instance: 'wsi_2' })]
  const { shown, view } = await opened([() => <Counting />], { places })
  expect(shown).toHaveLength(2)
  const [one, other] = shown
  expect(one!.identity).not.toBe(other!.identity)
  expect(mounted).toBe(1)
  view.rerender(<>{other!.draw()}</>)
  await idle()
  expect(mounted).toBe(2)
})

it('what it says is in front of the person is a file of the workspace, and nothing is while it is out of sight', async () => {
  const { drawn, render: draw } = drawing()
  const { surface, view } = await opened([draw])
  const listener = vi.fn()
  surface.seen.watch(listener)
  expect(surface.seen.read()).toBeNull()
  const version = versionOf('# 定价规则')
  const chosen = { text: '定价', lines: { from: 1, to: 1 } }
  act(() => drawn.subject!.showing({ path: '定价规则.md', version, chosen }))
  expect(surface.seen.read()).toEqual({
    mention: {
      source: 'workspace',
      identity: JSON.stringify(['workspace', 'wsp_1', 'wsi_1', 'docs/定价规则.md']),
      shown: '定价规则.md',
      within: 'shop',
    },
    version,
    chosen: { ...chosen, isDrafted: false },
  })
  expect(surface.seen.read()).toBe(surface.seen.read())
  expect(listener).toHaveBeenCalledTimes(1)
  act(() => sight.see(false))
  expect(surface.seen.read()).toBeNull()
  act(() => sight.see(true))
  expect(surface.seen.read()).not.toBeNull()
  act(() => drawn.subject!.showing({ path: '../src/cart.ts', version }))
  expect(surface.seen.read()).toBeNull()
  act(() => drawn.subject!.showing({ path: '定价规则.md', version }))
  view.unmount()
  expect(surface.seen.read()).toBeNull()
})

it('where the person was is handed back when it is opened again on this device', async () => {
  const store = {}
  const first = drawing()
  await opened([first.render], { store })
  expect(first.drawn.subject!.place.was).toBeNull()
  expect(first.drawn.subject!.place.keep('流程/退货.md')).toBe(true)
  expect(first.drawn.subject!.place.keep('x'.repeat(5_000))).toBe(false)
  expect(first.drawn.subject!.place.was).toBe('流程/退货.md')
  cleanup()
  const again = drawing()
  await opened([again.render], { store })
  expect(again.drawn.subject!.place.was).toBe('流程/退货.md')
})

it('drawn anew in the same tab it is where the person was last, not where they were when the tab was opened', async () => {
  const store = {}
  const { drawn, render: draw } = drawing()
  const { fake, again } = await opened([draw], { store })
  const { place } = drawn.subject!
  expect(place.was).toBeNull()
  place.keep('流程/退货.md')
  fake.conventions.know(NAME, VAULT)
  await again()
  fake.conventions.know(NAME, { ...VAULT, isHere: true })
  await again()
  expect(drawn.subject!.place.was).toBe('流程/退货.md')
})

it('says over the drawing what another wrote at the moment it wrote, until the person has seen it', async () => {
  const { drawn, render: draw } = drawing()
  const { fake } = await opened([draw])
  fake.writing.race = '# 别人的定价'
  const { files } = drawn.subject!
  await act(async () => {
    const version = versionOf('# 定价规则')
    expect((await files.write('定价规则.md', '# 我的定价', version)).kind).toBe('done')
  })
  await idle()
  expect(told()).toEqual(['同一时刻别人也改了这里的文件，他那一份没有丢。看被盖掉的那一份'])
  fireEvent.click(screen.getByRole('button', { name: '看被盖掉的那一份' }))
  await idle()
  expect(screen.getByRole('group', { name: '被盖掉的那一份' }).textContent).toContain(
    '# 别人的定价',
  )
  expect(drawn.subject!.files).toBe(files)
  fireEvent.click(screen.getByRole('button', { name: '收掉' }))
  expect(screen.queryByText(/没有丢/u)).toBeNull()
  expect(screen.getByText('画出来的样子')).toBeTruthy()
})

it('says why nothing can be written where the session only reads, and keeps on when the workspace is taken away', async () => {
  const { drawn, render: draw } = drawing()
  const { become } = await opened([draw], { places: [placeOf({ writable: false })] })
  expect(drawn.subject!.canWrite).toBe('这个会话只能读它')
  expect(await drawn.subject!.files.write('a.md', 'x', null)).toEqual({
    kind: 'not-done',
    reason: '这个会话只能读它',
  })
  await become([placeOf()])
  expect(drawn.subject!.canWrite).toBe(true)
  await become([placeOf({ instance: 'wsi_2' })])
  expect(told()[0]).toMatch(/^这个工作区已经拿掉/u)
  expect(screen.getByText('画出来的样子')).toBeTruthy()
  expect(drawn.subject!.canWrite).toBe(true)
})

const throwing: KeyRender<ConventionViewSubject> = () => {
  throw new Error('no')
}

it.each([
  ['nothing is put on it', [], '「Obsidian 库」没有带自己的样子，按普通目录看。'],
  [
    'two are',
    [drawing('甲').render, drawing('乙').render],
    '「vault-0」和「vault-1」都带了「Obsidian 库」的样子，定不了用哪一份，先按普通目录看。',
  ],
  ['it throws', [throwing], '「Obsidian 库」的样子画不出来，先按普通目录看。'],
])('when %s it is the directory as its files are, and says so', async (_name, drawings, words) => {
  const { files, surface } = await opened(drawings)
  expect(told()).toEqual([words])
  expect(rows()).toEqual(['.obsidian', '流程', '定价规则.md'])
  fireEvent.click(screen.getByRole('treeitem', { name: '定价规则.md' }))
  await idle()
  expect(files).toEqual(['docs/定价规则.md'])
  expect(surface.seen.read()).toBeNull()
})

it('goes back to the files when what interprets it is gone, and is drawn again once it is back', async () => {
  const { render: draw } = drawing()
  const { fake, again } = await opened([draw])
  fake.conventions.know(NAME, VAULT)
  await again()
  expect(screen.queryByText('画出来的样子')).toBeNull()
  expect(told()).toEqual(['这里按「Obsidian 库」组织，还没有装能读它的 Plugin。'])
  expect(rows()).toContain('定价规则.md')
  fake.conventions.know(NAME, { ...VAULT, isHere: true })
  await again()
  expect(screen.getByText('画出来的样子')).toBeTruthy()
  expect(rows()).toEqual([])
  fake.write('.omne/workspace.json', '{}')
  await again()
  expect(told()).toEqual(['这里不再声明是「Obsidian 库」，按普通目录看。'])
  fake.write('.omne/workspace.json', '{')
  await again()
  expect(told()).toEqual(['.omne/workspace.json 读不懂，所有目录都照普通样子显示。'])
})

it('hears where the file in front of the person went when a command moved it, before it hears that something changed', async () => {
  const { drawn, render: draw } = drawing()
  const { fake, again } = await opened([draw])
  const subject = drawn.subject!
  const heard: unknown[] = []
  const stop = subject.watch({
    changed: paths => void heard.push(paths),
    moved: (from, to) => void heard.push([from, to]),
  })
  const version = versionOf('# 定价规则')
  act(() => subject.showing({ path: '定价规则.md', version }))
  await idle()
  heard.length = 0
  fake.slip('docs/定价规则.md', 'docs/流程/价格怎么算.md')
  fake.write('docs/流程/价格怎么算.md', '# 价格怎么算')
  await again()
  expect(heard).toEqual([['定价规则.md', '流程/价格怎么算.md'], null])
  act(() => subject.showing({ path: '流程/价格怎么算.md', version }))
  await idle()
  fake.slip('docs/流程', 'notes')
  heard.length = 0
  await again()
  expect(heard).toEqual([['流程/价格怎么算.md', null], null])
  stop()
})

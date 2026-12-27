// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConventionHere } from '../src/model/directory-conventions.ts'
import type { AccountPreferences } from '../src/ports.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { VAULT } from './fixtures/fake-conventions.ts'
import { fakeFiles, place } from './fixtures/fake-files.ts'
import { filesBeside, idle } from './fixtures/files-beside.tsx'
import { stubSight } from './fixtures/in-sight.ts'

beforeEach(() => {
  stubAnimation()
  stubSight()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const NAME = 'obsidian-vault'
const FILES = { 'docs/.obsidian/app.json': '{}', 'docs/a.md': '# a', 'src/cart.ts': 'x' }
const ROOT_VAULT = { '.obsidian/app.json': '{}', 'a.md': '# a' }
const OFFER = '像一个 Obsidian 库'
const INSTALLS = '会先装上「obsidian-vault」'
const FILE = '.omne/workspace.json'
const LOCAL = '.omne.local/workspace.json'

type Beside = Parameters<typeof filesBeside>[1]
async function beside(
  files: Parameters<typeof fakeFiles>[0] = FILES,
  {
    isHere = false,
    isKnown = true,
    ...given
  }: Beside & { isHere?: boolean; isKnown?: boolean } = {},
) {
  const fake = fakeFiles(files)
  if (isKnown) fake.conventions.know(NAME, { ...VAULT, isHere })
  const opened: ConventionHere[] = []
  const world = await filesBeside(files, {
    ...given,
    fake,
    openDirectory: (_root, here) => opened.push(here) > 0,
  })
  return { ...world, opened }
}
const menu = async (name: string) => {
  fireEvent.pointerDown(screen.getByRole('button', { name }), { button: 0, ctrlKey: false })
  await idle()
}
const items = () => screen.queryAllByRole('menuitem').map(({ textContent }) => textContent)
const choose = (name: string) => press(screen.getByRole('menuitem', { name }))
const row = (name: string) => screen.getByRole('treeitem', { name })
const press = async (element: HTMLElement) => {
  fireEvent.click(element)
  await idle()
}
const button = (name: string | RegExp) => screen.queryByRole('button', { name })
const said = (name: string) => row(name).querySelector('[data-line=long] p')?.textContent
const line = () => document.querySelector<HTMLElement>('.workspace-files-of')!
const declared = (path = 'docs') => JSON.stringify({ conventions: { [path]: NAME } })
const asksOf = ({ fake }: Awaited<ReturnType<typeof beside>>, operation: string) =>
  fake.asked.filter(each => each.operation === operation)

describe('a directory that looks like something', () => {
  it('says so on its row once it is opened, and the other rows say nothing; nothing is written', async () => {
    const world = await beside()
    expect(screen.queryByText(OFFER)).toBeNull()
    await press(row('docs'))
    expect(row('docs').textContent).toBe(`docs${OFFER}${INSTALLS}按知识库看`)
    await press(row('src'))
    expect(screen.getAllByText(OFFER)).toHaveLength(1)
    expect(world.fake.held(FILE)).toBeUndefined()
    expect(asksOf(world, 'declare-convention')).toEqual([])
    expect(asksOf(world, 'read-conventions').at(-1)?.body['lookedAt']).toEqual(
      expect.arrayContaining(['.', 'docs', 'src']),
    )
  })

  it('says so of the workspace itself on the line above the tree', async () => {
    await beside(ROOT_VAULT, { isHere: true })
    expect(within(line()).getByText(OFFER)).toBeTruthy()
    expect(screen.queryByText(INSTALLS)).toBeNull()
    await press(within(line()).getByRole('button', { name: '按知识库看' }))
    expect(within(line()).getByRole('button', { name: 'Obsidian 库' })).toBeTruthy()
  })

  it('of several workspaces says so on the row of each', async () => {
    await beside(ROOT_VAULT, { places: [place(), place({ instance: 'wsi_2', name: 'api' })] })
    expect(within(row('shop')).getByText(OFFER)).toBeTruthy()
    expect(within(row('api')).getByText(OFFER)).toBeTruthy()
  })

  it.each([
    ['nothing here or in stock knows it', { isKnown: false }],
    ['it can only be read', { places: [place({ writable: false })] }],
    ['the service is an older one', { isOld: true }],
  ])('says nothing when %s', async (_name, given) => {
    await beside(FILES, given)
    await press(row('docs'))
    expect(screen.queryByText(OFFER)).toBeNull()
  })
})

describe('one press', () => {
  it('installs, declares and turns the row into the title, and the title opens the directory', async () => {
    const world = await beside()
    await press(row('docs'))
    let answer = (): void => undefined
    const held = new Promise<void>(resolve => (answer = resolve))
    const declare = world.fake.client['declare-convention']
    Object.assign(world.fake.client, {
      'declare-convention': async (...asked: Parameters<typeof declare>) => {
        await held
        return declare(...asked)
      },
    })
    await press(button('按知识库看')!)
    expect(within(row('docs')).getByRole('status').textContent).toBe(
      '正在装上「obsidian-vault」并记下…',
    )
    expect(button('按知识库看')).toBeNull()
    answer()
    await idle()
    expect(row('docs').textContent).toBe('docsObsidian 库')
    expect(world.fake.held(FILE)).toBe(declared())
    expect(world.opened).toEqual([])
    await press(button('Obsidian 库')!)
    expect(world.opened).toMatchObject([{ path: 'docs', standing: { kind: 'in-effect' } }])
    expect(row('docs').getAttribute('aria-expanded')).toBe('true')
  })

  it('that stopped says where, and another one goes on from there', async () => {
    const world = await beside()
    await press(row('docs'))
    const because = { kind: 'refused', reason: 'no-access' }
    world.fake.conventions.endsAs({
      outcome: 'not-committed',
      body: { why: 'not-declared', isInstalled: true, because },
    })
    await press(button('按知识库看')!)
    expect(said('docs')).toBe('「obsidian-vault」装上了，但没有记下：没有写这个工作区的权限。')
    await press(button('只记在这台机器上')!)
    expect(asksOf(world, 'declare-convention').map(({ body }) => body['into'])).toEqual([
      'shared',
      'local',
    ])
    expect(button('Obsidian 库')).toBeTruthy()
  })

  it('that nobody can tell of says that it is still being found out, over a change of session, and asks again', async () => {
    const world = await beside()
    await press(row('docs'))
    const lost = { outcome: 'unavailable' }
    world.fake.conventions.endsAs({ outcome: 'unknown' }, lost, lost, lost)
    await press(button('按知识库看')!)
    expect(screen.getByText('还在确认…')).toBeTruthy()
    for (let round = 0; round < 3; round += 1) {
      act(() => world.pass())
      await idle()
    }
    await world.goTo('ses_b')
    await press(row('docs'))
    expect(screen.getByText('还在确认：没有收到答复。')).toBeTruthy()
    expect(button('按知识库看')).toBeNull()
    world.fake.write(FILE, declared())
    await press(button('再问一次')!)
    await waitFor(() => expect(screen.queryByText(/还在确认/u)).toBeNull())
    expect(asksOf(world, 'declare-convention')).toHaveLength(1)
  })
})

describe('turned down', () => {
  function account() {
    const kept = { value: null as string | null, revision: 1 }
    const keeper: AccountPreferences = {
      read: async () => ({ kind: 'read', value: kept.value, revision: String(kept.revision) }),
      async write(_name, value) {
        kept.value = value
        kept.revision += 1
        return { kind: 'written', revision: String(kept.revision) }
      },
    }
    return { keeper, kept }
  }

  it('it goes into the menu of the row, is not asked again on this account, and can be taken from there', async () => {
    const { keeper } = account()
    await beside(FILES, { account: keeper })
    await press(row('docs'))
    await press(button('不要，不再提「按知识库看」')!)
    expect(screen.queryByText(OFFER)).toBeNull()
    cleanup()
    await beside(FILES, { account: keeper })
    await press(row('docs'))
    expect(screen.queryByText(OFFER)).toBeNull()
    await menu('docs 能做的操作')
    await press(screen.getByRole('menuitem', { name: '按知识库看' }))
    expect(button('Obsidian 库')).toBeTruthy()
  })

  it('of the workspace itself it goes into a menu on its line', async () => {
    const { keeper } = account()
    await beside(ROOT_VAULT, { account: keeper })
    await press(button('不要，不再提「按知识库看」')!)
    expect(screen.queryByText(OFFER)).toBeNull()
    await menu('「shop」还能怎么看')
    expect(screen.getByRole('menuitem', { name: '按知识库看' })).toBeTruthy()
  })
})

describe('a directory that is declared', () => {
  const DOCS = { ...FILES, [FILE]: declared() }

  it('has its title without being opened, and as code it has none', async () => {
    const world = await beside(DOCS, { isHere: true })
    expect(row('docs').textContent).toBe('docsObsidian 库')
    world.fake.write(FILE, JSON.stringify({ conventions: { docs: 'code' } }))
    world.fake.tell()
    await idle()
    expect(row('docs').textContent).toBe('docs')
  })

  it('that nothing interprets says so under its row, opens as files do, and offers what would', async () => {
    const world = await beside(DOCS)
    await press(button('Obsidian 库')!)
    expect(world.opened).toEqual([])
    expect(row('docs').getAttribute('aria-expanded')).toBe('true')
    expect(said('docs')).toBe('这里按「Obsidian 库」组织，还没有装能读它的 Plugin。')
    await press(button('装上')!)
    await press(button('Obsidian 库')!)
    expect(world.opened).toHaveLength(1)
  })

  it.each([
    [
      'of which no plugin is known',
      () => undefined,
      NAME,
      /^这里按 obsidian-vault 组织，还没有装/u,
    ],
    [
      'that two interpret',
      (fake: ReturnType<typeof fakeFiles>) => fake.conventions.conflict(NAME, ['a', 'b']),
      NAME,
      /^「a」和「b」都要读 obsidian-vault/u,
    ],
  ])('%s says that', async (_name, become, title, words) => {
    const world = await beside(DOCS, { isKnown: false })
    become(world.fake)
    world.fake.tell()
    await idle()
    await press(button(title)!)
    expect(said('docs')).toMatch(words)
    expect(button('装上')).toBeNull()
  })

  it('in a file that cannot be read is as if it were not, and the file is named over the tree', async () => {
    await beside({ ...FILES, [FILE]: '{' }, { isHere: true })
    expect(screen.getByText('.omne/workspace.json 读不懂，所有目录都照普通样子显示。')).toBeTruthy()
    expect(row('docs').textContent).toBe('docs')
  })
})

describe('what is written down can be taken back', () => {
  const DOCS = { ...FILES, 'docs/日常/今天.md': '今天', [FILE]: declared() }
  const UNDO = '不再按 Obsidian 库 看'
  const HERE_ONLY = '只在这台机器上不按'

  it('takes the entry out of the shared file, leaves the plugin, and does not offer it at once again', async () => {
    const world = await beside(DOCS, { isHere: true })
    await press(row('docs'))
    await menu('docs 能做的操作')
    expect(items().slice(0, 2)).toEqual([UNDO, HERE_ONLY])
    await choose(UNDO)
    expect(world.fake.held(FILE)).toBe('{"conventions":{}}')
    expect(world.fake.held(LOCAL)).toBeUndefined()
    expect(row('docs').textContent).toBe('docs')
    await menu('docs 能做的操作')
    expect(items()[0]).toBe('按知识库看')
    await choose('按知识库看')
    expect(button('Obsidian 库')).toBeTruthy()
    expect(world.fake.held(FILE)).toBe(declared())
  })

  it('on this machine only it says so in the local file, and the shared one stays', async () => {
    const world = await beside(DOCS, { isHere: true })
    await menu('docs 能做的操作')
    await choose(HERE_ONLY)
    expect(world.fake.held(FILE)).toBe(declared())
    expect(world.fake.held(LOCAL)).toBe('{"conventions":{"docs":null}}')
    expect(row('docs').textContent).toBe('docs')
  })

  it('that is written on this machine has the one way back, and says when the shared file says the same', async () => {
    const world = await beside({ ...DOCS, [LOCAL]: declared() }, { isHere: true })
    await menu('docs 能做的操作')
    expect(items()).not.toContain(HERE_ONLY)
    await choose(UNDO)
    expect(world.fake.held(LOCAL)).toBe('{"conventions":{}}')
    expect(said('docs')).toBe(
      '拿掉了一条。.omne/workspace.json 里也写着，所以还按「Obsidian 库」看。',
    )
    await press(button(HERE_ONLY)!)
    expect(world.fake.held(LOCAL)).toBe('{"conventions":{"docs":null}}')
    expect(row('docs').textContent).toBe('docs')
  })

  it('of the workspace itself it is in the menu on its line', async () => {
    const world = await beside({ ...ROOT_VAULT, [FILE]: declared('.') }, { isHere: true })
    await menu('「shop」还能怎么看')
    expect(items()).toEqual([UNDO, HERE_ONLY])
    await choose(UNDO)
    expect(world.fake.held(FILE)).toBe('{"conventions":{}}')
  })

  it('that is written further up says where, and has neither', async () => {
    await beside(DOCS, { isHere: true })
    await press(row('docs'))
    await menu('日常 能做的操作')
    expect(screen.getByText('按「Obsidian 库」看，是写在 docs 上的')).toBeTruthy()
    expect(items()).toEqual(['新建目录', '改名', '移动到…', '删除'])
  })

  it('has neither where the session can only read, nor where it is only code', async () => {
    await beside(DOCS, { isHere: true, places: [place({ writable: false })] })
    fireEvent.contextMenu(row('docs'))
    await idle()
    expect(items()).not.toContain(UNDO)
    cleanup()
    const code = JSON.stringify({ conventions: { docs: 'code' } })
    await beside({ ...DOCS, [FILE]: code }, { isHere: true })
    await menu('docs 能做的操作')
    expect(items()).toEqual(['新建目录', '改名', '移动到…', '删除'])
  })

  it('that stopped says that it was not taken out, and can be left out on this machine', async () => {
    const world = await beside(DOCS, { isHere: true })
    world.fake.conventions.endsAs({
      outcome: 'not-committed',
      body: {
        why: 'not-declared',
        isInstalled: false,
        because: { kind: 'refused', reason: 'no-access' },
        aside: [],
      },
    })
    await menu('docs 能做的操作')
    await choose(UNDO)
    expect(said('docs')).toBe('没有拿掉：没有写这个工作区的权限。')
    await press(button(HERE_ONLY)!)
    expect(world.fake.held(LOCAL)).toBe('{"conventions":{"docs":null}}')
  })
})

describe('what others wrote at the same moment', () => {
  it('is told of on the row, can be read there, and goes once it is put away', async () => {
    const world = await beside()
    await press(row('docs'))
    world.fake.writing.keep('kept-1', '{ "theirs": true }')
    world.fake.conventions.putsAside('overwritten', 'kept-1')
    await press(button('按知识库看')!)
    expect(button('Obsidian 库')).toBeTruthy()
    expect(said('docs')).toBe('同一时刻别人也改了这份设置，他那一份没有丢。')
    await press(button('看被盖掉的那一份')!)
    expect(screen.getByRole('group', { name: '被盖掉的那一份' }).textContent).toContain(
      '{ "theirs": true }',
    )
    const asks = asksOf(world, 'read-overwritten').length
    world.fake.tell()
    await idle()
    expect(asksOf(world, 'read-overwritten')).toHaveLength(asks)
    await press(button('收掉')!)
    expect(row('docs').textContent).toBe('docsObsidian 库')
  })

  it('is told of also when nothing was written, and says when it cannot be read now', async () => {
    const world = await beside()
    await press(row('docs'))
    world.fake.conventions.endsAs({
      outcome: 'not-committed',
      body: {
        why: 'not-declared',
        isInstalled: false,
        because: { kind: 'conflict' },
        aside: [
          { what: 'overwritten', id: 'gone-1' },
          { what: 'leftover', id: 'gone-2' },
        ],
      },
    })
    await press(button('按知识库看')!)
    expect(screen.getByText(/^没有记下：别的程序正在改/u)).toBeTruthy()
    await press(button('看这 2 份')!)
    expect(screen.getAllByText('现在读不到那一份。')).toHaveLength(2)
  })
})

it.each([
  ['is-link', '这是一个链接，这里不跟进去'],
  ['shared', '它还有别的名字（硬链接），那个名字可能在工作区外面，这里不读'],
  ['no-access', '服务没有读它的权限'],
])('a file that is not read for %s is said to be just that', async (refused, words) => {
  const world = await beside()
  world.fake.conventions.refuses(refused)
  world.fake.tell()
  await idle()
  expect(
    screen.getByText(`.omne/workspace.json 没有读，${words}，所有目录都照普通样子显示。`),
  ).toBeTruthy()
})

it('says how many of the declared directories were not looked at', async () => {
  const both = JSON.stringify({ conventions: { docs: NAME, src: NAME } })
  const world = await beside({ ...FILES, [FILE]: both }, { isHere: true })
  world.fake.conventions.tellsOf(1)
  world.fake.tell()
  await idle()
  expect(screen.getByText('声明了太多目录，还有 1 个没有看，照普通样子显示。')).toBeTruthy()
})

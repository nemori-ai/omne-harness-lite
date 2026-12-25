// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type {
  ClaimedDirectory,
  DrbChoiceSource,
  PlaceTexts,
  WorkspaceChoice,
  WorkspaceChoiceSource,
} from '../src/cordis.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'
import { listed, listPage, page } from './fixtures/frames.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const BLOG = { workspace: 'wsp_blog', instance: 'wsi_blog' }
const SHOP = { workspace: 'wsp_shop', instance: 'wsi_shop' }
const OLD = { workspace: 'wsp_old', instance: 'wsi_old' }
const DRB = { kind: 'drb', drb: 'drb_1' }
const at = (target: typeof BLOG) => ({ kind: 'workspace', ...target })

const choice = (target: typeof BLOG, label: string): WorkspaceChoice => ({
  ...target,
  label,
  path: `/srv/${label}`,
  selectable: true,
  note: null,
})
const LISTED: WorkspaceChoiceSource['list'] = async () => ({
  kind: 'listed',
  choices: [
    choice(BLOG, 'blog'),
    choice(SHOP, 'shop'),
    { ...choice(OLD, 'old'), selectable: false, note: '用不了：这个目录不存在' },
  ],
})
const list: WorkspaceChoiceSource = { list: LISTED }
const drbs: DrbChoiceSource = {
  list: async () => ({
    kind: 'listed',
    choices: [{ drb: 'drb_1', label: '写论文', selectable: true, note: null }],
  }),
  title: async () => '写论文',
}

const attached = (target: typeof BLOG, name: string, rest: object = {}) => ({
  ...target,
  subdirectory: null,
  name,
  writable: true,
  state: 'usable',
  directory: `/srv/${name}`,
  reason: null,
  ...rest,
})
const selection = (body: object) => ({
  outcome: 'succeeded',
  body: {
    resource: null,
    state: 'default',
    directory: '/srv/default',
    roots: [],
    reason: null,
    revision: '1',
    attached: [],
    ...body,
  },
})
const IN_BLOG = selection({
  resource: at(BLOG),
  state: 'attached',
  directory: '/srv/blog',
  attached: [attached(BLOG, 'blog')],
})
const IN_SHOP = selection({
  resource: at(SHOP),
  state: 'attached',
  directory: '/srv/shop',
  attached: [attached(SHOP, 'shop')],
})
const NOWHERE = selection({})
const EMPTIED = selection({ emptied: true })
const IN_DRB = selection({
  resource: DRB,
  state: 'drb',
  directory: '/srv/blog',
  attached: [attached(BLOG, 'blog'), attached(SHOP, 'shop', { writable: false })],
})
const SHORT_DRB = selection({
  resource: DRB,
  state: 'drb',
  reason: 'no-answer',
  attached: [attached(BLOG, 'blog')],
  silent: [
    { member: 'outline', name: '提纲' },
    { member: 'board', name: '草图' },
  ],
})
const SHORT_WORDS = ['写论文 · 少了「提纲」「草图」', 'blog']
const DONE = { outcome: 'succeeded', body: { controlId: 'c', directory: null } }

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

type Mounted = Awaited<ReturnType<typeof mountModule>>
type Options = Parameters<typeof mountModule>[2]

async function mounted(options: Options = {}, source: WorkspaceChoiceSource | null = list) {
  const fake = createFakeClient()
  const view = await mountModule(fake.client, TENANT, options)
  await act(async () => {
    if (source !== null) providerOf(view.root, TAKEN.workspaceChoices).attach(source)
    providerOf(view.root, TAKEN.drbChoices).attach(drbs)
  })
  await settle()
  return { ...view, fake }
}

async function answerSelection(fake: FakeClient, answer: object): Promise<void> {
  ;(await fake.next('read-resource-selection')).answer(answer)
  await settle()
  // What closes with the answer gives the focus on once it is gone.
  await settle()
}

async function opened(fake: FakeClient, answer: object): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: '新建会话' }))
  ;(await fake.next('create-session')).answer({
    outcome: 'succeeded',
    body: { session: 'ses_a', recovered: false },
  })
  await settle()
  await answerSelection(fake, answer)
}

const line = () => document.querySelector<HTMLElement>('.omne-attached')!
const chips = () => within(line()).queryAllByRole('button')
const composer = () => screen.getByRole('textbox', { name: '输入消息' })
const field = () => screen.getByRole('combobox', { name: '换工作区' })
const rows = () => screen.getAllByRole('option').map(option => option.textContent)
const active = () => {
  const id = document.activeElement?.getAttribute('aria-activedescendant')
  return id == null ? null : document.getElementById(id)?.textContent
}
const told = (within = '.omne-attached') =>
  document.querySelector(`${within} [data-inline-notice]`)?.textContent
const foot = () => document.querySelector('.omne-place-foot')?.textContent
const actionOf = (shell: Mounted['shell'], id = 'session.workspaces') =>
  shell.items('actions').find(action => action.id === id)!
async function modO(shell: Mounted['shell'], words?: string): Promise<void> {
  await act(async () => void actionOf(shell).run(words))
  await settle()
}
async function write(words: string): Promise<void> {
  fireEvent.change(document.activeElement!, { target: { value: words } })
  await settle()
}
async function press(key: string): Promise<void> {
  fireEvent.keyDown(document.activeElement!, { key })
  await settle()
  await settle()
}

describe('the line under the composer', () => {
  it.each([
    ['nothing chosen so far, or chosen to work without one', NOWHERE, ['不选工作区'], ''],
    ['all taken away', EMPTIED, ['没有工作区'], '读写都不许；要不限目录，选「不选工作区」'],
    ['one workspace', IN_BLOG, ['blog'], ''],
    ['a DRB: its title first, then what it brings', IN_DRB, ['写论文', 'blog', 'shop'], ''],
    [
      'one that cannot be used',
      selection({
        resource: at(OLD),
        state: 'unusable',
        attached: [
          attached(OLD, 'old', {
            state: 'unusable',
            directory: null,
            reason: 'instance-unavailable',
          }),
        ],
      }),
      ['old · 用不了'],
      '',
    ],
    [
      'one in a DRB that did not answer',
      selection({
        resource: DRB,
        state: 'drb',
        attached: [
          attached(BLOG, 'blog'),
          attached(OLD, 'old', { state: 'unread', directory: null, reason: 'no-answer' }),
        ],
      }),
      ['写论文', 'blog', 'old · 暂时读不出'],
      '',
    ],
    ['a DRB of which one that is no workspace did not answer', SHORT_DRB, SHORT_WORDS, ''],
    [
      'two of one name are written out',
      selection({
        resource: DRB,
        state: 'drb',
        attached: [
          attached(BLOG, 'app', { directory: '/a/app' }),
          attached(SHOP, 'app', { directory: '/b/app' }),
        ],
      }),
      ['写论文', '/a/app', '/b/app'],
      '',
    ],
    [
      'a DRB that cannot be used',
      selection({ resource: DRB, state: 'unusable', reason: 'not-in-use' }),
      ['写论文 · 用不了'],
      '',
    ],
  ])('says %s', async (_name, answer, words, beside) => {
    const { fake } = await mounted()
    await opened(fake, answer)
    expect(chips().map(chip => chip.textContent)).toEqual(words)
    expect(line().textContent).toBe(`${words.join('')}${beside}`)
  })

  it('the hint of each has the whole of it: where it is, that it is only read, or why it cannot be used', async () => {
    const { fake } = await mounted()
    await opened(fake, IN_DRB)
    expect(chips().map(chip => chip.title)).toEqual([
      '这份 DRB 带来下面这几个工作区',
      '/srv/blog',
      '只读：/srv/shop',
    ])
    cleanup()
    const short = await mounted()
    await opened(short.fake, SHORT_DRB)
    expect(chips()[0]?.title).toBe('「提纲」「草图」没有答出来，暂时读不出')
    cleanup()
    const other = await mounted()
    await opened(other.fake, NOWHERE)
    expect(chips()[0]?.title).toBe('不选时 agent 的文件工具不限在哪个目录，比选了一个能碰到的还多')
  })

  it('when it cannot be read it says why and is read again on asking', async () => {
    const { fake } = await mounted()
    await opened(fake, { outcome: 'basis-unavailable' })
    expect(line().textContent).toBe('读不出在哪个工作区：服务端暂时不能处理，稍后再试。')
    fireEvent.click(within(line()).getByRole('button', { name: '再读一次' }))
    await answerSelection(fake, IN_BLOG)
    expect(chips().map(chip => chip.textContent)).toEqual(['blog'])
  })

  it('with nobody to list workspaces it says the directory only, and there is nothing to change', async () => {
    const fake = createFakeClient()
    const { shell } = await mountModule(fake.client, TENANT)
    await opened(fake, NOWHERE)
    expect(line().textContent).toBe('工作目录：/srv/default')
    expect(actionOf(shell).available()).toBe('现在没有能选的工作区')
    expect(screen.queryByRole('button', { name: '新会话的工作区' })).toBeNull()
  })

  it('an archived session and a frozen one show it and do not change it, and the action says why', async () => {
    const { fake, shell } = await mounted()
    await opened(fake, IN_BLOG)
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多' }), { button: 0 })
    await settle()
    fireEvent.click(screen.getByRole('menuitem', { name: '归档' }))
    ;(await fake.next('archive-session')).answer({
      outcome: 'succeeded',
      body: { controlId: 'c', recalled: false },
    })
    await settle()
    expect([line().textContent, chips()]).toEqual(['blog', []])
    expect(actionOf(shell).available()).toBe('会话已归档')
    cleanup()

    const frozen = await mounted()
    ;(await frozen.fake.next('list-sessions')).answer(
      listPage([{ ...listed('ses_f', '冻住的'), lifecycle: 'frozen' }]),
    )
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^冻住的/u }))
    await settle()
    await answerSelection(frozen.fake, IN_BLOG)
    expect([line().textContent, chips()]).toEqual(['blog', []])
    expect(actionOf(frozen.shell).available()).toBe('会话已冻结')
  })
})

describe('changing where the session works', () => {
  it('Mod+O, two letters, Enter: the picker is gone, the line shows where it goes and the caret is back in the words half written, before any answer', async () => {
    const { fake, shell } = await mounted()
    await opened(fake, IN_BLOG)
    fireEvent.change(composer(), { target: { value: '写到一半' } })
    composer().focus()
    await modO(shell)
    expect(document.activeElement).toBe(field())
    await write('sh')
    expect(rows()).toEqual(['shop/srv/shop'])
    expect(active()).toBe('shop/srv/shop')
    await press('Enter')
    const moved = await fake.next('select-resource')
    expect(moved.body).toMatchObject({
      session: 'ses_a',
      resource: at(SHOP),
      seen: { resource: at(BLOG), emptied: false },
    })
    expect(screen.queryByRole('option')).toBeNull()
    expect([line().textContent, line().getAttribute('aria-busy')]).toEqual(['shop', 'true'])
    expect(actionOf(shell).available()).toBe('正在换过去')
    expect(document.activeElement).toBe(composer())
    expect((composer() as HTMLTextAreaElement).value).toBe('写到一半')
    moved.answer(DONE)
    await settle()
    await answerSelection(fake, IN_SHOP)
    expect(chips().map(chip => chip.textContent)).toEqual(['shop'])
    expect(line().hasAttribute('aria-busy')).toBe(false)
  })

  it('Escape leaves everything as it was, and so does Enter on where it is already', async () => {
    const { fake, shell } = await mounted()
    await opened(fake, IN_BLOG)
    composer().focus()
    await modO(shell)
    await press('Escape')
    expect([screen.queryByRole('option'), document.activeElement]).toEqual([null, composer()])
    await modO(shell, 'blog')
    expect((field() as HTMLInputElement).value).toBe('blog')
    await press('Enter')
    expect(screen.queryByRole('option')).toBeNull()
    expect(fake.calls.filter(call => call.operation === 'select-resource')).toEqual([])
  })

  it('opened without words, Enter goes back to the place used before this one', async () => {
    const written: Record<string, string> = {}
    const texts: PlaceTexts = {
      read: tenant => written[tenant] ?? null,
      write: (tenant, text) => void (written[tenant] = text),
    }
    const { fake, shell } = await mounted({ placeTexts: texts })
    await opened(fake, NOWHERE)
    for (const [words, answer] of [
      ['shop', IN_SHOP],
      ['blog', IN_BLOG],
    ] as const) {
      await modO(shell, words)
      await press('Enter')
      ;(await fake.next('select-resource')).answer(DONE)
      await settle()
      await answerSelection(fake, answer)
    }
    await modO(shell)
    expect(rows().slice(0, 2)).toEqual(['blog/srv/blog', 'shop/srv/shop'])
    expect(active()).toBe('shop/srv/shop')
    const ticked = screen
      .getAllByRole('option')
      .filter(each => each.querySelector('[aria-label="现在就在这里"]'))
    expect(ticked.map(each => each.textContent)).toEqual(['blog/srv/blog'])
  })

  it('one that cannot be used stays in the list with why, and neither Enter nor a press takes it', async () => {
    const { fake, shell } = await mounted()
    await opened(fake, IN_BLOG)
    await modO(shell, 'old')
    const [old] = screen.getAllByRole('option')
    expect([old?.textContent, old?.getAttribute('aria-disabled')]).toEqual([
      'old用不了：这个目录不存在',
      'true',
    ])
    await press('Enter')
    fireEvent.click(old!)
    await settle()
    expect(fake.calls.filter(call => call.operation === 'select-resource')).toEqual([])
  })

  it('the arrows go through every row and round again; working without a workspace says what that means and is never the first', async () => {
    const { fake, shell } = await mounted()
    await opened(fake, IN_BLOG)
    await modO(shell)
    const order = rows()
    expect(order).toEqual([
      'blog/srv/blog',
      'shop/srv/shop',
      'old用不了：这个目录不存在',
      '写论文',
      '不选工作区不限目录，比选了一个能碰到的还多',
    ])
    expect(active()).toBe(order[1])
    await press('ArrowUp')
    await press('ArrowUp')
    expect(active()).toBe(order.at(-1))
    await press('Enter')
    expect((await fake.next('select-resource')).body).toMatchObject({ resource: null })
  })

  it('an Enter that ends the writing of a character picks nothing', async () => {
    const { fake, shell } = await mounted()
    await opened(fake, IN_BLOG)
    await modO(shell, 'shop')
    fireEvent.keyDown(document.activeElement!, { key: 'Enter', isComposing: true })
    await settle()
    expect(fake.calls.filter(call => call.operation === 'select-resource')).toEqual([])
  })

  it('refused, the line goes back to where it is and says why until it is dismissed or another is picked', async () => {
    const { fake, shell } = await mounted()
    await opened(fake, IN_BLOG)
    await modO(shell, 'shop')
    await press('Enter')
    ;(await fake.next('select-resource')).answer({
      outcome: 'invalid',
      body: { reason: 'not-permitted' },
    })
    await settle()
    await answerSelection(fake, IN_BLOG)
    expect(chips()[0]?.textContent).toBe('blog')
    expect(told()).toBe('没有换：没有在这个工作区里工作的权限')
    await press('a')
    expect(told()).toBe('没有换：没有在这个工作区里工作的权限')
    fireEvent.click(within(line()).getByRole('button', { name: '关闭' }))
    expect(line().textContent).toBe('blog')
  })

  it('changed elsewhere meanwhile: nothing is done, the line shows how it is now, and it says to look again', async () => {
    const { fake, shell } = await mounted()
    await opened(fake, IN_BLOG)
    await modO(shell, '写论文')
    await press('Enter')
    ;(await fake.next('select-resource')).answer({ outcome: 'conflict', body: {} })
    await settle()
    await answerSelection(fake, IN_SHOP)
    expect(told()).toBe('刚才别处改过，再看一眼')
    expect(chips()[0]?.textContent).toBe('shop')
    await modO(shell, '写论文')
    expect(told()).toBeUndefined()
    await press('Enter')
    expect((await fake.next('select-resource')).body).toMatchObject({
      seen: { resource: at(SHOP), emptied: false },
    })
  })

  it('not known whether it changed: it says so until the session is seen to stand there', async () => {
    const { fake, shell } = await mounted()
    await opened(fake, IN_BLOG)
    composer().focus()
    await modO(shell, 'shop')
    await press('Enter')
    ;(await fake.next('select-resource')).answer({ outcome: 'uncertain' })
    await settle()
    await answerSelection(fake, IN_BLOG)
    await press('a')
    expect(within(line()).getByRole('status').textContent).toBe(
      '不知道换成没有，以现在显示的为准再查一次',
    )
    fireEvent.click(within(line()).getByRole('button', { name: '再查一次' }))
    await answerSelection(fake, IN_SHOP)
    expect(line().textContent).toBe('shop')
  })

  it('says from when it holds, what happens to what is under way, and where the words in line will be done', async () => {
    const { fake, shell } = await mounted()
    await opened(fake, IN_BLOG)
    await modO(shell)
    expect(foot()).toBe('回车：换成它目录、文件范围和 AGENTS.md 从下一步起Skill 等能力从下一轮起')
    await press('Escape')
    const [observation] = fake.observations
    act(() =>
      observation?.push({
        kind: 'state',
        run: 'run_1',
        revision: '2',
        phase: 'running',
        target: null,
      } as never),
    )
    await settle()
    await modO(shell)
    expect(foot()).toContain('已经发出的动作在原来的目录做完')
  })

  it('at a DRB the change says it goes as a whole; the DRB can be opened from any chip, and nothing opens without a place for it', async () => {
    const place = (drb: string) => ({ page: 'drbs', subject: drb })
    const { fake, shell } = await mounted({ drbPlace: place })
    await opened(fake, IN_DRB)
    fireEvent.pointerDown(chips()[1]!, { button: 0, ctrlKey: false })
    await settle()
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([
      '换成别的…',
      '打开这份 DRB',
    ])
    fireEvent.click(screen.getByRole('menuitem', { name: '打开这份 DRB' }))
    await settle()
    expect([shell.navigated.at(-1), shell.subjects.at(-1)]).toEqual(['drbs', 'drb_1'])
    fireEvent.pointerDown(chips()[1]!, { button: 0, ctrlKey: false })
    await settle()
    fireEvent.click(screen.getByRole('menuitem', { name: '换成别的…' }))
    await settle()
    expect(document.activeElement).toBe(field())
    expect(foot()).toContain('回车：换成它，「写论文」整份换掉')
    cleanup()

    const bare = await mounted()
    await opened(bare.fake, IN_DRB)
    fireEvent.click(chips()[1]!)
    await settle()
    expect(field()).toBeTruthy()
  })

  it('another session open in the same page shows its own', async () => {
    const { fake, shell } = await mounted()
    ;(await fake.next('list-sessions')).answer(
      listPage([listed('ses_a', '甲'), listed('ses_b', '乙')]),
    )
    await settle()
    for (const [name, answer, words] of [
      ['甲', IN_BLOG, 'blog'],
      ['乙', IN_SHOP, 'shop'],
    ] as const) {
      fireEvent.click(screen.getByRole('button', { name }))
      await settle()
      ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page([], '1') })
      await settle()
      await answerSelection(fake, answer)
      expect(line().textContent).toBe(words)
    }
    await modO(shell, 'blog')
    await press('Enter')
    expect((await fake.next('select-resource')).body).toMatchObject({ session: 'ses_b' })
  })
})

describe('when the lists do not answer', () => {
  it('while they are read it says so; what cannot be listed is not shown as none, and is read again on asking', async () => {
    let answer: Awaited<ReturnType<typeof LISTED>> = { kind: 'unavailable', reason: '连不上服务' }
    const { fake, shell } = await mounted({}, { list: async () => answer })
    await opened(fake, IN_BLOG)
    await modO(shell)
    expect(told('.omne-place-picker')).toBe('列不出工作区：连不上服务再读一次')
    expect(rows()[0]).toBe('写论文')
    answer = await LISTED(TENANT)
    fireEvent.click(screen.getByRole('button', { name: '再读一次' }))
    await settle()
    expect(rows()[0]).toBe('blog/srv/blog')
    expect(screen.queryByText(/列不出/u)).toBeNull()
  })

  it('words nothing answers say so, and Enter then does nothing by surprise', async () => {
    const { fake, shell } = await mounted()
    await opened(fake, IN_BLOG)
    await modO(shell, 'zzz')
    expect(screen.getByText('没有对得上「zzz」的工作区')).toBeTruthy()
    expect(screen.queryByRole('option')).toBeNull()
    await press('Enter')
    expect(fake.calls.filter(call => call.operation === 'select-resource')).toEqual([])
  })
})

describe('a directory that is no workspace yet', () => {
  const NEW = { workspace: 'wsp_new', instance: 'wsi_new' }
  const claimed: ClaimedDirectory = { kind: 'claimed', ...NEW, label: 'new', registered: true }
  const claiming = () => {
    const claim = vi.fn(async () => claimed)
    return { claim, source: { list: LISTED, claim } }
  }

  it('is chosen where the machine lets a person point at it, and worked in at once', async () => {
    const { claim, source } = claiming()
    const pickDirectory = vi.fn(async (): Promise<string | null> => null)
    const { fake, shell } = await mounted({ pickDirectory }, source)
    await opened(fake, IN_BLOG)
    await modO(shell)
    const row = () => screen.getAllByRole('option').at(-1)!
    expect(row().textContent).toBe('选一个目录…没登记过的也行')
    fireEvent.click(row())
    await settle()
    expect(claim).not.toHaveBeenCalled()
    pickDirectory.mockResolvedValue('/srv/new')
    fireEvent.click(row())
    await settle()
    expect(claim.mock.calls).toEqual([[TENANT, '/srv/new', expect.any(String)]])
    expect((await fake.next('select-resource')).body).toMatchObject({ resource: at(NEW) })
  })

  it('elsewhere its path is written in the same field; a written path is always one Enter away', async () => {
    const { claim, source } = claiming()
    const { fake, shell } = await mounted({}, source)
    await opened(fake, IN_BLOG)
    await modO(shell)
    fireEvent.click(screen.getAllByRole('option').at(-1)!)
    await settle()
    expect((field() as HTMLInputElement).value).toBe('/')
    await write('/srv/new')
    expect(rows()).toEqual(['用这个目录/srv/new'])
    await press('Enter')
    expect(claim).toHaveBeenCalledTimes(1)
  })
})

describe('where new sessions start', () => {
  const name = () => document.querySelector('.omne-sessions-new-place')?.textContent ?? null
  const picker = () => screen.getByRole('button', { name: '新会话的工作区' })
  const texts = () => {
    const written: Record<string, string> = {}
    return {
      read: (tenant: string) => written[tenant] ?? null,
      write: (tenant: string, text: string) => void (written[tenant] = text),
    }
  }

  it('in the place last used, however they are made, and after the page is opened again', async () => {
    const placeTexts = texts()
    const { fake, shell } = await mounted({ placeTexts })
    await opened(fake, NOWHERE)
    expect(fake.calls.find(call => call.operation === 'create-session')?.body).not.toHaveProperty(
      'resource',
    )
    await modO(shell, 'shop')
    await press('Enter')
    ;(await fake.next('select-resource')).answer(DONE)
    await settle()
    await answerSelection(fake, IN_SHOP)
    expect(name()).toBe('shop')
    await act(async () => void actionOf(shell, 'session.new').run())
    expect((await fake.next('create-session')).body).toMatchObject({ resource: at(SHOP) })
    cleanup()

    const later = await mounted({ placeTexts, sidebarDrawn: false })
    const say = later.shell.items('say')[0]!
    void say.say(TENANT, { kind: 'new' }, '你好')
    expect((await later.fake.next('create-session')).body).toMatchObject({ resource: at(SHOP) })
  })

  it('a directory for new sessions that is refused is said in the picker, which stays for another', async () => {
    const claim = async (): Promise<ClaimedDirectory> => ({
      kind: 'refused',
      reason: '这个目录不存在',
    })
    const { shell } = await mounted({}, { list: LISTED, claim })
    await modO(shell, '/srv/gone')
    await press('Enter')
    expect(told('.omne-place-picker')).toBe('没有选成：这个目录不存在')
    await write('blog')
    await press('Enter')
    expect([name(), screen.queryByRole('option')]).toEqual(['blog', null])
  })

  it('it is chosen beside 新建会话 by the same picker, with no session asked; Mod+O opens it while no session is open', async () => {
    const { fake, shell } = await mounted()
    expect(actionOf(shell).available()).toBe(true)
    await modO(shell, 'blog')
    expect(foot()).toContain('回车：新会话从它开始')
    await press('Enter')
    expect([name(), screen.queryByRole('option')]).toEqual(['blog', null])
    fireEvent.click(picker())
    await settle()
    fireEvent.click(screen.getByRole('option', { name: /^不选工作区/u }))
    await settle()
    await settle()
    expect(name()).toBeNull()
    fireEvent.click(picker())
    await settle()
    fireEvent.click(screen.getByRole('option', { name: /^写论文/u }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /新建会话/u }))
    expect((await fake.next('create-session')).body).toMatchObject({ resource: DRB })
    expect(fake.calls.filter(call => call.operation === 'select-resource')).toEqual([])
  })

  it('a place that cannot be worked in makes no session: it says which and why, and one press makes it without', async () => {
    const { fake, shell } = await mounted()
    await modO(shell, 'shop')
    await press('Enter')
    fireEvent.click(screen.getByRole('button', { name: /新建会话/u }))
    ;(await fake.next('create-session')).answer({
      outcome: 'invalid',
      body: { resource: { reason: 'instance-unavailable' } },
    })
    await settle()
    expect(
      screen.getByText('没有建成会话：「shop」这个实例现在用不了。不选工作区时不限目录。'),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '不选工作区建' }))
    expect((await fake.next('create-session')).body).toEqual({
      createCallId: expect.any(String),
      purpose: '',
    })
    expect(name()).toBeNull()
  })
})

it('a source taken away takes the choice with it, and the rest stays', async () => {
  const fake = createFakeClient()
  const { root, shell } = await mountModule(fake.client, TENANT)
  let withdraw: () => void = () => {}
  await act(async () => {
    withdraw = providerOf(root as Context, TAKEN.workspaceChoices).attach(list)
  })
  await settle()
  expect(screen.getByRole('button', { name: '新会话的工作区' })).toBeTruthy()
  await act(async () => withdraw())
  await settle()
  expect(screen.queryByRole('button', { name: '新会话的工作区' })).toBeNull()
  expect(shell.items('sidebar').map(item => item.id)).toEqual(['session-list', 'archived-sessions'])
})

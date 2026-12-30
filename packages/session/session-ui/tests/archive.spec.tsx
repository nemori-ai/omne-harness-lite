// @vitest-environment happy-dom
import './fixtures/dom.ts'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { parseInstant } from '@omne-harness/utc-instant'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@omne-harness/ui-kit'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  ArchiveStore,
  archivedStanding,
  archiveText,
  archivedByText,
  unarchiveText,
  type ArchivedItem,
} from '../src/model/archive.ts'
import { BACK_SETTLE_MS } from '../src/model/session-driver.ts'
import type { SessionWorkspaces } from '../src/model/session-workspaces.ts'
import { ArchivedSessions } from '../src/view/archive.tsx'
import { HeadingVerbs } from '../src/view/session-verbs.tsx'
import { createFakeClient } from './fixtures/fake-client.ts'
import { iconButton } from './fixtures/icon-button.ts'
import { stubInView } from './fixtures/in-view.ts'
import { mountModule } from './fixtures/shell.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

const item = (session: string, extra: Partial<ArchivedItem> = {}): ArchivedItem =>
  ({
    session,
    createdAt: null,
    lastActivityAt: null,
    lifecycle: 'archived',
    title: `title ${session}`,
    archivedAt: null,
    archivedBy: 'person',
    ...extra,
  }) as ArchivedItem

const page = (sessions: readonly ArchivedItem[], next: string | null = null) => ({
  outcome: 'succeeded' as const,
  body: { sessions, next, completeness: 'complete' as const },
})

function clientWith(pages: readonly unknown[]) {
  const listed = vi.fn(
    async (_body: { cursor: string | null; titleContains: string | null }) =>
      pages[listed.mock.calls.length - 1] ?? page([]),
  )
  const archive = vi.fn(async () => ({
    outcome: 'succeeded',
    body: { kind: 'archived', controlId: 'c', runs: 1, backgroundCalls: 2 },
  }))
  const unarchive = vi.fn(async () => ({
    outcome: 'succeeded',
    body: { kind: 'unarchived', controlId: 'c' },
  }))
  const client = {
    'list-archived-sessions': listed,
    'archive-session': archive,
    'unarchive-session': unarchive,
  }
  return { store: new ArchiveStore(client as never), listed, archive, unarchive }
}

function workspacesWith() {
  const loadList = vi.fn()
  const workspaces = {
    acquire: () => ({ driver: { loadList }, release: () => {} }),
  } as unknown as SessionWorkspaces
  return { workspaces, loadList }
}

describe('the words of an archive (C28)', () => {
  it('says only what an archive withdrew, as withdrawn; one that withdrew nothing, or found it archived, says nothing', () => {
    const archived = (runs: number, backgroundCalls: number) =>
      archiveText({
        outcome: 'succeeded',
        body: { kind: 'archived', controlId: 'c', runs, backgroundCalls },
      })
    expect([archived(1, 2), archived(0, 1), archived(0, 0)]).toEqual([
      '归档时收起了 1 轮，撤回了 2 项后台调用',
      '归档时撤回了 1 项后台调用',
      null,
    ])
    expect(
      archiveText({ outcome: 'succeeded', body: { kind: 'already-archived', controlId: 'c' } }),
    ).toBeNull()
    expect(archiveText({ outcome: 'denied' } as never)).toBe(
      '归档没有完成：没有权限，或登录已失效。',
    )
    expect(archiveText({ outcome: 'odd' } as never)).toBe('归档没有完成：服务端没有接受。')
    expect(
      unarchiveText({ outcome: 'succeeded', body: { kind: 'not-archived', controlId: 'c' } }),
    ).toBeNull()
    expect(unarchiveText({ outcome: 'denied' } as never)).toBe(
      '撤销归档没有完成：没有权限，或登录已失效。',
    )
  })

  it('names how each session was archived when it was not the usual way, and an unknown way as unknown', () => {
    expect(
      (['person', 'auto', 'parent', null] as const).map(by =>
        archivedByText(item('s', { archivedBy: by })),
      ),
    ).toEqual([null, '闲置后自动归档', '随上级会话归档', '归档方式不明'])
  })
})

describe('the archived list (C29)', () => {
  it('reads the first page with the title text, then appends the next page', async () => {
    const { store, listed } = clientWith([page([item('a')], 'n-1'), page([item('b')])])
    store.subscribe(TENANT, () => {})
    await store.load(TENANT, ' build ')
    await store.more(TENANT)
    expect(listed.mock.calls.map(([body]) => [body.cursor, body.titleContains])).toEqual([
      [null, 'build'],
      ['n-1', 'build'],
    ])
    const view = store.read(TENANT)
    expect(view.kind === 'listed' && view.page.sessions.map(entry => entry.session)).toEqual([
      'a',
      'b',
    ])
  })

  it('reads the list again after an unarchive, and both lists are read again in the view', async () => {
    const { store, listed, unarchive } = clientWith([page([item('a')]), page([])])
    const { workspaces, loadList } = workspacesWith()
    render(<ArchivedSessions store={store} workspaces={workspaces} tenant={TENANT} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '已归档' })))
    expect(screen.getByText('title a').closest('li')?.textContent).toBe('title a')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '撤销归档' })))
    expect(unarchive).toHaveBeenCalledWith(expect.objectContaining({ session: 'a' }))
    expect(loadList).toHaveBeenCalled()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByText('没有已归档的会话。')).toBeTruthy()
    await waitFor(() => expect(listed).toHaveBeenCalledTimes(2))
  })

  it('offers finding by title only past a glance of rows, and brings what it opened into view', async () => {
    const few = clientWith([page([item('a')])])
    const { workspaces } = workspacesWith()
    const scrolled = vi.fn()
    const original = Element.prototype.scrollIntoView
    Object.assign(Element.prototype, { scrollIntoView: scrolled })
    onTestFinished(() => {
      Object.assign(Element.prototype, { scrollIntoView: original })
    })
    const measured = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    onTestFinished(() => measured.mockRestore())
    measured.mockImplementation(function (this: HTMLElement) {
      const below = this.classList.contains('omne-archived')
      return { top: below ? 700 : 0, bottom: below ? 900 : 0, height: below ? 200 : 0 } as DOMRect
    })
    const { unmount } = render(
      <ArchivedSessions store={few.store} workspaces={workspaces} tenant={TENANT} />,
    )
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '已归档' })))
    expect(screen.queryByRole('textbox', { name: '按标题里的字找' })).toBeNull()
    expect(scrolled.mock.calls).toEqual([[{ block: 'end' }]])
    unmount()
    const many = clientWith([page(['a', 'b', 'c', 'd', 'e', 'f'].map(letter => item(letter)))])
    render(<ArchivedSessions store={many.store} workspaces={workspaces} tenant={TENANT} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '已归档' })))
    expect(screen.getByRole('textbox', { name: '按标题里的字找' })).toBeTruthy()
  })

  it('opens in place under its own row, not as an overlay, and reads the list when opened', async () => {
    const { store, listed } = clientWith([page([item('a')])])
    const { workspaces } = workspacesWith()
    const { container } = render(
      <ArchivedSessions store={store} workspaces={workspaces} tenant={TENANT} />,
    )
    const trigger = screen.getByRole('button', { name: '已归档' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(listed).not.toHaveBeenCalled()
    await act(async () => fireEvent.click(trigger))
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(listed).toHaveBeenCalledTimes(1)
    const row = screen.getByText('title a').closest('li')!
    expect(container.contains(row)).toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('button', { name: '收起' })).toBeNull()
  })

  it('a row cannot be opened: no row control, no glide, and unarchive is its only action', async () => {
    const archivedAt = parseInstant(new Date(Date.now() - 3 * 86_400_000).toISOString())
    if (!archivedAt.ok) throw new Error('fixture instant')
    const { store } = clientWith([page([item('a', { archivedAt: archivedAt.value })])])
    const { workspaces } = workspacesWith()
    render(<ArchivedSessions store={store} workspaces={workspaces} tenant={TENANT} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '已归档' })))
    const row = screen.getByText('title a').closest('li')!
    expect(row.hasAttribute('data-glide-row')).toBe(false)
    expect(row.hasAttribute('data-control')).toBe(false)
    expect(row.closest('[data-glide-menu]')).toBeNull()
    expect(
      within(row)
        .getAllByRole('button')
        .map(button => button.getAttribute('aria-label')),
    ).toEqual(['撤销归档'])
    expect(iconButton(row, '撤销归档', 'undo').getAttribute('data-size')).toBe('icon-compact')
    expect(row.querySelector('time')?.textContent).toBe('3 天前')
  })

  it('an unarchive that took leaves no receipt: the row is gone from where it was', async () => {
    const { store } = clientWith([
      page([item('a'), item('b'), item('c')]),
      page([item('a'), item('c')]),
    ])
    const { workspaces } = workspacesWith()
    render(<ArchivedSessions store={store} workspaces={workspaces} tenant={TENANT} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '已归档' })))
    const rowOf = (session: string) => screen.getByText(`title ${session}`).closest('li')!
    await act(async () =>
      fireEvent.click(within(rowOf('b')).getByRole('button', { name: '撤销归档' })),
    )
    expect(screen.queryAllByRole('status')).toHaveLength(0)
    expect(screen.queryByText('title b')).toBeNull()
    expect(rowOf('a').nextElementSibling).toBe(rowOf('c'))
  })

  it('after an unarchive the focus goes to the row now in its place, else back to the heading', async () => {
    const { store } = clientWith([page([item('a'), item('b')]), page([item('a')]), page([])])
    const { workspaces } = workspacesWith()
    render(<ArchivedSessions store={store} workspaces={workspaces} tenant={TENANT} />)
    const heading = screen.getByRole('button', { name: '已归档' })
    await act(async () => fireEvent.click(heading))
    const undoOf = (session: string) =>
      within(screen.getByText(`title ${session}`).closest('li')!).getByRole('button', {
        name: '撤销归档',
      })
    undoOf('b').focus()
    await act(async () => fireEvent.click(undoOf('b')))
    expect(document.activeElement).toBe(undoOf('a'))
    await act(async () => fireEvent.click(undoOf('a')))
    expect(document.activeElement).toBe(heading)
  })

  it('says a list it cannot read and an empty list, both in a neutral voice', async () => {
    const { store } = clientWith([{ outcome: 'basis-unavailable' }, page([])])
    const { workspaces } = workspacesWith()
    render(<ArchivedSessions store={store} workspaces={workspaces} tenant={TENANT} />)
    const trigger = screen.getByRole('button', { name: '已归档' })
    await act(async () => fireEvent.click(trigger))
    const unreadable = screen.getByText('已归档的会话暂时读不到。').closest('[data-tone]')
    expect(unreadable?.getAttribute('data-tone')).toBe('neutral')
    await act(async () => fireEvent.click(trigger))
    await act(async () => fireEvent.click(trigger))
    expect(screen.getByText('没有已归档的会话。')).toBeTruthy()
    expect(screen.queryByText('已归档的会话暂时读不到。')).toBeNull()
  })

  it('the archive action in the heading says what it withdrew and reads the session list again', async () => {
    const { store, archive } = clientWith([])
    const { workspaces, loadList } = workspacesWith()
    const say = vi.fn()
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>更多</DropdownMenuTrigger>
        <DropdownMenuContent>
          <HeadingVerbs
            stores={{ archive: store, pins: null as never }}
            pinned={null}
            rename={undefined}
            workspaces={workspaces}
            settings={{ read: async () => [] } as never}
            denials={{ read: async () => [] } as never}
            tenant={TENANT}
            session="s-1"
            say={say}
          />
        </DropdownMenuContent>
      </DropdownMenu>,
    )
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: '归档' })))
    expect(archive).toHaveBeenCalledWith(expect.objectContaining({ session: 's-1' }))
    expect(say).toHaveBeenCalledWith('归档时收起了 1 轮，撤回了 2 项后台调用')
    expect(loadList).toHaveBeenCalled()
  })
})

describe('the end of the archived list reads on by itself, with no 更多 (C29, A4)', () => {
  async function opened(pages: readonly unknown[]) {
    const view = stubInView()
    const client = clientWith(pages)
    const { workspaces } = workspacesWith()
    render(<ArchivedSessions store={client.store} workspaces={workspaces} tenant={TENANT} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '已归档' })))
    return { ...client, view }
  }
  const titles = () =>
    [...document.querySelectorAll('.omne-archived-title')].map(node => node.textContent)

  it('reads the next page once the end is in view, one page at a time, and stops after the last', async () => {
    const { listed, view } = await opened([
      page([item('a')], 'n-1'),
      page([item('b')], 'n-2'),
      page([item('c')]),
    ])
    expect(screen.queryByRole('button', { name: '更多' })).toBeNull()
    expect(document.querySelector('.omne-archived')?.textContent).not.toContain('更多')
    await act(async () => view.enter())
    expect(listed.mock.calls.map(([body]) => body.cursor)).toEqual([null, 'n-1'])
    expect(titles()).toEqual(['title a', 'title b'])
    await act(async () => view.enter())
    expect(titles()).toEqual(['title a', 'title b', 'title c'])
    expect(view.watched()).toEqual([])
    await act(async () => view.enter())
    expect(listed.mock.calls.map(([body]) => body.cursor)).toEqual([null, 'n-1', 'n-2'])
  })

  it('asks nothing again while a page is still on its way', async () => {
    const { listed, view } = await opened([page([item('a')], 'n-1')])
    let answer: (value: unknown) => void = () => {}
    listed.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)) as never)
    await act(async () => view.enter())
    await act(async () => view.leave())
    await act(async () => view.enter())
    expect(listed).toHaveBeenCalledTimes(2)
    await act(async () => answer(page([item('b')])))
    expect(titles()).toEqual(['title a', 'title b'])
    expect(listed).toHaveBeenCalledTimes(2)
  })

  it('a next page it cannot read is said as the list is, neutral, with no button and no more reading', async () => {
    const { listed, view } = await opened([
      {
        outcome: 'succeeded',
        body: { sessions: [item('a')], next: 'n-1', completeness: 'partial' },
      },
      { outcome: 'basis-unavailable' },
    ])
    expect(screen.getByText('列表可能不全')).toBeTruthy()
    await act(async () => view.enter())
    const unreadable = screen.getByText('已归档的会话暂时读不到。').closest('[data-tone]')
    expect(unreadable?.getAttribute('data-tone')).toBe('neutral')
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['已归档'])
    expect(view.watched()).toEqual([])
    await act(async () => view.enter())
    expect(listed).toHaveBeenCalledTimes(2)
  })
})

describe('whether the open session is archived, as the client knows it', () => {
  it('an answer here comes first, then the archived list read, then the directory the search scanned', async () => {
    const { store } = clientWith([page([item('listed')]), page([])])
    const scanned = new Set(['scanned'])
    const heard = vi.fn()
    const standing = archivedStanding(store, {
      subscribe: () => () => {},
      has: (_tenant, session) => scanned.has(session),
      scan: () => {},
    })
    standing.subscribe(TENANT, heard)
    const read = () =>
      ['listed', 'scanned', 'here', 'neither'].map(session => standing.read(TENANT, session))
    expect(read()).toEqual([false, true, false, false])
    await store.load(TENANT, '')
    expect(read()).toEqual([true, true, false, false])
    await store.archive(TENANT, 'here')
    expect(read()).toEqual([false, true, true, false])
    expect(heard).toHaveBeenCalled()
    await standing.restore(TENANT, 'scanned')
    expect(read()).toEqual([false, false, true, false])
  })
})

describe('the archived list open while others archive (C29)', () => {
  const titles = () =>
    [...document.querySelectorAll('.omne-archived-title')].map(node => node.textContent)
  const undoOf = (session: string) =>
    within(screen.getByText(`title ${session}`).closest('li')!).getByRole('button', {
      name: '撤销归档',
    })
  const press = () =>
    act(async () => fireEvent.click(screen.getByRole('button', { name: '已归档' })))
  const see = (visibilityState: 'visible' | 'hidden') =>
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibilityState)

  /** The module on a page, with the archived list a server holds in pages of `size`; it counts the reads and may hold their answers back. */
  async function onThePage(size: number, ...sessions: string[]) {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
      vi.restoreAllMocks()
    })
    const view = stubInView()
    const fake = createFakeClient()
    const server = { sessions, held: [] as (() => void)[], holding: false, down: false }
    const listed = vi.fn(async ({ cursor }: { cursor: string | null }) => {
      const from = cursor === null ? 0 : server.sessions.indexOf(cursor) + 1
      const rows = server.sessions.slice(from, from + size)
      const last = from + size >= server.sessions.length
      const answer = server.down
        ? { outcome: 'basis-unavailable' }
        : page(
            rows.map(name => item(name)),
            last ? null : (rows.at(-1) ?? null),
          )
      if (server.holding) await new Promise<void>(let_go => server.held.push(let_go))
      return answer
    })
    const unarchive = vi.fn(async ({ session }: { session: string }) => {
      server.sessions = server.sessions.filter(name => name !== session)
      return { outcome: 'succeeded', body: { kind: 'unarchived', controlId: 'c' } }
    })
    Object.assign(fake.client, { 'list-archived-sessions': listed, 'unarchive-session': unarchive })
    await mountModule(fake.client, TENANT)
    const pass = () => act(async () => vi.advanceTimersByTimeAsync(BACK_SETTLE_MS))
    /** The server says the list of the tenant changed, and the burst settles. */
    const moved = async (...now: string[]) => {
      server.sessions = now
      await act(async () => fake.listChanged())
      await pass()
    }
    return { view, fake, server, listed, moved, pass }
  }

  it('is read again when the list of the tenant changed: once for a burst, and not while it is closed', async () => {
    const { fake, listed, moved } = await onThePage(5, 'a')
    await moved('b', 'a')
    expect(listed).not.toHaveBeenCalled()
    await press()
    expect(titles()).toEqual(['title b', 'title a'])
    expect(listed).toHaveBeenCalledTimes(1)
    for (let told = 0; told < 4; told += 1) await act(async () => fake.listChanged())
    await moved('c', 'b', 'a')
    expect(titles()).toEqual(['title c', 'title b', 'title a'])
    expect(listed).toHaveBeenCalledTimes(2)
    await press()
    await moved('a')
    expect(listed).toHaveBeenCalledTimes(2)
  })

  it('a change told just before it is closed reads nothing', async () => {
    const { fake, listed, pass } = await onThePage(5, 'a')
    await press()
    await act(async () => fake.listChanged())
    await press()
    await pass()
    expect(listed).toHaveBeenCalledTimes(1)
  })

  it('a window out of sight reads nothing, and reads once when the person is back', async () => {
    const { listed, moved, pass } = await onThePage(5, 'a')
    await press()
    see('hidden')
    await moved('b', 'a')
    expect(listed).toHaveBeenCalledTimes(1)
    see('visible')
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
    })
    await pass()
    expect(listed).toHaveBeenCalledTimes(2)
    expect(titles()).toEqual(['title b', 'title a'])
  })

  it('stays as far down as the person read it, and a row withdrawn below the first page is gone', async () => {
    const { view, listed, moved } = await onThePage(2, 'a', 'b', 'c', 'd', 'e')
    await press()
    await act(async () => view.enter())
    listed.mockClear()
    await moved('a', 'b', 'd', 'e')
    expect(titles()).toEqual(['title a', 'title b', 'title d', 'title e'])
    expect(listed).toHaveBeenCalledTimes(2)
  })

  it('an answer asked for before the latest one is let go: no row twice, none back', async () => {
    const { view, server, listed } = await onThePage(2, 'a', 'b', 'c', 'd')
    await press()
    server.holding = true
    await act(async () => view.enter())
    server.holding = false
    await act(async () => fireEvent.click(undoOf('a')))
    expect(titles()).toEqual(['title b', 'title c'])
    await act(async () => server.held.splice(0).forEach(answer => answer()))
    expect(titles()).toEqual(['title b', 'title c'])
    await act(async () => view.enter())
    expect(titles()).toEqual(['title b', 'title c', 'title d'])
    expect(listed).toHaveBeenCalledTimes(4)
  })

  it('that changes while it is read is read once more after, however often it changed', async () => {
    const { server, listed, moved } = await onThePage(5, 'a')
    server.holding = true
    await press()
    await moved('b', 'a')
    await moved('c', 'b', 'a')
    expect(listed).toHaveBeenCalledTimes(1)
    server.holding = false
    await act(async () => server.held.splice(0).forEach(answer => answer()))
    expect(titles()).toEqual(['title c', 'title b', 'title a'])
    expect(listed).toHaveBeenCalledTimes(2)
  })

  it('a change told before an unarchive here is answered by the read that follows it, not by one more', async () => {
    const { fake, listed, pass } = await onThePage(5, 'a', 'b')
    await press()
    await act(async () => {
      fake.listChanged()
      fireEvent.click(undoOf('a'))
    })
    await pass()
    expect(titles()).toEqual(['title b'])
    expect(listed).toHaveBeenCalledTimes(2)
  })

  it('an unarchive here takes its row at once, and the change Session tells of after it reads the pages shown once', async () => {
    const { view, fake, server, listed, pass } = await onThePage(2, 'a', 'b', 'c', 'd')
    await press()
    await act(async () => view.enter())
    listed.mockClear()
    await act(async () => fireEvent.click(undoOf('a')))
    expect(titles()).toEqual(['title b', 'title c', 'title d'])
    expect(listed).not.toHaveBeenCalled()
    server.sessions = ['b', 'c', 'd', 'e']
    await act(async () => fake.listChanged())
    await pass()
    await pass()
    expect(titles()).toEqual(['title b', 'title c', 'title d', 'title e'])
    expect(listed).toHaveBeenCalledTimes(2)
  })

  it('says no list is empty while there are pages after the rows taken here', async () => {
    const { pass } = await onThePage(1, 'a', 'b')
    await press()
    await act(async () => fireEvent.click(undoOf('a')))
    expect(titles()).toEqual([])
    expect(screen.queryByText('没有已归档的会话。')).toBeNull()
    await pass()
    expect(titles()).toEqual(['title b'])
  })

  it('the focus of a row withdrawn elsewhere goes to the row now in its place, and to the heading after the last', async () => {
    const { moved } = await onThePage(5, 'a', 'b', 'c')
    await press()
    undoOf('b').focus()
    // The window itself loses the focus: the element is told, and stays the active one.
    fireEvent.blur(undoOf('b'))
    await moved('a', 'c')
    expect(document.activeElement).toBe(undoOf('c'))
    await moved()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '已归档' }))
  })

  it('leaves the focus where it is when it is not on a row that left', async () => {
    const { moved } = await onThePage(5, 'a', 'b')
    await press()
    undoOf('a').focus()
    await moved('a')
    expect(document.activeElement).toBe(undoOf('a'))
    undoOf('a').blur()
    await moved()
    expect(document.activeElement).toBe(document.body)
  })

  it('a list it can no longer read is said, and comes back with the next change', async () => {
    const { server, moved } = await onThePage(5, 'a')
    await press()
    server.down = true
    await moved('a')
    expect(screen.getByText('已归档的会话暂时读不到。')).toBeTruthy()
    server.down = false
    await moved('b', 'a')
    expect(titles()).toEqual(['title b', 'title a'])
  })

  it.each(['a change told', 'a next page asked for'])(
    'as far down as it was before it could not be read, by %s',
    async by => {
      const { view, server, moved } = await onThePage(2, 'a', 'b', 'c', 'd', 'e', 'f')
      await press()
      await act(async () => view.enter())
      server.down = true
      if (by === 'a change told') await moved(...server.sessions)
      else await act(async () => view.enter())
      expect(screen.getByText('已归档的会话暂时读不到。')).toBeTruthy()
      await moved(...server.sessions)
      server.down = false
      await moved(...server.sessions)
      expect(titles()).toEqual(['title a', 'title b', 'title c', 'title d'])
    },
  )
})

// @vitest-environment happy-dom
import { parseInstant } from '@omne-harness/utc-instant'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BACK_SETTLE_MS, GATHER_MS, SessionDriver } from '../src/model/session-driver.ts'
import { stepList, type ListedSession, type SessionList } from '../src/model/session-list.ts'
import { SessionListView } from '../src/view/session-list-panel.tsx'
import { createFakeClient } from './fixtures/fake-client.ts'
import { listed, listPage } from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

afterEach(cleanup)

const row = (session: string, over: Partial<ListedSession> = {}) =>
  ({ ...listed(session, session), ...over }) as ListedSession
const pageOf = (sessions: readonly ListedSession[], next: string | null = null) => ({
  sessions,
  next,
  completeness: 'complete' as const,
})
const answer = (sessions: readonly ListedSession[], next: string | null = null) =>
  ({ outcome: 'succeeded', body: pageOf(sessions, next) }) as never
const names = (list: SessionList) =>
  'page' in list ? list.page.sessions.map(item => item.session) : null

describe('what the agent of a row is at', () => {
  const shown = (item: ListedSession, waiting: ReadonlyMap<string, 'reply'> = new Map()) => {
    render(
      <SessionListView
        list={{ kind: 'read', issued: 1, page: pageOf([item]) }}
        current={null}
        waiting={waiting}
        onOpen={vi.fn()}
        driver={{ loadList: vi.fn(), loadMoreSessions: vi.fn() } as never}
      />,
    )
    const drawn = screen.getByRole('navigation').querySelector('li')!
    return { drawn, work: drawn.querySelector<HTMLElement>('[data-work]')?.dataset['work'] }
  }

  it.each([
    ['a Run under way', { lifecycle: 'active' }, 'working', '处理中'],
    [
      'a Run, with calls left in the background',
      { lifecycle: 'active', backgroundCalls: 2 },
      'working',
      '处理中',
    ],
    [
      'calls in the background and no Run',
      { lifecycle: 'dormant', backgroundCalls: 1 },
      'awaitingBackground',
      '等后台',
    ],
  ] as const)('%s is written in the row', (_, over, work, word) => {
    const { drawn, work: mark } = shown(row('a', over))
    expect(mark).toBe(work)
    expect(within(drawn).getByText(word)).toBeDefined()
  })

  it.each([
    ['at rest', { lifecycle: 'dormant', backgroundCalls: 0 }],
    ['of a server that does not count its calls', { lifecycle: 'dormant' }],
    ['frozen', { lifecycle: 'frozen' }],
  ] as const)('nothing moves in a row %s', (_, over) => {
    expect(shown(row('a', over)).work).toBeUndefined()
  })

  it('a session that waits for the person says that, and nothing moves', () => {
    const { drawn, work } = shown(row('a', { lifecycle: 'active' }), new Map([['a', 'reply']]))
    expect(work).toBeUndefined()
    expect(within(drawn).getByText('待回复')).toBeDefined()
  })
})

describe('a list the server says has changed', () => {
  it('is read again without the person asking, and the rows follow', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(listPage([row('甲') as never]))
    await vi.waitFor(() => expect(screen.getByText('甲')).toBeDefined())
    expect(document.querySelector('[data-work]')).toBeNull()
    await act(async () => fake.listChanged())
    ;(await fake.next('list-sessions')).answer(
      listPage([row('甲', { lifecycle: 'active' }) as never]),
    )
    await vi.waitFor(() =>
      expect(document.querySelector<HTMLElement>('[data-work]')?.dataset['work']).toBe('working'),
    )
  })

  it('is read soon after the first of a burst and once more for the rest of it: a row does not go on moving after its agent stopped', async () => {
    const fake = createFakeClient()
    const due: Array<Readonly<{ run: () => void; at: number }>> = []
    let now = 0
    const schedule = (run: () => void, delayMs: number) => {
      const held = { run, at: now + delayMs }
      due.push(held)
      return () => void due.splice(due.indexOf(held) >>> 0, 1)
    }
    const until = (at: number) => {
      for (let next = due[0]; next !== undefined && next.at <= at; next = due[0]) {
        now = next.at
        due.shift()
        next.run()
      }
      now = at
    }
    const driver = new SessionDriver({ client: fake.client, tenant: TENANT as never, schedule })
    const answerWith = async (lifecycle: ListedSession['lifecycle']) => {
      ;(await fake.next('list-sessions')).answer(listPage([row('甲', { lifecycle }) as never]))
      await vi.waitFor(() => expect(driver.getState().list.kind).toBe('read'))
    }
    const reads = () => fake.calls.filter(call => call.operation === 'list-sessions').length
    driver.loadList()
    await answerWith('active')
    driver.listChanged()
    until(30)
    driver.listChanged()
    until(GATHER_MS)
    await answerWith('dormant')
    expect(reads()).toBe(2)
    for (let told = 0; told < 5; told += 1) driver.listChanged()
    until(GATHER_MS + BACK_SETTLE_MS - 1)
    await Promise.resolve()
    expect(reads()).toBe(2)
    until(GATHER_MS + BACK_SETTLE_MS)
    await answerWith('dormant')
    expect(reads()).toBe(3)
    until(10_000)
    await Promise.resolve()
    expect(reads()).toBe(3)
    driver.listChanged()
    driver.dispose()
    expect(due).toEqual([])
  })

  it('draws again only the rows that changed', () => {
    const at = (text: string) => {
      const parsed = parseInstant(text)
      if (!parsed.ok) throw new Error('fixture instant')
      return { lastActivityAt: parsed.value }
    }
    const [then, later] = ['2026-12-23T00:00:10.000Z', '2026-12-23T00:00:20.000Z']
    const before = pageOf([
      row('a', { lifecycle: 'active' }),
      row('b', at(then)),
      row('c', at(then)),
    ])
    const reading = stepList({ kind: 'read', issued: 1, page: before }, { kind: 'list-changed' })
    const { list } = stepList(reading.list, {
      kind: 'list-read',
      token: 2,
      answer: answer([row('a', { lifecycle: 'dormant' }), row('b', at(then)), row('c', at(later))]),
    })
    const after = 'page' in list ? list.page.sessions : []
    expect(
      after.map(item => item === before.sessions.find(was => was.session === item.session)),
    ).toEqual([false, true, false])
    expect(after[0]?.lifecycle).toBe('dormant')
  })

  it('that changes while it is read is read once more after, however often it changed', () => {
    const reading = stepList(
      { kind: 'read', issued: 1, page: pageOf([]) },
      { kind: 'list-changed' },
    )
    expect(reading.effects).toHaveLength(1)
    const once = stepList(reading.list, { kind: 'list-changed' })
    const twice = stepList(once.list, { kind: 'list-changed' })
    expect([...once.effects, ...twice.effects]).toEqual([])
    const after = stepList(twice.list, { kind: 'list-read', token: 2, answer: answer([row('a')]) })
    expect(after.effects).toHaveLength(1)
    const last = stepList(after.list, { kind: 'list-read', token: 3, answer: answer([row('b')]) })
    expect(last.effects).toEqual([])
    expect(names(last.list)).toEqual(['b'])
  })

  it('keeps the rows below the page it read, so a person far down the list stays there', () => {
    const at = (seconds: number) => {
      const parsed = parseInstant(`2026-12-23T00:00:${String(seconds)}.000Z`)
      if (!parsed.ok) throw new Error('fixture instant')
      return { lastActivityAt: parsed.value }
    }
    const rows = [row('a', at(50)), row('b', at(40)), row('c', at(30)), row('d', at(20))]
    const reading = stepList(
      { kind: 'read', issued: 1, page: pageOf(rows, 'after-d') },
      { kind: 'list-changed' },
    )
    const fresh = [row('c', at(59)), row('a', at(50))]
    const { list } = stepList(reading.list, {
      kind: 'list-read',
      token: 2,
      answer: answer(fresh, 'after-a'),
    })
    expect(names(list)).toEqual(['c', 'a', 'b', 'd'])
    expect('page' in list && list.page.next).toBe('after-d')
  })
})

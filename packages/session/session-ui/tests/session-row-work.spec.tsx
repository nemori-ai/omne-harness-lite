// @vitest-environment happy-dom
import { parseInstant } from '@omne-harness/utc-instant'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

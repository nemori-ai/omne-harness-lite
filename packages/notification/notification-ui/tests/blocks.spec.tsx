// @vitest-environment happy-dom
import type { Context } from '@deepseek-ai/cordis'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { notificationProtocol } from '@omne-harness/notification-protocol'
import type { ServiceKey } from '@omne-harness/shell-contract'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  PLACE_ITEMS_OF_PERSON,
  createNotificationUiModule,
  placeItems,
  type PlaceWaiting,
  type PlaceWaitings,
  type SessionTitles,
} from '../src/cordis.ts'
import { keyOf, type Entry } from '../src/model/inbox-machine.ts'
import type { StandingAnswer, StandingEntry } from '../src/model/standing.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { done, entry, instant, page, seen } from './fixtures/entries.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { startShell } from './fixtures/reference-shell.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const TITLES: Readonly<Record<string, string | null>> = {
  mail: '回信',
  launch: '上线',
  notes: '笔记',
  untitled: null,
}
const LOOSE = '不属于哪段对话'

beforeAll(stubAnimation)
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const at = (minute: number) => instant(`2026-11-18T06:${String(minute).padStart(2, '0')}:00.000Z`)
const in_ = (place: string | null, event: string, minute: number, more: Partial<Entry> = {}) =>
  entry(event, minute, { place, acceptedAt: at(minute), ...more })
const strong = { level: 'strong' } as const
const standing = (id: string, place: string | null, minute: number): StandingEntry => ({
  id,
  source: 'schedule.jobs',
  type: 'archive.awaiting',
  subject: null,
  title: `事项 ${id}`,
  locator: null,
  since: at(minute),
  level: 'weak',
  place,
})
const waits = (place: string | null, line: string, count = 1, minute = 0): PlaceWaiting => ({
  place,
  count,
  line,
  at: Date.parse(`2026-11-18T06:${String(minute).padStart(2, '0')}:00.000Z`),
})

/** A domain that puts what waits into the page, whose facts the test changes. */
function domain(first: PlaceWaitings) {
  let now = first
  const listeners = new Set<() => void>()
  return {
    async set(next: PlaceWaitings) {
      now = next
      await act(async () => {
        for (const listener of listeners) listener()
      })
    },
    plugin: {
      name: 'other-domain-ui',
      inject: ['shell'],
      apply(ctx: Context) {
        placeItems.put(ctx.shell as never, PLACE_ITEMS_OF_PERSON, {
          id: 'cards',
          title: '等你决定',
          subscribe: (_tenant, listener) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
          },
          waiting: () => now,
          render: ({ subject }) => <p>{`卡：${String(subject.place)}`}</p>,
        })
      },
    },
  }
}

type Given = Readonly<{
  entries?: readonly Entry[]
  open?: readonly StandingEntry[] | 'unreadable'
  waiting?: PlaceWaitings
  focus?: Entry
}>

async function shown({ entries = [], open = [], waiting, focus }: Given) {
  const { root, shell } = await startShell()
  shell.tenant = TENANT
  const fake = createFakeClient()
  const asked = { titles: [] as (readonly string[])[], standing: 0 }
  const listStanding = async (): Promise<StandingAnswer> => {
    asked.standing += 1
    return open === 'unreadable'
      ? { outcome: 'basis-unavailable' }
      : { outcome: 'succeeded', body: { items: open } }
  }
  await serveProtocol(root, notificationProtocol, {
    ...fake.client,
    'list-standing': listStanding,
  } as never)
  const sessionTitles = 'test.session-titles' as ServiceKey<SessionTitles>
  shell.offer(sessionTitles, {
    read: async (_tenant, sessions) => {
      asked.titles.push(sessions)
      return new Map(sessions.flatMap(id => (id in TITLES ? [[id, TITLES[id] ?? null]] : [])))
    },
  })
  const other = domain(waiting ?? { kind: 'read', places: [] })
  const fork = root.plugin(other.plugin)
  await fork
  await root.plugin(
    createNotificationUiModule({
      sessionTitles,
      targets: { session: ref => ({ page: 'session', subject: ref }) },
    }),
  )
  const [item] = shell.items('pages')
  const view = render(
    <>{item!.render({ scope: TENANT, ...(focus && { subject: keyOf(focus) }) })}</>,
  )
  await settle()
  await act(async () => fake.observations[0]!.frame())
  ;(await fake.next('list-inbox')).answer(page(entries))
  await settle()
  return {
    asked,
    other,
    fake,
    shell,
    view,
    leave: async () => {
      await fork.dispose()
      await settle()
    },
    async again(next: readonly Entry[]) {
      await act(async () => fake.observations[0]!.frame('inbox'))
      ;(await fake.next('list-inbox')).answer(page(next))
      await settle()
    },
  }
}

const blocks = () =>
  screen
    .getAllByRole('region')
    .filter(region => region.classList.contains('place-block'))
    .map(region => region.getAttribute('aria-label'))
const block = (name: string) => within(screen.getByRole('region', { name }))
const opens = () =>
  screen
    .getAllByRole('region')
    .filter(region => region.dataset['state'] === 'open')
    .map(region => region.getAttribute('aria-label'))
const headOf = (name: string) =>
  screen.getByRole('region', { name }).querySelector('.place-block-press')!
const titles = (name: string) =>
  [
    ...screen
      .getByRole('region', { name })
      .querySelectorAll('.notification-title, .notification-standing-title'),
  ].map(each => each.textContent)

describe('the notification page in blocks, one for each conversation', () => {
  it('puts what waits, what is still open and what came of one conversation together, in that order; the newest notification first', async () => {
    await shown({
      entries: [in_('mail', 'a', 1), in_('mail', 'b', 2), in_('launch', 'c', 3), in_(null, 'd', 4)],
      open: [standing('s', 'mail', 5)],
      waiting: { kind: 'read', places: [waits('mail', '这样回可以吗')] },
    })
    expect(blocks()).toEqual(['回信', '上线', LOOSE])
    expect(titles('回信')).toEqual(['事项 s', 'Title b', 'Title a'])
    const own = screen.getByRole('region', { name: '回信' })
    const card = block('回信').getByText('卡：mail')
    const [first] = own.querySelectorAll('.notification-list')
    expect(card.compareDocumentPosition(first!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getAllByText(/^卡：/)).toHaveLength(1)
  })

  it('orders the blocks: what waits, what is strong and not seen, then what moved last; what belongs nowhere is last', async () => {
    await shown({
      entries: [
        in_(null, 'loose', 50, strong),
        in_('notes', 'old', 1, strong),
        in_('launch', 'late', 40),
        in_('gone', 'seen', 41, { ...strong, marks: seen }),
      ],
      waiting: { kind: 'read', places: [waits('mail', '等你')] },
    })
    expect(blocks()).toEqual(['回信', '笔记', '一个会话', '上线', LOOSE])
  })

  it('opens the first block and says of a closed one what is inside: the first that waits and how many more, how many are new', async () => {
    await shown({
      entries: [in_('mail', 'a', 1), in_('launch', 'b', 2), in_('launch', 'c', 3, { marks: seen })],
      waiting: {
        kind: 'read',
        places: [waits('mail', '先回哪封', 1, 9), waits('launch', '现在上线吗', 3, 8)],
      },
    })
    expect(opens()).toEqual(['回信'])
    expect(headOf('回信').textContent).toBe('回信')
    expect(headOf('上线').textContent).toBe('上线现在上线吗　另有 2 件')
    expect(block('上线').getByLabelText('3 件等你').textContent).toBe('3')
    expect(block('上线').getByText('1 条新的')).toBeTruthy()
    fireEvent.click(headOf('上线'))
    expect(opens()).toEqual(['回信', '上线'])
  })

  it('goes to the conversation by a button of its own, and offers none where it does not know the conversation', async () => {
    const { shell } = await shown({
      entries: [
        in_('mail', 'a', 3),
        in_('gone', 'b', 2),
        in_('untitled', 'c', 1),
        in_(null, 'd', 1),
      ],
    })
    fireEvent.click(block('回信').getByRole('button', { name: '去这段对话' }))
    expect(shell.navigated).toEqual(['session'])
    expect(block('新会话').getByRole('button', { name: '去这段对话' })).toBeTruthy()
    for (const name of ['一个会话', LOOSE])
      expect(block(name).queryByRole('button', { name: '去这段对话' })).toBeNull()
  })

  it('while it is read, new ones move no block: a new block comes after the last of its rank', async () => {
    const before = [in_('mail', 'a', 20), in_('launch', 'b', 10), in_(null, 'd', 1)]
    const { again, other } = await shown({ entries: before })
    expect(blocks()).toEqual(['回信', '上线', LOOSE])
    await again([...before, in_('launch', 'c', 30, strong), in_('notes', 'n', 40)])
    expect(blocks()).toEqual(['回信', '上线', '笔记', LOOSE])
    expect(opens()).toEqual(['回信'])
    await other.set({ kind: 'read', places: [waits('gone', '等你')] })
    expect(blocks()).toEqual(['一个会话', '回信', '上线', '笔记', LOOSE])
    expect(opens()).toEqual(['回信'])
  })

  it('folds what is over three, marks the fold when something strong and unseen is in it, and stays unfolded', async () => {
    const many = [1, 2, 3, 4].map(n => in_('mail', `m${n}`, n))
    const { again } = await shown({ entries: many })
    expect(titles('回信')).toEqual(['Title m4', 'Title m3', 'Title m2'])
    const fold = () => block('回信').getByRole('button', { name: /另有/ })
    expect(fold().textContent).toBe('另有 1 条')
    expect(fold().querySelector('svg')).toBeNull()
    await again([in_('mail', 'm0', 0, strong), ...many])
    expect(fold().textContent).toBe('另有 2 条')
    expect(fold().querySelector('svg[data-icon="warning"]')).not.toBeNull()
    fireEvent.click(fold())
    expect(titles('回信')).toHaveLength(5)
    await again([in_('mail', 'm0', 0), ...many, in_('mail', 'm5', 5)])
    expect(titles('回信')).toHaveLength(6)
  })

  it('three are not folded', async () => {
    await shown({ entries: [1, 2, 3].map(n => in_('mail', `m${n}`, n)) })
    expect(titles('回信')).toHaveLength(3)
    expect(block('回信').queryByRole('button', { name: /另有/ })).toBeNull()
  })

  it('opens the block of the notification it was brought up on, unfolded as far as that one', async () => {
    const many = [1, 2, 3, 4, 5].map(n => in_('launch', `l${n}`, n))
    await shown({ entries: [in_('mail', 'a', 30), ...many], focus: many[0]! })
    expect(blocks()).toEqual(['回信', '上线'])
    expect(opens()).toContain('上线')
    expect(document.activeElement?.textContent).toBe('Title l1')
    fireEvent.click(headOf('上线'))
    expect(opens()).not.toContain('上线')
  })

  it('settles all the notifications of one block by its menu, and nothing of the others', async () => {
    const { fake } = await shown({
      entries: [in_('mail', 'a', 1), in_('mail', 'b', 2), in_('launch', 'c', 0)],
    })
    fireEvent.keyDown(block('回信').getByRole('button', { name: '这一块的更多动作' }), {
      key: 'Enter',
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: '这 2 条通知都办完' }))
    await settle()
    const marked = fake.calls.filter(call => call.operation === 'mark')
    expect(marked.map(({ body }) => [body.event, body.operation])).toEqual([
      ['b', 'done'],
      ['a', 'done'],
    ])
  })

  it('under everything a block holds what is settled after what is open, and a block of settled ones alone is there', async () => {
    const { fake } = await shown({ entries: [in_('mail', 'a', 1)] })
    fireEvent.click(screen.getByRole('button', { name: '全部', pressed: false }))
    ;(await fake.next('list-inbox')).answer(
      page([
        in_('mail', 'a', 1),
        in_('mail', 'b', 2, { marks: done }),
        in_('launch', 'c', 0, { marks: done }),
      ]),
    )
    await settle()
    expect(titles('回信')).toEqual(['Title a', 'Title b'])
    expect(block('回信').getByText('已了结')).toBeTruthy()
    expect(titles('上线')).toEqual(['Title c'])
  })

  it('puts a post of an agent from before places were told with the session it was written in', async () => {
    const old = entry('w', 1, { source: 'agent.posts', subject: 'mail' })
    await shown({ entries: [old, entry('x', 2, { subject: 'repo/a' })] })
    expect(titles('回信')).toEqual(['Title w'])
    expect(titles(LOOSE)).toEqual(['Title x'])
  })
})

describe('when one of the three cannot be read', () => {
  it('says of what waits that it cannot be read, with a retry, and draws the others', async () => {
    let tried = 0
    const { other } = await shown({
      entries: [in_('mail', 'a', 1)],
      waiting: { kind: 'unreadable', why: '要你决定的事读不出来：断了', again: () => (tried += 1) },
    })
    const said = screen.getByText('要你决定的事读不出来：断了').closest('[data-inline-notice]')!
    expect(titles('回信')).toEqual(['Title a'])
    fireEvent.click(within(said as HTMLElement).getByRole('button', { name: '重试' }))
    expect(tried).toBe(1)
    await other.set({ kind: 'read', places: [waits('mail', '等你')] })
    expect(screen.queryByText(/读不出来/)).toBeNull()
    expect(block('回信').getByText('卡：mail')).toBeTruthy()
  })

  it('says of what is still open that it cannot be read, asks again on retry, and draws the others', async () => {
    const { asked } = await shown({ entries: [in_('mail', 'a', 1)], open: 'unreadable' })
    const said = screen.getByText('要你处理的事现在读不出。').closest('[data-inline-notice]')!
    expect(titles('回信')).toEqual(['Title a'])
    const before = asked.standing
    fireEvent.click(within(said as HTMLElement).getByRole('button', { name: '重试' }))
    await settle()
    expect(asked.standing).toBe(before + 1)
  })

  it('a domain whose code throws is told by its name, and what it put goes with it', async () => {
    const { root, shell } = await startShell()
    shell.tenant = TENANT
    const fake = createFakeClient()
    await serveProtocol(root, notificationProtocol, fake.client)
    await root.plugin(createNotificationUiModule())
    const fork = root.plugin({
      name: 'broken-ui',
      inject: ['shell'],
      apply(ctx: Context) {
        placeItems.put(ctx.shell as never, PLACE_ITEMS_OF_PERSON, {
          id: 'broken',
          title: '坏的',
          subscribe: () => () => undefined,
          waiting: () => {
            throw new Error('broken')
          },
          render: () => null,
        })
      },
    })
    await fork
    render(<>{shell.items('pages')[0]!.render({ scope: TENANT })}</>)
    await settle()
    expect(screen.getByText('「坏的」里等你的事读不出来。')).toBeTruthy()
    await act(async () => fork.dispose())
    await settle()
    expect(screen.queryByText(/读不出来/)).toBeNull()
  })
})

it('what a domain put leaves with it, and so does a block that held nothing else', async () => {
  const { leave } = await shown({
    entries: [in_('mail', 'a', 1)],
    waiting: { kind: 'read', places: [waits('mail', '等你'), waits('launch', '等你')] },
  })
  expect(blocks()).toEqual(['回信', '上线'])
  await leave()
  expect(blocks()).toEqual(['回信'])
  expect(screen.queryByText(/^卡：/)).toBeNull()
})

it('asks as many times for fifty conversations as for five', async () => {
  const asks = async (count: number) => {
    const entries = Array.from({ length: count }, (_, n) => in_(`s${n}`, `e${n}`, n % 60))
    const { asked, fake } = await shown({ entries })
    expect(blocks()).toHaveLength(count)
    const calls = fake.calls.map(({ operation }) => operation)
    cleanup()
    return { titles: asked.titles.length, standing: asked.standing, calls }
  }
  const five = await asks(5)
  expect(five.titles).toBe(1)
  expect(await asks(50)).toEqual(five)
})

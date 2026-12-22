// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readTenantText } from '@omne-harness/public-contract'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { InboxHub } from '../src/index.ts'
import {
  StandingDriver,
  standingOf,
  type StandingAnswer,
  type StandingEntry,
} from '../src/model/standing.ts'
import { StandingSection, type Locate } from '../src/view/standing-section.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { instant } from './fixtures/entries.ts'
import { createFakeClient } from './fixtures/fake-client.ts'

beforeAll(stubAnimation)
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const item = (id: string, more: Partial<StandingEntry> = {}): StandingEntry => ({
  id,
  source: 'calendar.supply',
  type: 'running-low',
  subject: null,
  title: `事项 ${id}`,
  locator: null,
  since: instant('2026-11-30T00:00:00.000Z'),
  level: 'weak',
  ...more,
})
const listed = (...items: StandingEntry[]): StandingAnswer => ({
  outcome: 'succeeded',
  body: { items },
})

describe('what an answer about the open items becomes', () => {
  it.each([
    ['an empty list', listed(), { kind: 'read', items: [] }],
    ['a list', listed(item('a')), { kind: 'read', items: [item('a')] }],
    ['denied', { outcome: 'denied' }, { kind: 'absent' }],
    ['no such operation', { outcome: 'absent' }, { kind: 'absent' }],
    ['unavailable', { outcome: 'unavailable' }, { kind: 'unreadable' }],
    ['basis-unavailable', { outcome: 'basis-unavailable' }, { kind: 'unreadable' }],
    ['unknown', { outcome: 'unknown' }, { kind: 'unreadable' }],
    ['invalid', { outcome: 'invalid' }, { kind: 'unreadable' }],
    ['succeeded with no body', { outcome: 'succeeded' }, { kind: 'unreadable' }],
    [
      'a refusal that carries a body',
      { outcome: 'invalid', body: { items: [] } },
      { kind: 'unreadable' },
    ],
  ] as const)(
    '%s: only a list read is a list, and none read is never none',
    (_label, answer, state) => {
      expect(standingOf(answer)).toEqual(state)
    },
  )
})

describe('the reader of the open items', () => {
  it('reads when asked, keeps the last answer, and takes a reader that throws as not read', async () => {
    const answers: (StandingAnswer | Error)[] = [listed(item('a')), new Error('down')]
    const driver = new StandingDriver(async () => {
      const next = answers.shift()!
      if (next instanceof Error) throw next
      return next
    })
    const seen: unknown[] = []
    driver.subscribe(() => seen.push(driver.getState()))
    expect(driver.getState()).toEqual({ kind: 'idle' })
    driver.read()
    await settle()
    driver.read()
    await settle()
    expect(seen).toEqual([{ kind: 'read', items: [item('a')] }, { kind: 'unreadable' }])
  })

  it('an answer that comes after a later read was asked is dropped', async () => {
    const resolvers: ((answer: StandingAnswer) => void)[] = []
    const driver = new StandingDriver(() => new Promise(resolve => resolvers.push(resolve)))
    driver.read()
    await settle()
    driver.read()
    await settle()
    resolvers[1]!(listed(item('new')))
    await settle()
    resolvers[0]!(listed(item('old')))
    await settle()
    expect(driver.getState()).toEqual({ kind: 'read', items: [item('new')] })
  })

  it('a listener that left is not told again', async () => {
    const driver = new StandingDriver(async () => listed())
    let told = 0
    const leave = driver.subscribe(() => (told += 1))
    driver.read()
    await settle()
    leave()
    driver.read()
    await settle()
    expect(told).toBe(1)
  })

  it('after it is disposed it reads nothing and tells nobody', async () => {
    let asked = 0
    const driver = new StandingDriver(async () => {
      asked += 1
      return listed()
    })
    driver.dispose()
    driver.read()
    await settle()
    expect(asked).toBe(0)
    expect(driver.getState()).toEqual({ kind: 'idle' })
  })
})

describe('the hub and the operation of the server', () => {
  const tenant = readTenantText(
    '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}',
  )!

  it('a server without the operation is not asked, and nothing is drawn of it', async () => {
    const fake = createFakeClient()
    const driver = new InboxHub({ client: fake.client }).standing(tenant)
    driver.read()
    await settle()
    expect(driver.getState()).toEqual({ kind: 'absent' })
    expect(fake.calls).toEqual([])
  })

  it('a server with it is asked for the person of the tenant, and one reader serves the tenant', async () => {
    const bodies: unknown[] = []
    const client = {
      ...createFakeClient().client,
      'list-standing': async (body: unknown) => {
        bodies.push(body)
        return listed(item('a'))
      },
    }
    const hub = new InboxHub({ client: client as never })
    const driver = hub.standing(tenant)
    expect(hub.standing(tenant)).toBe(driver)
    driver.read()
    await settle()
    expect(bodies).toEqual([{ tenant, recipient: { kind: 'person' } }])
    expect(driver.getState()).toEqual({ kind: 'read', items: [item('a')] })
  })
})

describe('the column of what is still open', () => {
  function shown(answers: StandingAnswer[], locate: Locate = () => undefined) {
    let asked = 0
    const driver = new StandingDriver(async () => {
      asked += 1
      return answers.shift() ?? listed()
    })
    const labels: Record<string, string> = { 'calendar.supply': '日历供应' }
    const draw = (readAgain: number) => (
      <StandingSection
        driver={driver}
        readAgain={readAgain}
        sourceLabel={source => labels[source]}
        locate={locate}
      />
    )
    const view = render(draw(0))
    return { asked: () => asked, again: (count: number) => view.rerender(draw(count)), view }
  }
  const column = () => screen.queryByRole('region', { name: '要你处理' })

  it('lists each with its source and how long it has been open, counts them, and marks the strong ones', async () => {
    shown([listed(item('a'), item('b', { level: 'strong', source: 'other.source' }))])
    await settle()
    expect(within(column()!).getByRole('heading').textContent).toBe('要你处理 2')
    const rows = within(column()!).getAllByRole('listitem')
    expect(
      rows.map(row => row.querySelector('.notification-copy > :first-child')?.textContent),
    ).toEqual(['事项 a', '事项 b'])
    expect(
      rows.map(row => row.querySelector('.notification-meta')?.textContent?.split(' · ')[0]),
    ).toEqual(['日历供应', rows[1]!.querySelector('time')!.textContent])
    expect(rows.map(row => row.querySelector('svg[data-icon="warning"]') !== null)).toEqual([
      false,
      true,
    ])
    expect(
      document.querySelectorAll('[data-omne-part="notification.page.standing.row"]'),
    ).toHaveLength(2)
  })

  it('a thing whose locator leads somewhere is a press that goes there; another shows no locator', async () => {
    const went: string[] = []
    const locate: Locate = locator =>
      locator.kind === 'calendar' ? { name: '去日历', go: () => went.push(locator.ref) } : undefined
    shown(
      [
        listed(
          item('a', { locator: { kind: 'calendar', ref: 'cal-1' } }),
          item('b', { locator: { kind: 'extension', ref: 'plugin:x' } }),
          item('c'),
        ),
      ],
      locate,
    )
    await settle()
    const [a, b, c] = within(column()!).getAllByRole('listitem')
    fireEvent.click(within(a!).getByRole('button', { name: '事项 a' }))
    expect(went).toEqual(['cal-1'])
    expect(a!.querySelector('.notification-place')?.textContent).toBe('去日历')
    expect(b!.querySelector('.notification-place')).toBeNull()
    expect(within(b!).queryByRole('button')).toBeNull()
    expect(b!.querySelector('.notification-meta')?.textContent).not.toContain('plugin:x')
    expect(within(c!).queryByRole('button')).toBeNull()
    expect(a!.querySelector('.notification-meta')?.textContent).not.toContain('cal-1')
  })

  it('draws nothing while nothing is read, when nothing is open, and when the server has no such list', async () => {
    shown([listed()])
    expect(column()).toBeNull()
    await settle()
    expect(column()).toBeNull()
    cleanup()
    shown([{ outcome: 'absent' }])
    await settle()
    expect(column()).toBeNull()
  })

  it('says it cannot be read, never that there is none, and reads again on retry', async () => {
    const { asked } = shown([{ outcome: 'basis-unavailable' }, listed(item('a'))])
    await settle()
    expect(within(column()!).getByRole('status').textContent).toContain('要你处理的事现在读不出。')
    expect(within(column()!).queryByRole('listitem')).toBeNull()
    fireEvent.click(within(column()!).getByRole('button', { name: '重试' }))
    await settle()
    expect(asked()).toBe(2)
    expect(within(column()!).getAllByRole('listitem')).toHaveLength(1)
  })

  it('reads again whenever the inbox was read again, and keeps the last list on screen meanwhile', async () => {
    const { asked, again } = shown([listed(item('a')), listed(item('a'), item('b'))])
    await settle()
    expect(asked()).toBe(1)
    again(1)
    expect(within(column()!).getAllByRole('listitem')).toHaveLength(1)
    await settle()
    expect(asked()).toBe(2)
    expect(within(column()!).getAllByRole('listitem')).toHaveLength(2)
  })
})

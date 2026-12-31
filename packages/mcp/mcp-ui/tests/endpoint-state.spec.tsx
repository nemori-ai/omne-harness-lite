// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { parseInstant } from '@omne-harness/utc-instant'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { McpPage, type McpStatus } from '../src/index.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import {
  TENANT,
  endpoint,
  fakeGovernance,
  otherRow,
  permissionRow,
  readOf,
} from './fixtures/fake-governance.tsx'
import { action, answered, fakeStatus, observed, stood } from './fixtures/fake-status.ts'

beforeAll(stubAnimation)

afterEach(cleanup)

const LIST = '这个接入点的动作'

function shownWith(status: McpStatus | null) {
  const fake = fakeGovernance(
    readOf(endpoint('context7', [permissionRow(), otherRow('target', 'ordinary')])),
  )
  render(<McpPage governance={fake.governance} tenant={TENANT} status={status} />)
  return fake
}

const section = () => screen.getByRole('region', { name: 'context7' })

it('E1 under the name, one status line: nothing while it is connected, else the reason the endpoint gave', async () => {
  shownWith(fakeStatus(answered(stood(), [])).status)
  expect(await screen.findByText('这个接入点没有动作。')).toBeTruthy()
  expect(section().querySelector('[data-omne-part="mcp.endpoint.status"]')?.textContent).toBe('')
  expect(
    section().querySelector('.mcp-endpoint-head + [data-omne-part="mcp.endpoint.status"]'),
  ).not.toBeNull()
  cleanup()
  const lost = stood({
    connection: { state: 'lost', reason: 'the endpoint could not be reached' },
  })
  shownWith(fakeStatus(answered(lost, null)).status)
  expect(await screen.findByText('连不上：它的地址打不开')).toBeTruthy()
  fireEvent.click(within(section()).getByRole('button', { name: '详情' }))
  expect(await screen.findByText('the endpoint could not be reached')).toBeTruthy()
  cleanup()
  shownWith(
    fakeStatus(answered(stood({ connection: { state: 'preparing', reason: null } }), null)).status,
  )
  expect(await screen.findByText('正在连接')).toBeTruthy()
  cleanup()
  const degraded = stood({
    connection: { state: 'degraded', reason: 'the actions of the endpoint could not be listed' },
  })
  shownWith(fakeStatus(answered(degraded, null)).status)
  expect(await screen.findByText('动作取不全：对方没有列出动作')).toBeTruthy()
})

it('E8 while the endpoint is read, the status line says so through the loading part', () => {
  const status: McpStatus = {
    'read-endpoint': () => new Promise(() => undefined),
    'refresh-endpoint': () => new Promise(() => undefined),
  }
  shownWith(status)
  expect(screen.getByRole('status', { name: '正在读取状态……' })).toBeTruthy()
})

it('E9 another tenant: an answer for the one before, coming late, does not take its place', async () => {
  let late: (value: ReturnType<typeof answered>) => void = () => undefined
  const reads = [
    new Promise<ReturnType<typeof answered>>(resolve => (late = resolve)),
    Promise.resolve(answered(stood(), [])),
  ]
  const status: McpStatus = {
    'read-endpoint': () => reads.shift()!,
    'refresh-endpoint': () => new Promise(() => undefined),
  }
  const fake = fakeGovernance(readOf(endpoint('context7', [permissionRow()])))
  const other = TENANT.replace('acc_00000000000000000000000001', 'acc_00000000000000000000000002')
  const view = render(<McpPage governance={fake.governance} tenant={TENANT} status={status} />)
  view.rerender(<McpPage governance={fake.governance} tenant={other} status={status} />)
  expect(await screen.findByText('这个接入点没有动作。')).toBeTruthy()
  const gone = stood({ connection: { state: 'lost', reason: 'the endpoint could not be reached' } })
  await act(async () => late(answered(gone, null)))
  expect(section().querySelector('[data-omne-part="mcp.endpoint.status"]')?.textContent).toBe('')
  expect(screen.queryByText(/连不上/)).toBeNull()
})

it('E10 every 刷新 fetches once and reads once more', async () => {
  const none = answered(stood({ catalog: { kind: 'not-acquired', reason: null } }), null)
  const fake = fakeStatus(none, none, none)
  shownWith(fake.status)
  for (let turn = 0; turn < 2; turn += 1) {
    fireEvent.click(await screen.findByRole('button', { name: '刷新' }))
    await act(async () => undefined)
  }
  expect(fake.calls).toEqual([
    'read context7',
    'refresh context7',
    'read context7',
    'refresh context7',
    'read context7',
  ])
})

it('E11 a tenant text the page cannot read: nothing is asked, the status cannot be read', () => {
  const fake = fakeStatus(answered(stood(), []))
  const governance = fakeGovernance(readOf(endpoint('context7', [permissionRow()])))
  render(<McpPage governance={governance.governance} tenant="not a tenant" status={fake.status} />)
  expect(screen.getByText('状态读不出。')).toBeTruthy()
  expect(fake.calls).toEqual([])
})

it('C406 the status line says how many skills the endpoint brings, and how many were not taken', async () => {
  shownWith(
    fakeStatus(answered(stood({ skills: { kind: 'acquired', taken: 3, refused: 1 } }), [])).status,
  )
  expect(await screen.findByText('带 3 个技能（1 个没装上）')).toBeTruthy()
  cleanup()
  shownWith(
    fakeStatus(answered(stood({ skills: { kind: 'acquired', taken: 2, refused: 0 } }), [])).status,
  )
  expect(await screen.findByText('带 2 个技能')).toBeTruthy()
  cleanup()
  shownWith(fakeStatus(answered(stood({ skills: { kind: 'not-offered' } }), [])).status)
  expect(await screen.findByText('这个接入点没有动作。')).toBeTruthy()
  expect(section().querySelector('[data-omne-part="mcp.endpoint.status"]')?.textContent).toBe('')
})

it('E2 it cannot be used: the status line says why, the credential that is missing too', async () => {
  const blocked = stood({
    connection: { state: 'none', reason: null },
    credential: 'absent',
    use: { kind: 'blocked', reason: 'the endpoint is disabled' },
  })
  shownWith(fakeStatus(answered(blocked, null)).status)
  expect(await screen.findByText('还没连过；凭据没配；不能用：这个接入点禁用了')).toBeTruthy()
  cleanup()
  shownWith(fakeStatus(answered(stood({ credential: 'invalid' }), [])).status)
  expect(await screen.findByText('凭据的配值不对')).toBeTruthy()
})

it('E2b a credential the endpoint rejected: the status line says so and where to change it (C101)', async () => {
  const reason =
    'the credential of the endpoint was rejected by the endpoint; the person needs to set the right one, or connect again if the endpoint signs in with OAuth'
  const rejected = stood({
    connection: { state: 'lost', reason },
    credential: 'present',
    credentialState: 'rejected',
  })
  shownWith(fakeStatus(answered(rejected, null)).status)
  expect(
    await screen.findByText(
      '连不上：凭据被对方拒绝：在下面「凭据」一行换一个对的，OAuth 的接入点重新连接；凭据被拒：在下面「凭据」一行换一个对的',
    ),
  ).toBeTruthy()
})

it('E3 after the setting rows, one line per action: its name and summary, and why it cannot be called', async () => {
  const read = answered(stood({ catalog: { kind: 'acquired', actions: 2 } }), [
    action('search', '[peer] Search the docs'),
    action('fetch', '[peer] Fetch a page', 'the endpoint does not offer this action now'),
  ])
  shownWith(fakeStatus(read).status)
  const list = await screen.findByRole('list', { name: LIST })
  expect(
    within(list)
      .getAllByRole('listitem')
      .map(item => item.textContent),
  ).toEqual([
    'search[peer] Search the docs',
    'fetch[peer] Fetch a page（用不了：对方现在不提供这个动作）',
  ])
  expect(
    section().querySelector('.mcp-endpoint-settings ~ [data-omne-part="mcp.endpoint.actions"]'),
  ).not.toBeNull()
  cleanup()
  shownWith(fakeStatus(answered(stood(), [])).status)
  expect(await screen.findByText('这个接入点没有动作。')).toBeTruthy()
})

it('E4 no actions acquired yet: says so with the reason, and 刷新 fetches them again, then reads the endpoint once more', async () => {
  const fake = fakeStatus(
    answered(
      stood({
        connection: { state: 'none', reason: null },
        catalog: { kind: 'not-acquired', reason: 'the address of the endpoint is not set' },
      }),
      null,
    ),
    answered(stood({ catalog: { kind: 'acquired', actions: 1 } }), [action('search', 'Search')]),
  )
  shownWith(fake.status)
  expect(
    await screen.findByText('动作清单还没取得：还没有连接目标：在下面「连接目标」一行填上。'),
  ).toBeTruthy()
  expect(screen.getAllByText('the address of the endpoint is not set')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  expect(await screen.findByRole('list', { name: LIST })).toBeTruthy()
  expect(fake.calls).toEqual(['read context7', 'refresh context7', 'read context7'])
})

it('E5 while the refresh runs the block waits, 刷新 stays with the focus and sends no second one; an unknown answer is read back the same way', async () => {
  const fake = fakeStatus(
    answered(stood({ catalog: { kind: 'not-acquired', reason: null } }), null),
    answered(stood({ catalog: { kind: 'acquired', actions: 1 } }), [action('search', 'Search')]),
  )
  let answer: (value: { outcome: 'unknown' }) => void = () => undefined
  fake.refreshWith(new Promise(resolve => (answer = resolve)))
  shownWith(fake.status)
  expect(await screen.findByText('动作清单还没取得。')).toBeTruthy()
  const refresh = screen.getByRole('button', { name: '刷新' })
  refresh.focus()
  fireEvent.click(refresh)
  expect(document.activeElement).toBe(refresh)
  fireEvent.click(refresh)
  expect(
    section().querySelector('[data-omne-part="mcp.endpoint.actions"]')?.getAttribute('aria-busy'),
  ).toBe('true')
  await act(async () => answer({ outcome: 'unknown' }))
  expect(await screen.findByRole('list', { name: LIST })).toBeTruthy()
  expect(fake.calls).toEqual(['read context7', 'refresh context7', 'read context7'])
})

it('E6 the protocol is not there: status and actions say they cannot be read, the settings are drawn as before', () => {
  shownWith(null)
  expect(screen.getByText('状态读不出。')).toBeTruthy()
  expect(screen.getByText('动作清单读不出。')).toBeTruthy()
  expect(document.querySelector('[data-default-row="permission"]')).not.toBeNull()
})

it('E7 a read that is not answered, not visible, or throws says the status cannot be read', async () => {
  for (const answer of [
    () => Promise.resolve({ outcome: 'unavailable' as const }),
    () => Promise.resolve({ outcome: 'not-visible' as const, body: {} }),
    () => Promise.reject(new Error('transport')),
  ]) {
    const status: McpStatus = {
      'read-endpoint': answer,
      'refresh-endpoint': () => Promise.resolve({ outcome: 'unavailable' }),
    }
    shownWith(status)
    expect(await screen.findByText('状态读不出。')).toBeTruthy()
    expect(screen.getByText('动作清单读不出。')).toBeTruthy()
    cleanup()
  }
})

it('E12 a frame that the endpoints may have changed reads each endpoint again, without 刷新 (C107)', async () => {
  const fake = fakeStatus(
    answered(stood({ catalog: { kind: 'acquired', actions: 1 } }), [action('read', 'Read')]),
    answered(stood({ catalog: { kind: 'acquired', actions: 2 } }), [
      action('read', 'Read'),
      action('write', 'Write'),
    ]),
  )
  const feed = observed(fake.status)
  shownWith(feed.status)
  const list = await screen.findByRole('list', { name: LIST })
  expect(within(list).getAllByRole('listitem')).toHaveLength(1)
  await act(async () => feed.frame('events'))
  expect(fake.calls).toEqual(['read context7'])
  await act(async () => feed.frame())
  expect(await screen.findByText('Write')).toBeTruthy()
  expect(fake.calls).toEqual(['read context7', 'read context7'])
})

it('E13 an observation that broke is opened again later; one that was denied is not (C107)', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    const feed = observed(fakeStatus(answered(stood(), [])).status)
    shownWith(feed.status)
    expect(feed.opened()).toBe(1)
    await act(async () => feed.end({ kind: 'uncertain' }))
    expect(feed.opened()).toBe(1)
    await act(async () => vi.advanceTimersByTime(250))
    expect(feed.opened()).toBe(2)
    await act(async () => feed.end({ kind: 'ended', reason: 'denied' }))
    await act(async () => vi.advanceTimersByTime(20_000))
    expect(feed.opened()).toBe(2)
  } finally {
    vi.useRealTimers()
  }
})

const withFakeTimers = async (walk: () => Promise<void>) => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    await walk()
  } finally {
    vi.useRealTimers()
  }
}

it.each([
  ['refused', { kind: 'refused', outcome: 'protocol-rejected' }, 1],
  ['aborted', { kind: 'aborted' }, 1],
  ['unavailable on the server', { kind: 'ended', reason: 'unavailable' }, 2],
] as const)(
  'E14 an observation that ended %s is opened again only when it may come back (C107)',
  async (_label, end, opened) =>
    withFakeTimers(async () => {
      const feed = observed(fakeStatus(answered(stood(), [])).status)
      shownWith(feed.status)
      await act(async () => feed.end(end))
      await act(async () => vi.advanceTimersByTime(20_000))
      expect(feed.opened()).toBe(opened)
    }),
)

it('E15 the observation is opened for the tenant of the page; leaving the page stops it and opens nothing later (C107)', async () =>
  withFakeTimers(async () => {
    const feed = observed(fakeStatus(answered(stood(), [])).status)
    shownWith(feed.status)
    expect(feed.opens.map(open => open.tenant)).toHaveLength(1)
    expect(feed.opens[0]?.tenant).toBeTruthy()
    await act(async () => feed.end({ kind: 'uncertain' }))
    cleanup()
    expect(feed.opens[0]?.signal?.aborted).toBe(true)
    await act(async () => vi.advanceTimersByTime(20_000))
    expect(feed.opened()).toBe(1)
  }))

it('E16 each break in a row waits longer before the observation is opened again (C107)', async () =>
  withFakeTimers(async () => {
    const feed = observed(fakeStatus(answered(stood(), [])).status)
    shownWith(feed.status)
    await act(async () => feed.end({ kind: 'uncertain' }))
    await act(async () => vi.advanceTimersByTime(200))
    expect(feed.opened()).toBe(2)
    await act(async () => feed.end({ kind: 'uncertain' }))
    await act(async () => vi.advanceTimersByTime(300))
    expect(feed.opened()).toBe(2)
    await act(async () => vi.advanceTimersByTime(100))
    expect(feed.opened()).toBe(3)
  }))

it('E17 another tenant opens its own observation and stops the one before (C107)', async () => {
  const feed = observed(fakeStatus(answered(stood(), [])).status)
  const fake = fakeGovernance(readOf(endpoint('context7', [permissionRow()])))
  const other = TENANT.replace('acc_00000000000000000000000001', 'acc_00000000000000000000000002')
  const view = render(<McpPage governance={fake.governance} tenant={TENANT} status={feed.status} />)
  view.rerender(<McpPage governance={fake.governance} tenant={other} status={feed.status} />)
  await act(async () => undefined)
  expect(feed.opened()).toBe(2)
  expect(feed.opens[0]?.signal?.aborted).toBe(true)
  expect(feed.opens[1]?.tenant).not.toEqual(feed.opens[0]?.tenant)
})

it('E18 a tenant text the page cannot read opens no observation; a client without observe waits for nothing (C107)', async () =>
  withFakeTimers(async () => {
    const feed = observed(fakeStatus(answered(stood(), [])).status)
    const governance = fakeGovernance(readOf(endpoint('context7', [permissionRow()])))
    render(
      <McpPage governance={governance.governance} tenant="not a tenant" status={feed.status} />,
    )
    await act(async () => undefined)
    expect(feed.opened()).toBe(0)
    cleanup()
    const timers = vi.getTimerCount()
    shownWith(fakeStatus(answered(stood(), [])).status)
    expect(await screen.findByText('这个接入点没有动作。')).toBeTruthy()
    expect(vi.getTimerCount()).toBe(timers)
  }))

it('E18 an OAuth endpoint not connected offers 连接: it opens the address in the browser and reads again (C201)', async () => {
  const fake = fakeStatus(
    answered(
      stood({ credential: 'absent', credentialState: 'absent', connect: 'available' }),
      null,
    ),
    answered(
      stood({ credential: 'absent', credentialState: 'absent', connect: 'connecting' }),
      null,
    ),
  )
  const opened: string[] = []
  vi.spyOn(window, 'open').mockImplementation(url => (opened.push(String(url)), null))
  const begun: string[] = []
  const until = parseInstant(new Date(Date.now() + 10 * 60_000).toISOString())
  if (!until.ok) throw new Error('instant')
  const status: McpStatus = {
    ...fake.status,
    'begin-connect': body => {
      begun.push(body.name)
      return Promise.resolve({
        outcome: 'succeeded',
        body: { url: 'https://auth.example/a', expiresAt: until.value },
      })
    },
  }
  shownWith(status)
  expect(await screen.findByText('这个接入点要先经 OAuth 连上。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '连接' }))
  expect(await screen.findByText('在浏览器里同意之后回到这里，10 分钟内有效。')).toBeTruthy()
  expect(begun).toEqual(['context7'])
  expect(opened).toEqual(['https://auth.example/a'])
  expect(screen.queryByRole('button', { name: '连接' })).toBeNull()
  vi.restoreAllMocks()
})

const signInFor = (minutes: number, reads: Parameters<typeof fakeStatus>) => {
  const fake = fakeStatus(...reads)
  const status: McpStatus = {
    ...fake.status,
    'begin-connect': () => {
      const until = parseInstant(new Date(Date.now() + minutes * 60_000).toISOString())
      if (!until.ok) throw new Error('instant')
      return Promise.resolve({
        outcome: 'succeeded',
        body: { url: 'https://auth.example/a', expiresAt: until.value },
      })
    },
  }
  return status
}

const absent = (connect: 'available' | 'connecting') =>
  answered(stood({ credential: 'absent', credentialState: 'absent', connect }), null)

it('E32 a sign-in begun here says how long it stays open, and once it lapses unfinished says so with 连接 (C201)', async () =>
  withFakeTimers(async () => {
    vi.spyOn(window, 'open').mockImplementation(() => null)
    shownWith(signInFor(10, [absent('available'), absent('connecting'), absent('available')]))
    fireEvent.click(await screen.findByRole('button', { name: '连接' }))
    expect(await screen.findByText('在浏览器里同意之后回到这里，10 分钟内有效。')).toBeTruthy()
    vi.setSystemTime(Date.now() + 11 * 60_000)
    await act(async () => vi.advanceTimersByTimeAsync(2_000))
    expect(await screen.findByText('上次的登录过期了，没有连上：再点一次「连接」。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '连接' })).toBeTruthy()
    vi.restoreAllMocks()
  }))

it('E33 a sign-in that ended unfinished before its time is not said to have lapsed (C201)', async () =>
  withFakeTimers(async () => {
    vi.spyOn(window, 'open').mockImplementation(() => null)
    shownWith(signInFor(10, [absent('available'), absent('connecting'), absent('available')]))
    fireEvent.click(await screen.findByRole('button', { name: '连接' }))
    await screen.findByText('在浏览器里同意之后回到这里，10 分钟内有效。')
    await act(async () => vi.advanceTimersByTimeAsync(2_000))
    expect(await screen.findByText('这个接入点要先经 OAuth 连上。')).toBeTruthy()
    expect(screen.queryByText('上次的登录过期了，没有连上：再点一次「连接」。')).toBeNull()
    vi.restoreAllMocks()
  }))

it('E34 a sign-in that connected and was ended after its time is not said to have lapsed (C201)', async () =>
  withFakeTimers(async () => {
    vi.spyOn(window, 'open').mockImplementation(() => null)
    const connected = answered(
      stood({ credential: 'present', credentialState: 'present', connect: 'available' }),
      null,
    )
    shownWith(
      signInFor(10, [absent('available'), absent('connecting'), connected, absent('available')]),
    )
    fireEvent.click(await screen.findByRole('button', { name: '连接' }))
    await screen.findByText('在浏览器里同意之后回到这里，10 分钟内有效。')
    await act(async () => vi.advanceTimersByTimeAsync(2_000))
    vi.setSystemTime(Date.now() + 11 * 60_000)
    fireEvent.click(within(section()).getByRole('button', { name: '刷新' }))
    expect(await screen.findByText('这个接入点要先经 OAuth 连上。')).toBeTruthy()
    expect(screen.queryByText('上次的登录过期了，没有连上：再点一次「连接」。')).toBeNull()
    vi.restoreAllMocks()
  }))

it('E20 an OAuth endpoint not connected shows the address its consent comes back to; a server that wants an application registered first is said in Chinese, with where the identifier goes (C8)', async () => {
  const callback = 'http://127.0.0.1:7861/callback'
  const fake = fakeStatus(
    answered(
      stood({ credential: 'absent', credentialState: 'absent', connect: 'available', callback }),
      null,
    ),
  )
  const status: McpStatus = {
    ...fake.status,
    'begin-connect': () =>
      Promise.resolve({
        outcome: 'not-committed',
        body: { reason: 'no-registration', text: 'register an application first' },
      }),
  }
  shownWith(status)
  expect(await screen.findByText(callback)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '连接' }))
  expect(
    await screen.findByText(
      '对方要求先登记一个应用：在对方那里登记，回跳地址填下面这个，得到的客户端标识填进下面「客户端标识」一行，再点「连接」。',
    ),
  ).toBeTruthy()
  expect(screen.queryByText('register an application first', { exact: false })).toBeNull()
})

it('E21 a connected OAuth endpoint and a static one show no address to come back to (C8)', async () => {
  shownWith(
    fakeStatus(
      answered(
        stood({
          credential: 'present',
          credentialState: 'present',
          connect: 'available',
          callback: 'http://127.0.0.1:7861/callback',
        }),
        null,
      ),
    ).status,
  )
  expect(await screen.findByText(/动作清单还没取得/u)).toBeTruthy()
  expect(screen.queryByText('已经经 OAuth 连上。')).toBeNull()
  expect(screen.queryByText('http://127.0.0.1:7861/callback')).toBeNull()
})

it('E19 a grant that wants a new connection offers 重新连接, one that is there offers 断开 behind ⋯, a static endpoint shows neither (C204, C206)', async () => {
  const again = fakeStatus(
    answered(
      stood({ credential: 'present', credentialState: 'reconnect-required', connect: 'available' }),
      null,
    ),
  )
  shownWith({
    ...again.status,
    'begin-connect': () => new Promise(() => undefined),
  })
  expect(await screen.findByRole('button', { name: '重新连接' })).toBeTruthy()
  cleanup()
  const ended: string[] = []
  const fake = fakeStatus(
    answered(
      stood({ credential: 'present', credentialState: 'present', connect: 'available' }),
      null,
    ),
    answered(
      stood({ credential: 'absent', credentialState: 'absent', connect: 'available' }),
      null,
    ),
  )
  shownWith({
    ...fake.status,
    disconnect: body => {
      ended.push(body.name)
      return Promise.resolve({ outcome: 'succeeded', body: { disconnected: 'disconnected' } })
    },
  })
  const more = await within(section()).findByRole('button', { name: '更多' })
  fireEvent.pointerDown(more, { button: 0, ctrlKey: false })
  fireEvent.click(await screen.findByRole('menuitem', { name: '断开' }))
  expect(await screen.findByText('这个接入点要先经 OAuth 连上。')).toBeTruthy()
  expect(ended).toEqual(['context7'])
  cleanup()
  shownWith(
    fakeStatus(answered(stood({ credential: 'present', credentialState: 'present' }), null)).status,
  )
  expect(await screen.findByText(/动作清单还没取得/u)).toBeTruthy()
  expect(section().querySelector('[data-omne-part="mcp.endpoint.connect"]')).toBeNull()
})

it('E22 an OAuth endpoint from a server that does not say where its consent comes back shows no address line (C8)', async () => {
  shownWith(
    fakeStatus(
      answered(
        stood({ credential: 'absent', credentialState: 'absent', connect: 'available' }),
        null,
      ),
    ).status,
  )
  expect(await screen.findByText('这个接入点要先经 OAuth 连上。')).toBeTruthy()
  expect(screen.queryByText('回跳地址', { exact: false })).toBeNull()
})

it.each([
  ['disabled', '这个接入点停用了。'],
  ['target-missing', '还没有地址：在下面「连接目标」一行填上。'],
  ['target-invalid', '地址不对：要 https，或本机回环地址上的 http。'],
  ['client-id-invalid', '「客户端标识」的配值不对，在下面那一行改。'],
  ['no-resource-metadata', '对方没有说明它要怎样授权，这个地址接不了 OAuth。'],
  ['no-authorization-server', '对方没有给出授权服务器，这个地址接不了 OAuth。'],
  ['issuer-mismatch', '授权服务器说的身份和它的地址对不上，不连。'],
  ['no-pkce', '授权服务器不支持 PKCE（S256），不连。'],
  ['insecure-endpoint', '授权服务器给的地址不是 https，不连。'],
  ['malformed', '授权服务器的说明读不懂。'],
  [
    'registration-refused',
    '对方拒绝了自动登记：在对方那里登记一个应用，回跳地址填下面这个，客户端标识填进下面「客户端标识」一行。',
  ],
  ['something-new', '连不上：对方给的原因见详情。'],
] as const)(
  'E23 a connection refused as %s says it in Chinese; an unknown reason says it in Chinese with the server sentence under 详情 (C8)',
  async (reason, said) => {
    const fake = fakeStatus(
      answered(
        stood({ credential: 'absent', credentialState: 'absent', connect: 'available' }),
        null,
      ),
    )
    const status: McpStatus = {
      ...fake.status,
      'begin-connect': () =>
        Promise.resolve({
          outcome: 'not-committed',
          body: { reason, text: 'the server said so' },
        } as never),
    }
    shownWith(status)
    fireEvent.click(await screen.findByRole('button', { name: '连接' }))
    expect(await screen.findByText(said)).toBeTruthy()
  },
)

it('E24 a disconnect that does not take says so in red with 重试; an unknown one says it is not known, and the state is read again', async () => {
  const present = answered(
    stood({ credential: 'present', credentialState: 'present', connect: 'available' }),
    null,
  )
  const answers = [
    Promise.resolve({ outcome: 'unavailable' as const }),
    Promise.resolve({ outcome: 'unknown' as const }),
  ]
  const ended: string[] = []
  const fake = fakeStatus(present)
  shownWith({
    ...fake.status,
    disconnect: body => {
      ended.push(body.name)
      return answers.shift() as never
    },
  })
  const more = await within(section()).findByRole('button', { name: '更多' })
  fireEvent.pointerDown(more, { button: 0, ctrlKey: false })
  fireEvent.click(await screen.findByRole('menuitem', { name: '断开' }))
  const failed = await screen.findByText('没有断开，稍后再试。')
  expect(failed.closest<HTMLElement>('[data-inline-notice]')?.dataset['tone']).toBe('danger')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(await screen.findByText('不知道断开没有：上面是重新读到的状态。')).toBeTruthy()
  expect(ended).toEqual(['context7', 'context7'])
  expect(fake.calls.filter(call => call === 'read context7').length).toBe(3)
})

it('E25 the settings of an endpoint change, as its address is written after it is made: it is read again', async () => {
  const fake = fakeStatus(
    answered(
      stood({
        catalog: { kind: 'not-acquired', reason: 'the address of the endpoint is not set' },
      }),
      null,
    ),
    answered(stood({ catalog: { kind: 'acquired', actions: 1 } }), [action('search', 'Search')]),
  )
  const governance = fakeGovernance(
    readOf(endpoint('context7', [permissionRow(), otherRow('target', 'ordinary')])),
  )
  render(<McpPage governance={governance.governance} tenant={TENANT} status={fake.status} />)
  expect(await screen.findByText(/^动作清单还没取得：还没有连接目标/u)).toBeTruthy()
  act(() =>
    governance.show(
      readOf(
        endpoint('context7', [
          permissionRow({ view: { kind: 'permission', item: 'permission', revision: 'r2' } }),
          otherRow('target', 'ordinary', 'target', { kind: 'succeeded' }, 'r2'),
        ]),
      ),
    ),
  )
  expect(await screen.findByRole('list', { name: LIST })).toBeTruthy()
  expect(fake.calls).toEqual(['read context7', 'read context7'])
})

it('E26 the status is a block of its own: the wait and the reason are not put inside a paragraph', async () => {
  shownWith({
    'read-endpoint': () => new Promise(() => undefined),
    'refresh-endpoint': () => new Promise(() => undefined),
  })
  const part = section().querySelector('[data-omne-part="mcp.endpoint.status"]')
  expect(part?.tagName).toBe('DIV')
  expect(part?.closest('p')).toBeNull()
})

it('E30 an endpoint a plugin placed is listed after the held ones with its state and 连接, and a hint that its settings are on the plugin page', async () => {
  const placed = stood({
    name: 'gmail',
    credential: 'absent',
    credentialState: 'absent',
    connect: 'available',
  })
  const fake = fakeStatus(answered(stood(), []))
  const status: McpStatus = {
    ...fake.status,
    'read-endpoint': body =>
      body.name === 'gmail'
        ? Promise.resolve(answered(placed, null))
        : fake.status['read-endpoint'](body),
    'begin-connect': () => new Promise(() => undefined),
    'list-endpoints': () =>
      Promise.resolve({ outcome: 'succeeded', body: { items: [stood(), placed] } }) as ReturnType<
        NonNullable<McpStatus['list-endpoints']>
      >,
  }
  shownWith(status)
  const gmail = await screen.findByRole('region', { name: 'gmail' })
  expect(
    screen
      .getAllByRole('region')
      .map(each => each.getAttribute('aria-label'))
      .filter(Boolean),
  ).toEqual(['context7', 'gmail'])
  expect(await within(gmail).findByRole('button', { name: '连接' })).toBeTruthy()
  expect(within(gmail).getByText('它由插件带来，设置与权限在那个插件的页面上。')).toBeTruthy()
})

it('E31 with nothing held and one placed endpoint, the page lists it instead of saying none is connected', async () => {
  const placed = stood({ name: 'gmail' })
  const status: McpStatus = {
    'read-endpoint': () => Promise.resolve(answered(placed, [])),
    'refresh-endpoint': () => new Promise(() => undefined),
    'list-endpoints': () =>
      Promise.resolve({ outcome: 'succeeded', body: { items: [placed] } }) as ReturnType<
        NonNullable<McpStatus['list-endpoints']>
      >,
  }
  const fake = fakeGovernance(readOf())
  render(<McpPage governance={fake.governance} tenant={TENANT} status={status} />)
  expect(await screen.findByRole('region', { name: 'gmail' })).toBeTruthy()
  expect(screen.queryByText('接进来的 MCP 接入点会列在这里。')).toBeNull()
})

it('changes told while a read is on its way are one more read after it, however many they are', async () => {
  const due: ((value: ReturnType<typeof answered>) => void)[] = []
  const listed: (() => void)[] = []
  const lost = stood({ connection: { state: 'lost', reason: 'the endpoint could not be reached' } })
  const feed = observed({
    ...fakeStatus(answered(stood(), [])).status,
    'read-endpoint': () => new Promise(resolve => due.push(resolve)),
    'list-endpoints': () => new Promise(() => void listed.push(() => undefined)),
  })
  shownWith(feed.status)
  await waitFor(() => expect(feed.opened()).toBe(1))
  for (let told = 0; told < 5; told += 1) await act(async () => feed.frame())
  expect([due.length, listed.length]).toEqual([1, 1])
  await act(async () => due[0]!(answered(lost, null)))
  expect(await screen.findByText('连不上：它的地址打不开')).toBeTruthy()
  expect(due.length).toBe(2)
  await act(async () => due[1]!(answered(stood(), [])))
  expect(await screen.findByText('这个接入点没有动作。')).toBeTruthy()
  expect(due.length).toBe(2)
  await act(async () => feed.frame())
  expect(due.length).toBe(3)
})

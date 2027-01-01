// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { imProtocol } from '@omne-harness/im-protocol'
import { serviceKey } from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { createImUiModule, imTarget } from '../src/cordis.ts'
import type { Bindings } from '../src/model/bindings.ts'
import { MessageDetail } from '../src/view/message-detail.tsx'
import {
  accountOf,
  AT,
  exchangeOf,
  fakeClient,
  SCOPE,
  SLACK,
  succeeded,
  turns,
} from './fixtures/client.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { startShell } from './fixtures/reference-shell.ts'

beforeAll(stubAnimation)
afterEach(cleanup)

const OWN = serviceKey<Bindings>('test.bound-accounts')
/** What the assembly lends of the accounts the person bound, in the hands of the test. */
function fakeBindings(accounts: { platform: string; account: string }[] = []) {
  let state: ReturnType<Bindings['getState']> = { read: 'read', accounts, code: null, failed: null }
  const listeners = new Set<() => void>()
  const enters = (change: Partial<typeof state>) => {
    state = { ...state, ...change }
    for (const listener of listeners) listener()
  }
  const until = '2027-01-01T00:05:00.000Z'
  const bindings: Bindings = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    asks: async platform => enters({ code: { platform, code: 'ACDE3467', until } }),
    takesOff: async platform =>
      enters({ accounts: state.accounts.filter(each => each.platform !== platform) }),
  }
  return { bindings, enters }
}

async function started(
  prepare: (fake: ReturnType<typeof fakeClient>) => void = () => {},
  own?: Bindings,
) {
  const { root, shell } = await startShell()
  if (own !== undefined)
    await root.plugin(
      defineUiModule({
        name: 'lends',
        needs: {},
        apply: (_shell, _bound, provide) => void provide(OWN, own),
      }),
    )
  const fake = fakeClient()
  prepare(fake)
  const served = await serveProtocol(root, imProtocol, fake.client)
  await root.plugin(
    createImUiModule({
      account: name => ({ page: `assets/${name}` }),
      conversation: session => ({ page: `conversation/${session}` }),
      bindings: OWN,
    }),
  )
  await turns()
  const pages = () => shell.items('pages').map(({ id }) => id)
  return {
    ...fake,
    shell,
    served,
    pages,
    async shows(subject?: string) {
      const page = shell.items('pages').find(({ id }) => id === 'im')
      render(<>{page?.render({ scope: SCOPE, subject } as never)}</>)
      await act(turns)
    },
  }
}

it('is a page whether or not the server serves the IM, and draws nothing without a tenant', async () => {
  const { pages, served, shell } = await started()
  expect(pages()).toEqual(['im'])
  await served.dispose()
  await turns()
  expect(pages()).toEqual(['im'])
  const page = shell.items('pages')[0]
  const { container } = render(<>{page?.render({ scope: undefined })}</>)
  expect(container.textContent).toBe('')
})

it('links a platform with one press, and goes where its keys are filled in', async () => {
  const { shows, asked, shell } = await started(({ script }) => {
    script['read-accounts'] = succeeded({ accounts: [], platforms: [SLACK] })
    script['connect-platform'] = succeeded({ account: 'slack' })
  })
  await shows()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '接上 Slack' }))
    await turns()
  })
  expect(asked('connect-platform')).toMatchObject([{ platform: 'slack' }])
  expect(shell.navigated).toEqual(['assets/slack'])
})

it('gives a code to send to the assistant, tells when it was taken, and takes the account off', async () => {
  const own = fakeBindings()
  const { shows } = await started(({ script }) => {
    const accounts = [accountOf({ boundAs: 'slack/T1' })]
    script['read-accounts'] = succeeded({ accounts, platforms: [SLACK] })
  }, own.bindings)
  await shows()
  const press = (name: string) =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name }))
      await turns()
    })
  await press('绑定')
  const told = screen.getByRole('status')
  expect(told.textContent).toContain('私聊发给「wang-assistant」')
  expect(told.textContent).toContain('ACDE3467')
  act(() => own.enters({ code: null, accounts: [{ platform: 'slack/T1', account: 'U1' }] }))
  expect(screen.queryByText('ACDE3467')).toBeNull()
  expect(screen.getByText(/认得账号 U1 是你/u)).toBeTruthy()
  await press('解绑')
  expect(screen.getByRole('button', { name: '绑定' })).toBeTruthy()
})

it('offers no binding where nobody there can be taken for the person', async () => {
  const { shows } = await started(undefined, fakeBindings().bindings)
  await shows()
  expect(screen.queryByRole('button', { name: '绑定' })).toBeNull()
})

it('says in words what an account still needs, and links only to addresses', async () => {
  const faults = [
    { kind: 'key-missing', what: 'person' },
    { kind: 'key-refused', what: 'botToken' },
    { kind: 'permission-missing', what: 'chat:write' },
  ] as const
  const { shows } = await started(({ script }) => {
    const accounts = [accountOf({ state: 'fault', faults, name: null })]
    script['read-accounts'] = succeeded({ accounts, platforms: [SLACK] })
  })
  await shows()
  expect(screen.getByText('还没填同事怎么称呼你')).toBeDefined()
  expect(screen.getByText('Slack 不认「Bot User OAuth Token」，请核对后重填')).toBeDefined()
  expect(screen.getByText(/少一项权限 chat:write/u)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: '密钥怎么来' }))
  expect(screen.getByRole('link', { name: '建一个应用' })).toBeDefined()
  expect(screen.queryByRole('link', { name: '不是网址的一步' })).toBeNull()
})

it('shows who talks now, takes a talk over, and says why it could not be handed back', async () => {
  const { shows, asked, script, shell } = await started()
  await shows()
  expect(screen.getByText('你的对话在谈')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: /^去和 小李/u }))
  expect(shell.navigated).toEqual(['conversation/s-1'])
  script['take-over'] = succeeded({
    exchange: exchangeOf('e1', { state: 'taken', waiting: true }),
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^接手/u }))
    await turns()
  })
  expect(screen.getByText('有新话')).toBeDefined()
  script['hand-back'] = { outcome: 'conflict', body: { reason: 'cause-stands' } }
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^交还/u }))
    await turns()
  })
  expect([asked('take-over'), asked('hand-back')]).toMatchObject([
    [{ exchange: 'e1' }],
    [{ exchange: 'e1' }],
  ])
  expect(screen.getByText(/停下来的原因还在/u)).toBeDefined()
})

it('opened on one exchange shows what was said there, and whose words they are', async () => {
  const { shows, script } = await started()
  script['read-exchange'] = succeeded({
    messages: [
      { id: '1', from: 'x', ours: true, text: '数什么时候能给？', at: AT },
      { id: '2', from: '小李', ours: false, text: '周四', at: AT },
    ],
    before: null,
  })
  expect(imTarget('e1')).toEqual({ page: 'im', subject: 'e1' })
  expect(imTarget('')).toEqual({ page: 'im' })
  await shows('e1')
  expect(screen.getByText('周四')).toBeDefined()
  expect(screen.getByText(/^助理/u, { selector: '.im-meta' })).toBeDefined()
})

it('says so when nothing is there yet, and when it cannot be read', async () => {
  const { shows, script, streams } = await started(({ script: at }) => {
    at['list-exchanges'] = succeeded({ exchanges: [], before: null })
  })
  await shows()
  expect(screen.getByText('助理跟谁谈过，会列在这里。')).toBeDefined()
  script['read-accounts'] = { outcome: 'basis-unavailable' }
  await act(async () => {
    streams[0]!.push()
    await turns()
  })
  expect(screen.getByText(/现在读不到最新的/u)).toBeDefined()
})

it('the card of a message shows every word of it, and says so where it cannot be read', () => {
  const text = `${'长'.repeat(900)}\n（我是王宁的助理）`
  const value = JSON.stringify({ to: '#华东', outside: true, answers: '明天行吗', text })
  const { container, rerender } = render(<MessageDetail value={value} />)
  expect(container.textContent).toContain(text)
  expect(container.textContent).toContain('#华东（里面有公司外的人）')
  expect(container.textContent).toContain('明天行吗')
  for (const broken of ['{', '{"to":1}', JSON.stringify({ to: '小李', text: '在吗' })]) {
    rerender(<MessageDetail value={broken} />)
    expect(screen.getByText(/读不出要发的是什么/u)).toBeDefined()
  }
})

// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { browserProtocol } from '@omne-harness/browser-protocol'
import {
  definePoint,
  defineRenderPoint,
  partsOn,
  serviceKey,
  SPEAKS_AS_SYSTEM,
} from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { encodeInstant } from '@omne-harness/utc-instant'
import { createBrowserUiModule, type SideOpener } from '../src/cordis.ts'
import { fakeClient, password, SESSION, TENANT, username, type Answer } from './fixtures/client.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { startShell as startBare } from './fixtures/reference-shell.ts'

const side = definePoint<{ readonly session: string }>({
  title: 'test',
  name: 'session.side',
  subject: { encode: value => value.session, decode: text => ({ session: text }) },
})
const detail = defineRenderPoint<string>({
  name: 'human-intervention.release-detail',
  title: 'test',
  summary: 'test',
  key: 'test',
  scopes: SPEAKS_AS_SYSTEM,
})
const sideOpener = serviceKey<SideOpener>('test.side-opener')
const releaseDetail = { name: detail.name, put: detail.put }

/** The hosts of these points are not on this tree: the case stands in for them and declares them. */
async function startShell() {
  const started = await startBare()
  side.declare(started.shell)
  detail.declare(started.shell)
  return started
}
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 12; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
  })
const scope = TENANT as unknown as string

beforeAll(stubAnimation)
afterEach(cleanup)

async function mounted() {
  const { root, shell } = await startShell()
  const fake = fakeClient()
  const served = await serveProtocol(root, browserProtocol, fake.client)
  const opened: [string, string][] = []
  await root.plugin(
    defineUiModule({
      name: 'side-opener',
      needs: {},
      apply(_shell, _needs, provide) {
        provide(sideOpener, { open: (...to) => void opened.push(to) })
      },
    }),
  )
  await root.plugin(createBrowserUiModule({ releaseDetail, sessionSide: side, sideOpener }))
  shell.tenant = scope
  return { root, shell, fake, served, opened }
}

it('puts one tab named 浏览器 beside the open session, a page among the utility ones and a drawing for the browser-tab kind, and declares its parts', async () => {
  const { shell } = await mounted()
  expect(
    shell.items('attached').map(item => [item.anchor, item.id, item.label, item.order, item.fills]),
  ).toEqual([['session.side', 'browser', '浏览器', 20, true]])
  expect(
    shell.items('pages').map(item => [item.id, item.title, item.group, item.icon, item.order]),
  ).toEqual([['browser', '浏览器', 'utility', 'reading', 25]])
  const read = partsOn(shell.registry())
  expect(read.kind === 'read' && read.parts.map(part => [part.name, part.within]).sort()).toEqual([
    ['browser.page', 'shell.workspace.page'],
    ['browser.page.login-state', 'browser.page'],
    ['browser.page.login-state.site', 'browser.page.login-state'],
    ['browser.page.remembered', 'browser.page'],
    ['browser.page.remembered.row', 'browser.page.remembered'],
    ['browser.session', 'session.side'],
    ['browser.session.address', 'browser.session'],
    ['browser.session.hold', 'browser.session'],
    ['browser.session.question', 'browser.session.stage'],
    ['browser.session.stage', 'browser.session'],
    ['browser.session.tab', 'browser.session'],
    ['browser.tab-card', 'human-intervention.paper.card.detail'],
  ])
})

const drawn = (shell: Awaited<ReturnType<typeof startShell>>['shell'], subject: string) =>
  render(
    <>
      {detail.draw(
        shell,
        'browser-tab',
        subject,
        () => 'rows',
        node => node,
      )}
    </>,
  )

it('names the page of a card and its site, and leads to it beside the session that opened it', async () => {
  const { shell, fake, opened } = await mounted()
  const view = drawn(shell, JSON.stringify({ tab: 't2' }))
  await settle()
  expect(fake.calls).toEqual([['read-tab', { tenant: expect.anything(), tab: 't2' }]])
  expect(view.container.textContent).toContain('site.test')
  fireEvent.click(view.getByRole('button', { name: '去看这一页' }))
  expect(opened).toEqual([[SESSION, 'browser']])
  cleanup()
  const [tab] = shell.items('attached')
  const beside = render(<>{tab!.render({ scope, subject: SESSION })}</>)
  await settle()
  expect(beside.getByRole('tab', { selected: true }).textContent).toContain('待回复')
})

it('says a page that is gone or cannot be read, and leaves a card it cannot read to its plain rows', async () => {
  const { shell, fake } = await mounted()
  fake.script['read-tab'] = { outcome: 'not-found', body: {} }
  const gone = drawn(shell, JSON.stringify({ tab: 't2' }))
  await settle()
  expect(gone.container.textContent).toContain('这一页已经不在了')
  cleanup()
  fake.script['read-tab'] = { outcome: 'basis-unavailable' }
  const away = drawn(shell, JSON.stringify({ tab: 't2' }))
  await settle()
  expect(away.container.textContent).toContain('浏览器现在不可用')
  cleanup()
  for (const subject of ['not json', '{"tab":""}', '{}'])
    expect(drawn(shell, subject).container.textContent).toContain('rows')
})

it('draws nothing beside a session without a tenant', async () => {
  const { shell } = await mounted()
  const [tab] = shell.items('attached')
  expect(
    render(<>{tab!.render({ scope: undefined, subject: SESSION })}</>).container.textContent,
  ).toBe('')
})

it('takes its tab away with the protocol and leaves its page for the shell to say what is missing, and puts the tab back when the protocol is served again', async () => {
  const { root, shell, fake, served } = await mounted()
  await served.dispose()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(shell.adoption('browser-ui')).toMatchObject({ kind: 'unavailable' })
  expect(shell.items('attached')).toEqual([])
  expect(shell.items('pages').map(item => item.id)).toEqual(['browser'])
  await serveProtocol(root, browserProtocol, fake.client)
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(shell.adoption('browser-ui')).toMatchObject({ kind: 'adopted' })
  expect(shell.items('attached').map(item => item.id)).toEqual(['browser'])
})

async function onPage() {
  const mount = await mounted()
  const page = mount.shell.items('pages').find(item => item.id === 'browser')
  const view = render(<>{page!.render({ scope })}</>)
  await settle()
  return { ...mount, page: page!, view }
}
const placeOf = (name: string, site = username.site) => ({ tenant: expect.anything(), site, name })
const listing = (...entries: object[]) => ({ outcome: 'succeeded', body: { entries } })
const accounts = (within: HTMLElement) =>
  [...within.querySelectorAll('[data-omne-part="browser.page.remembered.row"]')].map(
    row => row.textContent ?? '',
  )

it('lists one remembered account for each site, with what is kept of it and when last, and says where they will be when there is none', async () => {
  const { fake, page, view } = await onPage()
  expect(fake.asked('list-remembered')).toHaveLength(1)
  const [only, ...rest] = accounts(view.container)
  expect(rest).toEqual([])
  expect(only).toContain(username.site)
  expect(only).toContain('用户名、密码')
  expect(only).not.toMatch(/username|password/u)
  const times = view.container.querySelectorAll('[data-omne-part="browser.page.remembered"] time')
  expect([...times].map(time => time.getAttribute('datetime'))).toEqual([
    encodeInstant(password.rememberedAt),
  ])
  cleanup()
  const { rememberedAt: _, ...otp } = { ...username, site: 'other.test', name: 'otp' }
  fake.script['list-remembered'] = listing(password, otp, username)
  const two = render(<>{page.render({ scope })}</>)
  await settle()
  expect(accounts(two.container)).toHaveLength(2)
  expect(accounts(two.container)[0]).toContain('用户名、密码')
  expect(accounts(two.container)[1]).toContain('otp')
  expect(two.getByRole('button', { name: '换一个 otp' })).toBeTruthy()
  cleanup()
  fake.script['list-remembered'] = listing()
  const empty = render(<>{page.render({ scope })}</>)
  await settle()
  expect(empty.container.textContent).toContain('你让它记住的账号会出现在这里')
  cleanup()
  fake.script['list-remembered'] = { outcome: 'basis-unavailable' }
  const away = render(<>{page.render({ scope })}</>)
  await settle()
  expect(away.container.textContent).toContain('浏览器现在不可用')
  cleanup()
  expect(render(<>{page.render({ scope: undefined })}</>).container.textContent).toBe('')
})

/** Deletes the one account there is, each field answered as the case says; what the person then reads. */
async function deleted(answers: Readonly<Record<string, Answer>>) {
  const { fake, view } = await onPage()
  fireEvent.click(view.getByRole('button', { name: '删除这个账号' }))
  expect(fake.asked('delete-remembered')).toEqual([])
  fake.script['delete-remembered'] = ({ name }) => answers[name]!
  fireEvent.click(view.getByRole('button', { name: '删除' }))
  await settle()
  expect(fake.asked('list-remembered')).toHaveLength(2)
  const notice = view.queryByRole('alert') ?? view.queryByRole('status')
  return { asked: fake.asked('delete-remembered'), said: notice?.textContent ?? '' }
}
const DONE = { outcome: 'succeeded', body: {} }
const GONE = { outcome: 'not-found', body: {} }
const NOT_WRITTEN = { outcome: 'not-committed', body: {} }

it('deletes all that is kept of a site once the person confirms, the password first, and reads again', async () => {
  const { asked, said } = await deleted({ username: DONE, password: DONE })
  expect(asked).toEqual([placeOf('password'), placeOf('username')])
  expect(said).toBe('')
})

it.each([
  ['a password already gone', { password: GONE, username: DONE }, 2, ''],
  ['all of it already gone', { password: GONE, username: GONE }, 2, '这个账号已经不在了'],
  ['the first not written', { password: NOT_WRITTEN, username: DONE }, 1, '没有写成，什么也没变'],
  ['the second not written', { password: DONE, username: NOT_WRITTEN }, 2, '只删掉一部分'],
  ['the first not known', { password: new Error('dropped'), username: DONE }, 1, '不知道成没成'],
  [
    'the second not known',
    { password: DONE, username: { outcome: 'unknown' } },
    2,
    '只删掉一部分，剩下的不知道成没成',
  ],
] as const)('deleting with %s', async (_, answers, calls, words) => {
  const { asked, said } = await deleted(answers)
  expect(asked).toHaveLength(calls)
  expect(said).toContain(words)
  if (words === '') expect(said).toBe('')
})

it.each([
  ['password', '密码'],
  ['username', '用户名'],
])(
  'replaces the %s alone with what the person typed, and says when it is not known whether it was',
  async (name, word) => {
    const { fake, view } = await onPage()
    fireEvent.click(view.getByRole('button', { name: `换一个${word}` }))
    const typed = view.getByLabelText(`${username.site} 的新${word}`)
    fireEvent.change(typed, { target: { value: 'pw-for-test' } })
    fake.script['replace-remembered'] = new Error('dropped')
    fireEvent.click(view.getByRole('button', { name: '替换' }))
    await settle()
    expect(fake.asked('replace-remembered')).toEqual([{ ...placeOf(name), value: 'pw-for-test' }])
    expect((typed as HTMLInputElement).value).toBe('')
    expect(view.container.textContent).toContain('不知道成没成')
    fake.script['replace-remembered'] = { outcome: 'not-committed', body: {} }
    fireEvent.change(typed, { target: { value: 'pw-again' } })
    fireEvent.click(view.getByRole('button', { name: '替换' }))
    await settle()
    expect(view.container.textContent).toContain('没有写成，什么也没变')
  },
)

it('lists the sites with a login state, those the person used first, folds away the ones with no such record, and reads again when told and after a clear', async () => {
  const { fake, view } = await onPage()
  const rows = () =>
    [...view.container.querySelectorAll('[data-omne-part="browser.page.login-state.site"]')].map(
      row => row.textContent ?? '',
    )
  expect(rows().map(text => text.replace(/过.*/u, '过'))).toEqual([
    'x.test你登录或操作过',
    'opened.test打开过',
  ])
  const rest = view.getByRole('button', { name: '另有 1 个网站留着数据' })
  expect(rest.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(rest)
  await settle()
  expect(rest.getAttribute('aria-expanded')).toBe('true')
  expect(view.container.textContent).toContain('ads.test')
  fake.script['list-sites'] = { outcome: 'succeeded', body: { sites: [] } }
  fake.changes[0]?.push({ kind: 'changed' })
  await settle()
  expect(rows()).toEqual([])
  expect(view.container.textContent).toContain('登录过的网站会出现在这里')
  const before = fake.calls.filter(call => call[0] === 'list-sites').length
  fireEvent.click(view.getByRole('button', { name: '清除登录状态' }))
  fireEvent.click(view.getByRole('button', { name: '清除' }))
  await settle()
  expect(fake.calls.filter(call => call[0] === 'list-sites').length).toBeGreaterThan(before)
})

it('clears the shared login state after the impact is shown, and says when it could not', async () => {
  const { fake, view } = await onPage()
  fireEvent.click(view.getByRole('button', { name: '清除登录状态' }))
  expect(view.baseElement.textContent).toContain('记住的账号还在')
  expect(fake.calls.filter(call => call[0] === 'clear-identity')).toEqual([])
  fake.script['clear-identity'] = { outcome: 'basis-unavailable' }
  fireEvent.click(view.getByRole('button', { name: '清除' }))
  await settle()
  expect(fake.calls).toContainEqual(['clear-identity', { tenant: expect.anything() }])
  expect(view.container.textContent).toContain('登录状态现在清不了')
  fake.script['clear-identity'] = { outcome: 'unknown' }
  fireEvent.click(view.getByRole('button', { name: '清除登录状态' }))
  fireEvent.click(view.getByRole('button', { name: '清除' }))
  await settle()
  expect(view.container.textContent).toContain('可以再清一次')
})

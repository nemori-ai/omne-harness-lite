// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { browserProtocol } from '@omne-harness/browser-protocol'
import {
  definePoint,
  defineRenderPoint,
  partsOn,
  SPEAKS_AS_SYSTEM,
} from '@omne-harness/shell-contract'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { createBrowserUiModule } from '../src/cordis.ts'
import {
  account,
  agentTab,
  cardTab,
  fakeClient,
  picture,
  SESSION,
  TENANT,
} from './fixtures/client.ts'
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

beforeAll(() => {
  stubAnimation()
  Object.assign(URL, { createObjectURL: () => 'blob:tab', revokeObjectURL: () => undefined })
})
afterEach(cleanup)

async function mounted() {
  const { root, shell } = await startShell()
  const fake = fakeClient()
  const served = await serveProtocol(root, browserProtocol, fake.client)
  await root.plugin(createBrowserUiModule({ releaseDetail, sessionSide: side }))
  shell.tenant = scope
  return { root, shell, fake, served }
}

it('puts one tab named 浏览器 beside the open session, a page among the utility ones and a drawing for the browser-tab kind, and declares its parts', async () => {
  const { shell } = await mounted()
  expect(
    shell.items('attached').map(item => [item.anchor, item.id, item.label, item.order]),
  ).toEqual([['session.side', 'browser', '浏览器', 20]])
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
    ['browser.session-tabs', 'session.side'],
    ['browser.tab-card', 'human-intervention.paper.card.detail'],
  ])
})

it('draws the page of a card with its picture, its title or address and its site, and opens its window', async () => {
  const { shell, fake } = await mounted()
  const view = render(
    <>
      {detail.draw(
        shell,
        'browser-tab',
        JSON.stringify({ tab: 't2' }),
        () => 'rows',
        node => node,
      )}
    </>,
  )
  await settle()
  expect(fake.calls[0]).toEqual(['read-tab-picture', { tenant: expect.anything(), tab: 't2' }])
  expect(view.container.querySelector('img')?.getAttribute('src')).toBe('blob:tab')
  expect(view.container.textContent).toContain(cardTab.url)
  expect(view.container.textContent).toContain('site.test')
  fireEvent.click(view.getByRole('button', { name: '打开这一页' }))
  await settle()
  expect(fake.calls.map(call => call[0])).toEqual([
    'read-tab-picture',
    'show-tab',
    'read-tab-picture',
  ])
  fake.script['read-tab-picture'] = {
    outcome: 'succeeded',
    body: { tab: { ...cardTab, window: 'shown' }, picture },
  }
  fake.streams[0]?.push()
  await settle()
  expect(view.getByRole('button', { name: '收起' })).toBeTruthy()
})

it('says why a window was not opened, and that a page is gone', async () => {
  const { shell, fake } = await mounted()
  fake.script['show-tab'] = { outcome: 'conflict', body: { reason: 'not-present' } }
  const view = render(
    <>
      {detail.draw(
        shell,
        'browser-tab',
        JSON.stringify({ tab: 't2' }),
        () => 'rows',
        node => node,
      )}
    </>,
  )
  await settle()
  fireEvent.click(view.getByRole('button', { name: '打开这一页' }))
  await settle()
  expect(view.container.textContent).toContain('你不在浏览器所在的那台机器前')
  fake.script['read-tab-picture'] = { outcome: 'not-found', body: {} }
  fake.streams[0]?.push()
  await settle()
  expect(view.container.textContent).toContain('这一页已经不在了')
})

it('draws the generic rows for a value it cannot read, and for no tenant', async () => {
  const { shell } = await mounted()
  const drawn = (subject: string) =>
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
  expect(drawn('not json').container.textContent).toBe('rows')
  cleanup()
  expect(drawn(JSON.stringify({ tab: 1 })).container.textContent).toBe('rows')
  cleanup()
  shell.tenant = undefined
  expect(drawn(JSON.stringify({ tab: 't2' })).container.textContent).toBe('rows')
})

it('lists the tabs of the session with who holds them, and gives one held for the person back', async () => {
  const { shell, fake } = await mounted()
  const [tab] = shell.items('attached')
  const view = render(<>{tab!.render({ scope, subject: SESSION })}</>)
  await settle()
  expect(fake.calls[0]).toEqual(['list-tabs', { tenant: expect.anything(), session: SESSION }])
  expect(view.container.textContent).toContain(agentTab.title)
  expect(view.container.textContent).toContain('agent 在用')
  expect(view.container.textContent).toContain('待回复')
  const giveBack = view.getAllByRole('button', { name: '还给 agent' })
  expect(giveBack).toHaveLength(1)
  fake.script['return-tab'] = { outcome: 'conflict', body: { reason: 'card-waits' } }
  fireEvent.click(giveBack[0]!)
  await settle()
  expect(fake.calls).toContainEqual(['return-tab', { tenant: expect.anything(), tab: 't2' }])
  expect(view.container.textContent).toContain('这一页还在等你答卡')
})

it('says a session with no tabs has opened no page, and draws nothing without a tenant', async () => {
  const { shell, fake } = await mounted()
  fake.script['list-tabs'] = { outcome: 'succeeded', body: { tabs: [] } }
  const [tab] = shell.items('attached')
  expect(
    render(<>{tab!.render({ scope: undefined, subject: SESSION })}</>).container.textContent,
  ).toBe('')
  cleanup()
  const view = render(<>{tab!.render({ scope, subject: SESSION })}</>)
  await settle()
  expect(view.container.textContent).toContain('这个会话还没有打开网页')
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
const place = { tenant: expect.anything(), site: account.site, name: account.name }

it('lists the remembered accounts by site and name, says where they will be when there is none, and draws nothing without a tenant', async () => {
  const { fake, page, view } = await onPage()
  expect(fake.calls).toContainEqual(['list-remembered', { tenant: expect.anything() }])
  expect(view.container.textContent).toContain(account.site)
  expect(view.container.textContent).toContain(account.name)
  cleanup()
  fake.script['list-remembered'] = { outcome: 'succeeded', body: { entries: [] } }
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

it('deletes an account only once the person confirms, reads again, and says an account already gone', async () => {
  const { fake, view } = await onPage()
  fireEvent.click(view.getByRole('button', { name: '删除这个账号' }))
  expect(fake.calls.filter(call => call[0] === 'delete-remembered')).toEqual([])
  fake.script['delete-remembered'] = { outcome: 'not-found', body: {} }
  fireEvent.click(view.getByRole('button', { name: '删除' }))
  await settle()
  expect(fake.calls.filter(call => call[0] === 'delete-remembered')).toEqual([
    ['delete-remembered', place],
  ])
  expect(fake.calls.filter(call => call[0] === 'list-remembered')).toHaveLength(2)
  expect(view.container.textContent).toContain('这个账号已经不在了')
})

it('replaces the password of an account with what the person typed, and says when it is not known whether it was', async () => {
  const { fake, view } = await onPage()
  fireEvent.click(view.getByRole('button', { name: '换一个密码' }))
  const typed = view.getByLabelText(`${account.site} 上 ${account.name} 的新密码`)
  fireEvent.change(typed, { target: { value: 'pw-for-test' } })
  fake.script['replace-remembered'] = new Error('dropped')
  fireEvent.click(view.getByRole('button', { name: '替换' }))
  await settle()
  expect(fake.calls).toContainEqual(['replace-remembered', { ...place, value: 'pw-for-test' }])
  expect((typed as HTMLInputElement).value).toBe('')
  expect(view.container.textContent).toContain('不知道成没成')
  fake.script['replace-remembered'] = { outcome: 'not-committed', body: {} }
  fireEvent.change(typed, { target: { value: 'pw-again' } })
  fireEvent.click(view.getByRole('button', { name: '替换' }))
  await settle()
  expect(view.container.textContent).toContain('没有写成，什么也没变')
})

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
  fake.streams[0]?.push()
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

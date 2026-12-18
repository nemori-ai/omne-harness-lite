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
import { agentTab, cardTab, fakeClient, picture, SESSION, TENANT } from './fixtures/client.ts'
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

it('puts one tab named 浏览器 beside the open session and a drawing for the browser-tab kind, and declares its parts', async () => {
  const { shell } = await mounted()
  expect(
    shell.items('attached').map(item => [item.anchor, item.id, item.label, item.order]),
  ).toEqual([['session.side', 'browser', '浏览器', 20]])
  const read = partsOn(shell.registry())
  expect(read.kind === 'read' && read.parts.map(part => [part.name, part.within]).sort()).toEqual([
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

it('takes its tab away with the protocol, and puts it back when the protocol is served again', async () => {
  const { root, shell, fake, served } = await mounted()
  await served.dispose()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(shell.adoption('browser-ui')).toMatchObject({ kind: 'unavailable' })
  expect(shell.items('attached')).toEqual([])
  await serveProtocol(root, browserProtocol, fake.client)
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(shell.adoption('browser-ui')).toMatchObject({ kind: 'adopted' })
  expect(shell.items('attached').map(item => item.id)).toEqual(['browser'])
})

// @vitest-environment happy-dom
import type { BrowserSight, BrowserTabView } from '@omne-harness/browser-protocol'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { Looks } from '@omne-harness/ui-kit'
import { SessionBrowser, tabsHeard } from '../src/index.ts'
import { agentTab, cardTab, fakeClient, held, SESSION, TENANT } from './fixtures/client.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { face, picture, stubDecoder } from './fixtures/pictures.ts'

const settle = () =>
  act(async () => {
    for (let quiet = 0; quiet < 12; quiet += 1) await new Promise(resolve => setTimeout(resolve, 0))
  })
beforeAll(stubAnimation)
beforeEach(() => {
  stubDecoder()
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 400,
    height: 300,
  } as DOMRect)
  Object.assign(HTMLElement.prototype, {
    setPointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function shown(tabs?: readonly BrowserTabView[]) {
  const fake = fakeClient(tabs)
  const looks = new Looks()
  const watch = tabsHeard(fake.client, TENANT)
  render(
    <SessionBrowser
      client={fake.client}
      tenant={TENANT}
      watch={watch}
      session={SESSION}
      looks={looks}
    />,
  )
  await settle()
  const list = async (next: readonly BrowserTabView[]) => {
    fake.script['list-tabs'] = { outcome: 'succeeded', body: { tabs: next, unplaced: 0 } }
    fake.changes[0]?.push({ kind: 'changed' })
    await settle()
  }
  const see = async (...sights: BrowserSight[]) => {
    fake.sights.at(-1)?.push(...sights)
    await settle()
  }
  return { ...fake, looks, list, see }
}
const live = (hold: object) =>
  [{ kind: 'held', hold }, face(), picture(1, 'avc1')] as BrowserSight[]
const canvas = () => screen.getByRole('img', { name: /网页的画面/u })
const typed = () => screen.getByLabelText('往网页里打字')
const words = () =>
  [...document.querySelectorAll('[data-omne-part="browser.session.hold"] button')].map(
    each => each.textContent,
  )
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}
const selected = () => screen.getByRole('tab', { selected: true }).textContent

/** An event with what the DOM of this test leaves out of the events it makes. */
const eventOf = (type: string, given: object) =>
  Object.assign(new Event(type, { bubbles: true, cancelable: true }), given)

/** Everything a hand can do over the picture and in its field. */
function handle() {
  const spot = { clientX: 200, clientY: 150, button: 0, pointerId: 1 }
  fireEvent.pointerMove(canvas(), spot)
  fireEvent.pointerDown(canvas(), spot)
  fireEvent.pointerUp(canvas(), spot)
  fireEvent(canvas(), eventOf('wheel', { ...spot, deltaX: 0, deltaY: 40, deltaMode: 0 }))
  fireEvent.keyDown(typed(), { key: 'a' })
  fireEvent.compositionStart(typed())
  fireEvent(typed(), eventOf('compositionend', { data: '中' }))
  fireEvent.paste(typed(), { clipboardData: { getData: () => '贴' } })
}

it('does nothing with a pointer or a key while the page is not in the hands of the person, and points out the button that lets them in', async () => {
  const mine = held()
  for (const hold of [
    { holder: 'agent', locked: false },
    { holder: 'agent', locked: true },
    { ...mine, locked: true },
    held({ operating: false, why: 'card' }),
  ]) {
    const { asked, see } = await shown([{ ...agentTab, hold } as BrowserTabView])
    await see(...live(hold))
    handle()
    await settle()
    expect([hold, asked('use-tab')]).toEqual([hold, []])
    const called = document.querySelector('[data-nudged]')?.textContent
    expect(['接管', '解锁']).toContain(called)
    expect((typed() as HTMLTextAreaElement).disabled).toBe(true)
    cleanup()
  }
})

it('sends everything a hand does once the page is in their hands, where the page takes it', async () => {
  const { asked, see } = await shown([{ ...agentTab, hold: held() } as BrowserTabView])
  await see(...live(held()))
  handle()
  await settle()
  const at = { x: 5_000, y: 5_000 }
  const did = asked('use-tab').flatMap(({ inputs }) => inputs)
  expect(did).toEqual([
    { act: 'move', at },
    { act: 'down', button: 'left', clicks: 1, at },
    { act: 'up', button: 'left', clicks: 1, at },
    { act: 'wheel', at, down: 80 },
    { act: 'key', key: 'a' },
    { act: 'text', text: '中' },
    { act: 'paste', text: '贴' },
  ])
})

it.each([
  [{ holder: 'agent', locked: false }, ['接管', '熔断']],
  [{ holder: 'agent', locked: true }, ['接管', '解锁']],
  [held(), ['锁住', '交还']],
  [held({ why: 'card' }), ['锁住', '做不了', '交还']],
  [held({ operating: false, why: 'card' }), ['做不了', '做好了', '接管']],
  [held({ locked: true }), ['交还', '解锁']],
])('offers what may be done with a tab held as %o', async (hold, choices) => {
  const { see } = await shown([{ ...agentTab, hold } as BrowserTabView])
  await see(...live(hold))
  expect(words()).toEqual(choices)
})

it('takes, locks, unlocks and gives back by a button each, and gives back what cannot be done in the same way', async () => {
  const { asked, see } = await shown([agentTab])
  await see(...live(agentTab.hold))
  await press('接管')
  await press('熔断')
  await see(...live(held({ why: 'card' })))
  await press('做不了')
  await press('交还')
  await see(...live(held({ locked: true })))
  await press('解锁')
  const at = { tenant: TENANT, tab: 't1' }
  expect([asked('take-tab'), asked('lock-tab'), asked('unlock-tab')]).toEqual([[at], [at], [at]])
  expect(asked('return-tab')).toEqual([
    { ...at, did: 'cannot' },
    { ...at, did: 'done' },
  ])
})

it('says that the agent was stopped but not told, and when it is not known whether a button did anything', async () => {
  const { script, see } = await shown([agentTab])
  await see(...live(agentTab.hold))
  script['take-tab'] = { outcome: 'succeeded', body: { agent: 'not-told' } }
  await press('接管')
  expect(document.body.textContent).toContain('还没能告诉它')
  script['lock-tab'] = new Error('dropped')
  await press('熔断')
  expect(document.body.textContent).toContain('不知道成没成')
})

it('goes where the agent goes until the person picks a tab, leads them back with one press, and stays with a tab they took', async () => {
  const other = { ...agentTab, tab: 't3', title: 'Other' }
  const at = (tab: BrowserTabView, busy: boolean) => ({ ...tab, busy })
  const { list, looks } = await shown([at(agentTab, true), at(other, false)])
  expect(selected()).toContain('Form')
  await list([at(agentTab, false), at(other, true)])
  expect(selected()).toContain('Other')
  fireEvent.click(screen.getByRole('tab', { name: /Form/u }))
  await list([at(agentTab, false), at(other, true)])
  expect(selected()).toContain('Form')
  await press('去 agent 正在用的那一页')
  expect(selected()).toContain('Other')
  await press('接管')
  await list([at(agentTab, true), at({ ...other, hold: held() } as BrowserTabView, false)])
  expect(selected()).toContain('Other')
  expect(looks.of(SESSION)).toBe('t3')
  await press('交还')
  expect(looks.of(SESSION)).toBeNull()
})

it('shows a tab that waits for the person first, and marks one an agent sent out opened', async () => {
  const child = { ...agentTab, tab: 't5', title: 'Child', session: 'f'.repeat(64) }
  await shown([cardTab, child])
  expect(selected()).toContain('site.test')
  expect(selected()).toContain('待回复')
  expect(screen.getByRole('tab', { name: /Child/u }).textContent).toContain('派出的 agent')
  expect(screen.getByRole('tab', { name: /site.test/u }).textContent).not.toContain('派出的 agent')
})

it('follows a tab the page opened under the hands of the person', async () => {
  const mine = { ...agentTab, hold: held() } as BrowserTabView
  const { list } = await shown([mine])
  await list([mine, { ...mine, tab: 't7', title: 'Sign in' }])
  expect(selected()).toContain('Sign in')
})

it('opens a tab, at the session, and says when there is no room; an empty session says so', async () => {
  const { asked, script } = await shown([])
  expect(document.body.textContent).toContain('这个会话还没有打开网页')
  script['open-tab'] = { outcome: 'conflict', body: { reason: 'no-room' } }
  await press('打开新标签')
  expect(asked('open-tab')).toEqual([{ tenant: TENANT, session: SESSION }])
  expect(document.body.textContent).toContain('先关掉几页')
})

it('lets the person write an address only while they have the page, and leaves it as it was by Escape', async () => {
  const { asked, see } = await shown([{ ...agentTab, hold: held() } as BrowserTabView])
  await see({ kind: 'held', hold: agentTab.hold } as BrowserSight, face(), picture(1, 'avc1'))
  const field = screen.getByLabelText('网址') as HTMLInputElement
  expect([field.readOnly, field.value]).toEqual([true, 'http://site.test/t1'])
  await see({ kind: 'held', hold: held() } as BrowserSight)
  fireEvent.change(field, { target: { value: 'other.test' } })
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(field.value).toBe('http://site.test/t1')
  fireEvent.change(field, { target: { value: 'other.test' } })
  fireEvent.submit(field)
  await press('后退')
  expect(screen.getByRole('button', { name: '前进' })).toHaveProperty('disabled', true)
  expect(asked('use-tab').flatMap(({ inputs }) => inputs)).toEqual([
    { act: 'visit', url: 'https://other.test' },
    { act: 'back' },
  ])
})

it('does not show an old picture as the page of now: says when it is cut off, closed or not to be seen', async () => {
  const { sights, see } = await shown([agentTab])
  expect(document.body.textContent).toContain('正在打开画面')
  await see(...live(agentTab.hold))
  expect(document.body.textContent).not.toContain('正在打开画面')
  sights.at(-1)?.end({ kind: 'uncertain' })
  await settle()
  expect(document.body.textContent).toContain('正在重新连上')
  expect(document.querySelector('.omne-live-stage')?.getAttribute('data-link')).toBe('away')
  expect(words()).toEqual(['接管', '熔断'])
})

it('offers nothing to do with a tab that is closed', async () => {
  const { sights, see } = await shown([agentTab])
  await see(...live(agentTab.hold))
  sights.at(-1)?.end({ kind: 'ended', reason: 'closed' })
  await settle()
  expect(document.body.textContent).toContain('这一页已经关了')
  expect(words()).toEqual([])
})

it('takes no picture while the panel is not on screen', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(0)
  const { sights } = await shown([agentTab])
  expect(sights).toEqual([])
})

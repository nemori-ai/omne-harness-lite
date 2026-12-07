// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readTenantText } from '@omne-harness/public-contract'
import { useSyncExternalStore, type ReactNode } from 'react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { PreferencesDriver } from '../src/model/preferences-driver.ts'
import { TEXTS } from '../src/model/preferences-machine.ts'
import type { ObjectPicker } from '../src/view/pane.ts'
import { SubscriptionsPane } from '../src/view/subscriptions-pane.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { SOURCES, eventType, subscription } from './fixtures/preferences.ts'

const TENANT_TEXT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const tenant = readTenantText(TENANT_TEXT)!
const target = { tenant, recipient: { kind: 'person' } }
const ok = (body: unknown) => ({ outcome: 'succeeded', body })
const denied = { outcome: 'denied' }
const ALL = { kind: 'all' } as const

beforeAll(stubAnimation)
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const picks: ObjectPicker = (_source, subject) =>
  subject.picked === null ? (
    <button type="button" onClick={() => subject.pick('s-1')}>
      挑 {subject.type}
    </button>
  ) : (
    `「${subject.picked}」`
  )
const noPicker: ObjectPicker = (_source, _subject, none) => none()

function Shown({ driver, picker }: { driver: PreferencesDriver; picker: ObjectPicker }): ReactNode {
  const state = useSyncExternalStore(driver.subscribe, driver.getState)
  return <SubscriptionsPane driver={driver} state={state} tenant={TENANT_TEXT} picker={picker} />
}

async function shown(
  subscriptions: unknown[] = [],
  picker: ObjectPicker = picks,
  sources: unknown = SOURCES,
) {
  const fake = createFakeClient()
  const driver = new PreferencesDriver({ client: fake.client, tenant })
  driver.open()
  ;(await fake.next('list-sources')).answer(ok({ sources }))
  ;(await fake.next('list-subscriptions')).answer(ok({ subscriptions }))
  render(<Shown driver={driver} picker={picker} />)
  await settle()
  return fake
}

const levelOf = (name: string) => {
  const group = screen.getByRole('group', { name })
  const pressed = within(group)
    .getAllByRole('button')
    .find(button => button.getAttribute('aria-pressed') === 'true')
  return pressed?.textContent
}
const choose = (name: string, word: string) =>
  fireEvent.click(within(screen.getByRole('group', { name })).getByRole('button', { name: word }))
const busyOf = (name: string) =>
  screen.getByRole('group', { name }).parentElement?.getAttribute('aria-busy')
const confirmRemove = (label: string) => {
  fireEvent.click(screen.getByRole('button', { name: label }))
  fireEvent.click(screen.getByRole('button', { name: '删掉' }))
}
const alerts = () => screen.queryAllByRole('alert').map(node => node.textContent)

describe('the pane of subscriptions', () => {
  it('lists each type a person may subscribe to, by source, with its level and whether it is the default', async () => {
    await shown([subscription('waiting', ALL, 'off')])
    expect(screen.getByText('演示的来源')).toBeTruthy()
    expect(levelOf('类型 done的强度')).toBe('弱')
    expect(levelOf('类型 waiting的强度')).toBe('不收')
    expect(screen.queryByRole('group', { name: '类型 agents-only的强度' })).toBeNull()
    expect(screen.queryByText('缺省')).toBeNull()
    expect(
      screen.getAllByRole('button', { name: /恢复默认$/ }).map(b => b.getAttribute('aria-label')),
    ).toEqual(['类型 waiting恢复默认'])
  })

  it('changing the level of a type sends it, the control waits, and it stays when it succeeds', async () => {
    const fake = await shown()
    choose('类型 done的强度', '强')
    await settle()
    expect(levelOf('类型 done的强度')).toBe('强')
    expect(busyOf('类型 done的强度')).toBe('true')
    const call = await fake.next('set-subscription')
    expect(call.body).toEqual({
      ...target,
      source: 'demo.things',
      type: 'done',
      scope: ALL,
      level: 'strong',
      note: null,
      term: { kind: 'standing' },
    })
    call.answer(ok(subscription('done', ALL, 'strong')))
    await settle()
    expect(levelOf('类型 done的强度')).toBe('强')
    expect(busyOf('类型 done的强度')).toBeNull()
    expect(alerts()).toEqual([])
  })

  it('when changing the level fails, the row says why and the level goes back', async () => {
    const fake = await shown()
    choose('类型 done的强度', '强')
    ;(await fake.next('set-subscription')).answer(denied)
    await settle()
    expect(levelOf('类型 done的强度')).toBe('弱')
    expect(alerts()).toEqual([TEXTS.denied])
  })

  it('back to the default removes the subscription to all of the type', async () => {
    const fake = await shown([subscription('waiting', ALL, 'off')])
    fireEvent.click(screen.getByRole('button', { name: '类型 waiting恢复默认' }))
    const call = await fake.next('remove-subscription')
    expect(call.body).toEqual({ ...target, source: 'demo.things', type: 'waiting', scope: ALL })
    call.answer(ok({}))
    await settle()
    expect(levelOf('类型 waiting的强度')).toBe('强')
    expect(screen.queryAllByRole('button', { name: /恢复默认$/ })).toHaveLength(0)
  })

  it('when back to the default fails, the row says why and the level stays the chosen one', async () => {
    const fake = await shown([subscription('waiting', ALL, 'off')])
    fireEvent.click(screen.getByRole('button', { name: '类型 waiting恢复默认' }))
    ;(await fake.next('remove-subscription')).answer(denied)
    await settle()
    expect(levelOf('类型 waiting的强度')).toBe('不收')
    expect(alerts()).toEqual([TEXTS.denied])
  })

  it('an object picked with the picker is subscribed to as weak', async () => {
    const fake = await shown()
    fireEvent.click(screen.getByRole('button', { name: '挑 done' }))
    const call = await fake.next('set-subscription')
    expect(call.body).toEqual({
      ...target,
      source: 'demo.things',
      type: 'done',
      scope: { kind: 'subject', equals: 's-1' },
      level: 'weak',
      note: null,
      term: { kind: 'standing' },
    })
  })

  it('an object whose scope is closed is told as a fact under the type, not as a failure', async () => {
    const fake = await shown()
    fireEvent.click(screen.getByRole('button', { name: '挑 done' }))
    ;(await fake.next('set-subscription')).answer({
      outcome: 'invalid',
      body: { reason: 'request', detail: 'scope-closed' },
    })
    await settle()
    expect(alerts()).toEqual([])
    expect(screen.getAllByRole('status').map(node => node.textContent)).toEqual([
      TEXTS['scope-closed'],
    ])
    expect(screen.queryByRole('group', { name: '类型 done：s-1的强度' })).toBeNull()
  })

  it('a source with no picker draws nothing to add an object with', async () => {
    await shown([], noPicker)
    expect(screen.queryAllByRole('button').filter(b => b.textContent?.startsWith('挑'))).toEqual([])
    expect(
      document.querySelectorAll('[data-omne-part="notification.preferences.subscriptions.type"]'),
    ).toHaveLength(2)
  })

  it('changing the level of one object sends it, and goes back when it fails', async () => {
    const subject = { kind: 'subject', equals: 's-1' } as const
    const fake = await shown([subscription('done', subject, 'weak', { note: '只看这个' })])
    choose('类型 done：s-1的强度', '强')
    const call = await fake.next('set-subscription')
    expect(call.body).toEqual({
      ...target,
      source: 'demo.things',
      type: 'done',
      scope: subject,
      level: 'strong',
      note: '只看这个',
      term: { kind: 'standing' },
    })
    call.answer({ outcome: 'invalid', body: { reason: 'scope-does-not-fit' } })
    await settle()
    expect(levelOf('类型 done：s-1的强度')).toBe('弱')
    expect(alerts()).toEqual([TEXTS['scope-does-not-fit']])
  })

  it('removing one object asks first, then removes it', async () => {
    const subject = { kind: 'subject', equals: 's-1' } as const
    const fake = await shown([subscription('done', subject, 'weak')])
    confirmRemove('删掉类型 done：s-1')
    const call = await fake.next('remove-subscription')
    expect(call.body).toEqual({ ...target, source: 'demo.things', type: 'done', scope: subject })
    call.answer(ok({}))
    await settle()
    expect(screen.queryByRole('group', { name: '类型 done：s-1的强度' })).toBeNull()
  })

  it('lists every subscription of the person with its scope, level, term, creator and note', async () => {
    await shown([
      subscription('done', ALL, 'strong', { note: '要紧' }),
      subscription('done', { kind: 'subject-prefix', prefix: 'ses_' }, 'weak', {
        term: { kind: 'once' },
        creator: { kind: 'agent', session: 'ses_9' },
      }),
      subscription('waiting', { kind: 'subject', equals: 'x' }, 'off', {
        creator: { kind: 'system' },
        expired: true,
      }),
    ])
    const rows = [
      ...document.querySelectorAll(
        '[data-omne-part="notification.preferences.subscriptions.mine"]',
      ),
    ].map(row => row.textContent)
    expect(rows).toEqual([
      '演示的来源 · 类型 done强通知 · 要紧',
      '演示的来源 · 类型 done以 ses_ 开头 · 弱通知 · 只提醒一次 · 「ses_9」 订的',
      '演示的来源 · 类型 waiting「x」 · 不收 · 系统订的已过期',
    ])
  })

  it('removing one of the list asks first; when it fails the row says why and stays', async () => {
    const fake = await shown([subscription('done', ALL, 'strong')])
    confirmRemove('删掉演示的来源 · 类型 done：全部')
    const call = await fake.next('remove-subscription')
    expect(call.body).toEqual({ ...target, source: 'demo.things', type: 'done', scope: ALL })
    call.answer(denied)
    await settle()
    expect(alerts()).toEqual([TEXTS.denied])
    expect(
      document.querySelectorAll('[data-omne-part="notification.preferences.subscriptions.mine"]'),
    ).toHaveLength(1)
  })

  it('an object is named as its source draws it, and by its reference where the source draws none', async () => {
    const subject = { kind: 'subject', equals: 's-1' } as const
    await shown([subscription('done', subject, 'weak')])
    const row = () =>
      document.querySelector('[data-omne-part="notification.preferences.subscriptions.subject"]')
    expect(row()?.querySelector('.notification-subscriptions-name')?.textContent).toBe('「s-1」')
    cleanup()
    await shown([subscription('done', subject, 'weak')], noPicker)
    expect(row()?.querySelector('.notification-subscriptions-name')?.textContent).toBe('s-1')
  })

  it('a type whose events have no object is not offered a picker', async () => {
    const [source] = SOURCES
    const none = source!.types.map(type => ({
      ...type,
      subject: { presence: 'none', hint: '' },
    }))
    await shown([], picks, [{ ...source, types: none }])
    expect(screen.queryAllByRole('button').filter(b => b.textContent?.startsWith('挑'))).toEqual([])
    expect(screen.getAllByRole('group')).toHaveLength(2)
  })

  it('with no subscriptions there is no section for them', async () => {
    await shown()
    expect(screen.queryByText('你的订阅')).toBeNull()
    expect(screen.queryByText('还没有订阅')).toBeNull()
  })
})

describe('conditions on the attributes a type declares', () => {
  const ATTRIBUTES = [
    { name: 'service', label: 'service', atSource: false },
    { name: 'region', label: '地区', atSource: true },
  ]
  const DECLARED = [
    {
      ...SOURCES[0]!,
      types: [
        eventType('done', { attributes: ATTRIBUTES }),
        eventType('waiting', { kind: 'standing' }),
      ],
    },
  ]
  const BILLING = [{ attribute: 'service', equals: 'billing' }]
  const ROW = '类型 done：全部 · 只要 service 是 billing'

  beforeAll(() => {
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      releasePointerCapture: () => undefined,
      setPointerCapture: () => undefined,
      scrollIntoView: () => undefined,
    })
  })

  async function adding(type: string) {
    const more = screen.getByRole('button', { name: `${type}的更多` })
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole('menuitem', { name: '加条件' }))
    await settle()
    return within(screen.getByRole('form', { name: `${type}加条件` }))
  }
  const write = (form: ReturnType<typeof within>, at: number, value: string) =>
    fireEvent.change(form.getAllByRole('textbox', { name: '值' })[at]!, { target: { value } })

  it('only a type that declares attributes has the entry to add a condition', async () => {
    await shown([], picks, DECLARED)
    expect(
      screen.getAllByRole('button', { name: /的更多$/ }).map(b => b.getAttribute('aria-label')),
    ).toEqual(['类型 done的更多'])
  })

  it('an attribute and one value subscribe to all of the type on that condition, weak', async () => {
    const fake = await shown([], picks, DECLARED)
    const form = await adding('类型 done')
    write(form, 0, ' billing ')
    fireEvent.click(form.getByRole('button', { name: '确定' }))
    const call = await fake.next('set-subscription')
    expect(call.body).toEqual({
      ...target,
      source: 'demo.things',
      type: 'done',
      scope: ALL,
      filter: BILLING,
      level: 'weak',
      note: null,
      term: { kind: 'standing' },
    })
    expect(screen.queryByRole('form', { name: '类型 done加条件' })).toBeNull()
  })

  it('several values are a condition that the attribute is one of them', async () => {
    const fake = await shown([], picks, DECLARED)
    const form = await adding('类型 done')
    fireEvent.keyDown(form.getByRole('combobox', { name: '属性' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('option', { name: '地区' }))
    write(form, 0, 'eu')
    fireEvent.click(form.getByRole('button', { name: '再加一个值' }))
    write(form, 1, 'us')
    fireEvent.click(form.getByRole('button', { name: '再加一个值' }))
    write(form, 2, 'eu')
    fireEvent.click(form.getByRole('button', { name: '确定' }))
    const call = await fake.next('set-subscription')
    expect(call.body).toEqual({
      ...target,
      source: 'demo.things',
      type: 'done',
      scope: ALL,
      filter: [{ attribute: 'region', in: ['eu', 'us'] }],
      level: 'weak',
      note: null,
      term: { kind: 'standing' },
    })
  })

  it('when the condition does not fit the type, the row of the type says so', async () => {
    const fake = await shown([], picks, DECLARED)
    write(await adding('类型 done'), 0, 'billing')
    fireEvent.click(screen.getByRole('button', { name: '确定' }))
    ;(await fake.next('set-subscription')).answer({
      outcome: 'invalid',
      body: { reason: 'request', why: 'filter-does-not-fit' },
    })
    await settle()
    expect(alerts()).toEqual([TEXTS['filter-does-not-fit']])
    expect(screen.queryByRole('group', { name: `${ROW}的强度` })).toBeNull()
  })

  it('a subscription on a condition is its own row: its level and its removal carry the condition', async () => {
    const fake = await shown(
      [subscription('done', ALL, 'strong', { filter: BILLING })],
      picks,
      DECLARED,
    )
    expect(levelOf('类型 done的强度')).toBe('弱')
    expect(screen.queryAllByRole('button', { name: /恢复默认$/ })).toEqual([])
    choose(`${ROW}的强度`, '不收')
    const call = await fake.next('set-subscription')
    expect(call.body).toEqual({
      ...target,
      source: 'demo.things',
      type: 'done',
      scope: ALL,
      filter: BILLING,
      level: 'off',
      note: null,
      term: { kind: 'standing' },
    })
    call.answer(ok(subscription('done', ALL, 'off', { filter: BILLING })))
    await settle()
    confirmRemove(`删掉${ROW}`)
    const removal = await fake.next('remove-subscription')
    expect(removal.body).toEqual({
      ...target,
      source: 'demo.things',
      type: 'done',
      scope: ALL,
      filter: BILLING,
    })
  })

  it('your subscriptions write the condition after the scope', async () => {
    await shown(
      [
        subscription('done', ALL, 'weak', { filter: BILLING }),
        subscription('done', ALL, 'strong', {
          filter: [{ attribute: 'service', in: ['billing', 'search'] }],
        }),
        subscription('done', { kind: 'subject', equals: 's-1' }, 'weak', {
          filter: [
            { attribute: 'region', equals: 'eu' },
            { attribute: 'service', equals: 'billing' },
          ],
        }),
      ],
      picks,
      DECLARED,
    )
    const rows = [
      ...document.querySelectorAll(
        '[data-omne-part="notification.preferences.subscriptions.mine"]',
      ),
    ].map(row => row.textContent)
    expect(rows).toEqual([
      '演示的来源 · 类型 done全部 · 只要 service 是 billing · 弱通知',
      '演示的来源 · 类型 done全部 · 只要 service 是 billing、search 之一 · 强通知',
      '演示的来源 · 类型 done「s-1」 · 只要 地区 是 eu，service 是 billing · 弱通知',
    ])
  })
})

describe("the subscriptions of the tenant's agents", () => {
  const agentMade = (session: string, call: string) => ({ kind: 'agent', session, call }) as const
  const ofAgent = (session: string, type: string, more: object = {}) =>
    subscription(type, ALL, 'strong', {
      recipient: { kind: 'agent', ref: session },
      creator: agentMade(session, `call-${session}`),
      ...more,
    })
  const asked: string[][] = []
  const source = {
    read: async (_tenant: unknown, sessions: readonly string[]) => {
      asked.push([...sessions])
      return new Map(sessions.map(session => [session, session === 's-1' ? '写周报' : null]))
    },
  }
  const titles = { get: () => source, subscribe: () => () => {} }

  function ShownWithTitles({ driver }: { driver: PreferencesDriver }): ReactNode {
    const state = useSyncExternalStore(driver.subscribe, driver.getState)
    return (
      <SubscriptionsPane
        driver={driver}
        state={state}
        tenant={TENANT_TEXT}
        picker={noPicker}
        titles={titles}
      />
    )
  }

  async function withAgents(tenantSubscriptions: unknown[] | null, mine: unknown[] = []) {
    const fake = createFakeClient({ tenantSubscriptions: tenantSubscriptions !== null })
    const driver = new PreferencesDriver({ client: fake.client, tenant })
    driver.open()
    ;(await fake.next('list-sources')).answer(ok({ sources: SOURCES }))
    ;(await fake.next('list-subscriptions')).answer(ok({ subscriptions: mine }))
    if (tenantSubscriptions !== null)
      (await fake.next('list-tenant-subscriptions')).answer(
        ok({ subscriptions: tenantSubscriptions }),
      )
    render(<ShownWithTitles driver={driver} />)
    await settle()
    return fake
  }

  const section = () => screen.queryByRole('region', { name: 'agent 的订阅' })
  const groupsOf = (region: HTMLElement) =>
    within(region)
      .getAllByRole('heading', { level: 4 })
      .map(heading => ({
        title: heading.textContent,
        rows: [...(heading.nextElementSibling?.querySelectorAll('li') ?? [])].map(
          row => row.textContent,
        ),
      }))

  it('groups them by the session each agent is in, titled by that session, and writes that the agent made them', async () => {
    asked.length = 0
    const mine = subscription('done', ALL, 'weak')
    const fake = await withAgents(
      [
        mine,
        ofAgent('s-1', 'done', { note: '写完告诉我' }),
        ofAgent('s-2', 'waiting', { level: 'weak', term: { kind: 'once' } }),
        ofAgent('s-1', 'agents-only', { creator: { kind: 'human' } }),
      ],
      [mine],
    )
    const region = section()
    expect(region).not.toBeNull()
    expect(groupsOf(region!)).toEqual([
      {
        title: '写周报',
        rows: [
          '演示的来源 · 类型 done强通知 · agent 建的 · 写完告诉我',
          '演示的来源 · 类型 agents-only强通知',
        ],
      },
      { title: '一个会话', rows: ['演示的来源 · 类型 waiting弱通知 · 只提醒一次 · agent 建的'] },
    ])
    expect(asked).toEqual([['s-1'], ['s-2']])
    expect(within(region!).queryAllByRole('button')).toEqual([])
    expect(fake.calls.find(call => call.operation === 'list-tenant-subscriptions')?.body).toEqual({
      tenant,
    })
  })

  it('draws no section when no agent has a subscription, nor when the server has no such read', async () => {
    await withAgents([subscription('done', ALL, 'weak')])
    expect(section()).toBeNull()
    cleanup()
    await withAgents(null)
    expect(section()).toBeNull()
    expect(screen.getByText('演示的来源')).toBeTruthy()
  })

  it('a read of them that fails leaves the whole pane unreadable, not empty', async () => {
    const fake = createFakeClient({ tenantSubscriptions: true })
    const driver = new PreferencesDriver({ client: fake.client, tenant })
    driver.open()
    ;(await fake.next('list-sources')).answer(ok({ sources: SOURCES }))
    ;(await fake.next('list-subscriptions')).answer(ok({ subscriptions: [] }))
    ;(await fake.next('list-tenant-subscriptions')).answer(denied)
    render(<ShownWithTitles driver={driver} />)
    await settle()
    expect(driver.getState().subscriptions.status).toBe('unreadable')
    expect(section()).toBeNull()
  })
})

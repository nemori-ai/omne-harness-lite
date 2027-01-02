// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import type { RenderDrawer } from '@omne-harness/shell-contract'
import { ControlDrawContext } from '../src/view/control-draw.ts'
import type { SettingView } from '@omne-harness/assets-protocol'
import { SettingsPage } from '../src/index.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'
import { permissionView, secretView } from './fixtures/views.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const OWNER = { kind: 'independent', providerId: 'calendar', definitionId: 'environment' } as const

beforeAll(stubAnimation)

afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

let operation = 0

async function opened(items: readonly SettingView[], drawer?: RenderDrawer): Promise<FakeClient> {
  const fake = createFakeClient()
  const page = (
    <SettingsPage client={fake.client} tenant={TENANT} newId={() => `op-${++operation}`} />
  )
  render(
    drawer === undefined ? (
      page
    ) : (
      <ControlDrawContext.Provider value={drawer}>{page}</ControlDrawContext.Provider>
    ),
  )
  ;(await fake.next('list-settings')).answer({
    outcome: 'succeeded',
    body: { items, next: null, completeness: 'complete' },
  })
  await settle()
  return fake
}

async function answer(fake: FakeClient, name: Parameters<FakeClient['next']>[0], value: unknown) {
  const call = await fake.next(name)
  call.answer(value)
  await settle()
  return call
}

const flag = (own: boolean | null, more: object) =>
  ordinary('unlimited', '不限次数', 'boolean', {
    own: own === null ? { kind: 'unset' } : { kind: 'set', value: { kind: 'boolean', value: own } },
    effective: {
      value: { kind: 'set', value: { kind: 'boolean', value: false } },
      source: 'default',
    },
    ...more,
  })

it('实验项在「实验功能」一组，写着后果与何时生效，照普通开关改', async () => {
  const experiment = { consequence: '越早的细节丢得越多。', impact: '下一次压缩时。' }
  const fake = await opened([flag(null, { experiment })])
  const trials = within(screen.getByRole('region', { name: '实验功能' }))
  expect(trials.getByText('可能的后果：越早的细节丢得越多。')).toBeTruthy()
  expect(trials.getByText('何时生效：下一次压缩时。')).toBeTruthy()
  fireEvent.click(trials.getByRole('switch'))
  expect((await fake.next('set-setting')).body).toMatchObject({
    item: 'unlimited',
    value: { kind: 'ordinary', value: { kind: 'boolean', value: true } },
  })
})

it('撤掉的一项写着为什么与现在怎样，设不了，清得掉', async () => {
  const retired = { reason: '试下来不值。', now: '一律至多五次。' }
  const fake = await opened([
    flag(true, { retired, editable: { kind: 'no', reason: 'not-a-source' } }),
  ])
  const trials = within(screen.getByRole('region', { name: '实验功能' }))
  expect(trials.getByText('这一项已经撤掉：试下来不值。')).toBeTruthy()
  expect(trials.getByText('现在：一律至多五次。')).toBeTruthy()
  expect(trials.queryByRole('switch')).toBeNull()
  expect(trials.queryByText('这一层不能配这一项')).toBeNull()
  fireEvent.keyDown(trials.getByRole('button', { name: '更多' }), { key: 'Enter' })
  await settle()
  fireEvent.click(screen.getByRole('menuitem', { name: '清除' }))
  await settle()
  fireEvent.click(trials.getByRole('button', { name: '清除' }))
  expect((await fake.next('clear-setting')).body).toMatchObject({ item: 'unlimited' })
})

it('没接上的一项写着为什么与怎么办，不画控件也不说被锁；设过的清得掉，没设过的没有清除', async () => {
  const unsettled = { reason: '按以前那一版设过的值还没有接上。', now: '一直这样就清除这一项。' }
  const out = {
    unsettled,
    effective: { value: { kind: 'unset' }, source: null },
    editable: { kind: 'no', reason: 'not-a-source' },
  }
  const fake = await opened([
    ordinary('limit', '上限', 'string', { ...out, own: { kind: 'set', value: text('9') } }),
    ordinary('region', '区域', 'string', out),
    permission({
      own: 'deny',
      effective: { kind: 'empty-bound' },
      undeclared: true,
      unsettled,
      editable: { kind: 'no', reason: 'not-a-source' },
    }),
  ])
  for (const title of ['上限', '区域', '调用权限']) {
    const shown = within(row(title))
    expect(shown.getByText(unsettled.reason)).toBeTruthy()
    expect(shown.getByText(unsettled.now)).toBeTruthy()
    expect(shown.queryByRole('textbox')).toBeNull()
    expect(segments(title)).toEqual([])
    expect(shown.queryByText(/这一层不能配这一项|档位是空的/)).toBeNull()
  }
  expect(within(row('区域')).queryByRole('button', { name: '更多' })).toBeNull()
  fireEvent.keyDown(within(row('上限')).getByRole('button', { name: '更多' }), { key: 'Enter' })
  await settle()
  fireEvent.click(screen.getByRole('menuitem', { name: '清除' }))
  await settle()
  fireEvent.click(within(row('上限')).getByRole('button', { name: '清除' }))
  expect((await fake.next('clear-setting')).body).toMatchObject({
    item: 'limit',
    expectedRevision: '3',
  })
})

const permission = (overrides: Parameters<typeof permissionView>[0] = {}) =>
  permissionView({ owner: OWNER, ...overrides })
const text = (value: string) => ({ kind: 'string', value }) as const
const typeSchema = (type: string) => ({
  kind: 'object',
  entries: [{ key: 'type', value: text(type) }],
})

function ordinary(item: string, title: string, type: string, overrides: object = {}): SettingView {
  return {
    kind: 'ordinary',
    owner: OWNER,
    item,
    revision: '3',
    declaration: {
      title,
      purpose: `${title}的用途。`,
      appliesAt: '下一次读取起生效。',
      clearEffect: '这一层不再提供这个值。',
      group: { id: 'calendar', title: '日历与时区', description: '日期问题用的日历。' },
    },
    valueSchema: typeSchema(type),
    default: { kind: 'unset' },
    own: { kind: 'unset' },
    effective: { value: { kind: 'unset' }, source: null },
    lockedBy: null,
    editable: { kind: 'yes' },
    ...overrides,
  } as SettingView
}

const row = (title: string) => screen.getByRole('heading', { name: title }).closest('li')!
const segments = (title: string) => [...row(title).querySelectorAll<HTMLElement>('[data-segment]')]
const segment = (title: string, name: string) => {
  const found = segments(title).find(button => button.textContent?.startsWith(name))
  if (found === undefined) throw new Error(`no segment ${name} in ${title}`)
  return found
}
const checked = (title: string) =>
  segments(title)
    .filter(button => button.getAttribute('aria-pressed') === 'true')
    .map(button => button.textContent)
const foot = (title: string) => row(title).querySelector('.assets-setting-foot')!.textContent
const writes = (fake: FakeClient) => fake.calls.filter(call => call.operation === 'set-setting')

it('R1 the control shows the value in effect, the default says nothing of where it comes from, and the facts wait behind 详情', async () => {
  await opened([
    permission(),
    ordinary('calendar', '节假日日历', 'string', {
      default: { kind: 'set', value: text('cn-legal-holidays') },
      effective: { value: { kind: 'set', value: text('cn-legal-holidays') }, source: 'default' },
    }),
  ])
  expect(checked('调用权限')).toEqual(['询问'])
  expect(foot('调用权限')).toBe('')
  expect(within(row('调用权限')).queryByRole('button', { name: '保存' })).toBeNull()
  const details = within(row('节假日日历')).getByRole('button', { name: '详情' })
  expect(details.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(details)
  expect(details.getAttribute('aria-expanded')).toBe('true')
  const facts = within(row('节假日日历'))
  expect(facts.getByText('生效的值').nextElementSibling?.textContent).toBe('cn-legal-holidays')
  expect(
    (facts.getByRole('textbox', { name: '节假日日历：填一个值' }) as HTMLInputElement).value,
  ).toBe('cn-legal-holidays')
})

it('R2 a pick writes at once, shows the new pick with its wait on that choice only, and takes no other pick meanwhile', async () => {
  const fake = await opened([permission()])
  fireEvent.click(segment('调用权限', '自动'))
  const sent = await fake.next('set-setting')
  expect(sent.body).toMatchObject({ value: { kind: 'permission', pick: 'auto' } })
  await settle()
  expect(checked('调用权限')).toEqual(['自动'])
  const waits = row('调用权限').querySelectorAll('[data-loading-indicator]')
  expect([...waits].map(wait => wait.closest('.assets-setting-choice-label')?.textContent)).toEqual(
    ['自动'],
  )
  expect(within(row('调用权限')).getByRole('group', { name: '调用权限：挑一档' })).toBeTruthy()
  fireEvent.click(segment('调用权限', '拒绝'))
  await settle()
  expect(writes(fake)).toHaveLength(1)
  sent.answer({ outcome: 'succeeded', body: { revision: '2' } })
  await settle()
  expect(checked('调用权限')).toEqual(['自动'])
  await answer(fake, 'describe-setting', {
    outcome: 'succeeded',
    body: {
      item: permission({
        revision: '2',
        own: 'auto',
        effective: { kind: 'value', value: 'auto', source: 'tenant' },
      }),
    },
  })
  expect(checked('调用权限')).toEqual(['自动'])
  expect(foot('调用权限')).toBe('')
  expect(row('调用权限').querySelector('[data-loading-indicator]')).toBeNull()
  expect(within(row('调用权限')).queryByRole('status')).toBeNull()
})

it('R3 a refused pick goes back to the value read, one line under the row says why, and picking is open again', async () => {
  const fake = await opened([permission()])
  fireEvent.click(segment('调用权限', '自动'))
  await answer(fake, 'set-setting', {
    outcome: 'not-writable',
    body: { reason: 'out-of-bound' },
  })
  expect(checked('调用权限')).toEqual(['询问'])
  expect(within(row('调用权限')).getByRole('alert').textContent).toContain(
    '这一档越过了上层允许的范围',
  )
  fireEvent.click(segment('调用权限', '拒绝'))
  await settle()
  expect(writes(fake)).toHaveLength(2)
})

it('R4 locked: the value read-only with a lock and why, for each of the three reasons; no greyed control', async () => {
  const reasons = [
    ['locked', '被上层锁定'],
    ['not-a-source', '这一层不能配这一项'],
    ['prohibited-above', '上层已经主动禁止'],
  ] as const
  for (const [reason, said] of reasons) {
    await opened([permission({ editable: { kind: 'no', reason } })])
    const locked = within(row('调用权限'))
    expect(segments('调用权限')).toEqual([])
    expect(locked.queryByRole('group')).toBeNull()
    expect(row('调用权限').querySelector('.assets-setting-locked-value')?.textContent).toBe('询问')
    const lock = row('调用权限').querySelector('.assets-setting-lock')!
    expect([lock.textContent, lock.querySelector('svg') !== null]).toEqual([said, true])
    expect(locked.queryByRole('button', { name: '更多' })).toBeNull()
    cleanup()
  }
})

const OWN_AUTO = permission({
  own: 'auto',
  effective: { kind: 'value', value: 'auto', source: 'tenant' },
})

async function armClear(): Promise<HTMLElement> {
  const more = within(row('调用权限')).getByRole('button', { name: '更多' })
  fireEvent.pointerDown(more, { button: 0, ctrlKey: false })
  const menu = await screen.findByRole('menu')
  fireEvent.click(within(menu).getByRole('menuitem', { name: '清除' }))
  await settle()
  return more
}

it('R5 清除 is in the ⋯ and asks in place with what follows; it is sent only on the second press', async () => {
  const fake = await opened([OWN_AUTO])
  expect(within(row('调用权限')).queryByText(/清除之后/)).toBeNull()
  await armClear()
  const asked = within(row('调用权限'))
  expect(asked.getByText('清除之后：这一层不再有挑选，按外层求值。')).toBeTruthy()
  const confirm = asked.getByRole('button', { name: '清除' })
  expect(document.activeElement).toBe(confirm)
  expect(fake.calls.some(call => call.operation === 'clear-setting')).toBe(false)
  fireEvent.click(confirm)
  const clear = await fake.next('clear-setting')
  expect(clear.body).toMatchObject({ item: 'call-permission', expectedRevision: '1' })
  await settle()
  const waits = [...row('调用权限').querySelectorAll('[data-loading-indicator]')]
  expect(waits.map(wait => wait.closest('button')?.textContent)).toEqual(['清除'])
})

it('R6 Escape backs out of the 清除 asked in place, focus goes back to the ⋯, nothing is sent', async () => {
  const fake = await opened([OWN_AUTO])
  await armClear()
  fireEvent.keyDown(within(row('调用权限')).getByRole('button', { name: '清除' }), {
    key: 'Escape',
  })
  await settle()
  const more = within(row('调用权限')).getByRole('button', { name: '更多' })
  expect(document.activeElement).toBe(more)
  expect(within(row('调用权限')).queryByText(/清除之后/)).toBeNull()
  expect(fake.calls.some(call => call.operation === 'clear-setting')).toBe(false)
})

it('R7 a text written puts the saved mark on the line under 设置, which is quiet again, and the box keeps its place; a write the server finds unchanged is the same mark; no notice box', async () => {
  const fake = await opened([ordinary('timezone', '时区', 'string')])
  const zone = within(row('时区'))
  const press = () => zone.getByRole('button', { name: '保存' }) as HTMLButtonElement
  fireEvent.change(zone.getByRole('textbox', { name: '时区：填一个值' }), {
    target: { value: 'Asia/Tokyo' },
  })
  fireEvent.click(zone.getByRole('button', { name: '保存' }))
  await answer(fake, 'set-setting', { outcome: 'succeeded', body: { revision: '4' } })
  const beside = () => row('时区').querySelector<HTMLElement>('.assets-setting-foot')!
  expect(within(beside()).getByRole('status').textContent).toBe('已保存')
  const value = zone.getByRole('button', { name: '保存' }).parentElement!
  expect(value.querySelector('[role="status"]')).toBeNull()
  await answer(fake, 'describe-setting', {
    outcome: 'succeeded',
    body: {
      item: ordinary('timezone', '时区', 'string', {
        revision: '4',
        own: { kind: 'set', value: text('Asia/Tokyo') },
        effective: { value: { kind: 'set', value: text('Asia/Tokyo') }, source: 'tenant' },
      }),
    },
  })
  expect(within(beside()).getByRole('status').textContent).toBe('已保存')
  expect(press().disabled).toBe(true)
  fireEvent.change(zone.getByRole('textbox', { name: '时区：填一个值' }), {
    target: { value: 'Asia/Seoul' },
  })
  fireEvent.click(press())
  const again = await answer(fake, 'set-setting', { outcome: 'no-change', body: {} })
  expect(again.body).toMatchObject({ value: { kind: 'ordinary', value: text('Asia/Seoul') } })
  expect(within(beside()).getByRole('status').textContent).toBe('已保存')
  expect(row('时区').querySelector('[data-inline-notice]')).toBeNull()
})

const strictOn = () =>
  ordinary('strict', '严格模式', 'boolean', {
    default: { kind: 'set', value: { kind: 'boolean', value: true } },
    effective: {
      value: { kind: 'set', value: { kind: 'boolean', value: true } },
      source: 'default',
    },
  })

it('R8 a switch shows the value in effect and writes when flipped, as a plugin’s does; there is no 设置', async () => {
  const fake = await opened([strictOn()])
  const strict = within(row('严格模式'))
  expect(strict.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  expect(row('严格模式').querySelector('.assets-setting-switch')?.textContent).toBe('开')
  expect(strict.queryByRole('button', { name: '保存' })).toBeNull()
  fireEvent.click(strict.getByRole('switch'))
  const write = await fake.next('set-setting')
  expect(write.body).toMatchObject({
    value: { kind: 'ordinary', value: { kind: 'boolean', value: false } },
  })
})

it('R8b while the flip is out the switch shows the side sent and takes no other flip; refused, it goes back and says why', async () => {
  const fake = await opened([strictOn()])
  const toggle = () => within(row('严格模式')).getByRole('switch')
  fireEvent.click(toggle())
  await settle()
  expect([toggle().getAttribute('aria-checked'), toggle().getAttribute('aria-busy')]).toEqual([
    'false',
    'true',
  ])
  fireEvent.click(toggle())
  await settle()
  expect(writes(fake)).toHaveLength(1)
  await answer(fake, 'set-setting', { outcome: 'not-writable', body: { reason: 'out-of-bound' } })
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  expect(within(row('严格模式')).getByRole('alert').textContent).toContain(
    '这一档越过了上层允许的范围',
  )
})

it('R8c a flip whose result is unknown stays on the side sent, with 再确认一次 under the row', async () => {
  const fake = await opened([strictOn()])
  fireEvent.click(within(row('严格模式')).getByRole('switch'))
  await answer(fake, 'set-setting', { outcome: 'unknown' })
  await answer(fake, 'set-setting', { outcome: 'uncertain' })
  expect(within(row('严格模式')).getByRole('switch').getAttribute('aria-checked')).toBe('false')
  expect(within(row('严格模式')).getByRole('button', { name: '再确认一次' })).toBeTruthy()
})

it('R9 the result is unknown: the control stays on the pick sent and the line under the row is neutral', async () => {
  const fake = await opened([permission()])
  fireEvent.click(segment('调用权限', '自动'))
  await answer(fake, 'set-setting', { outcome: 'unknown' })
  await answer(fake, 'set-setting', { outcome: 'uncertain' })
  expect(checked('调用权限')).toEqual(['自动'])
  const notice = within(row('调用权限')).getByRole('status')
  expect(notice.closest<HTMLElement>('[data-inline-notice]')?.dataset['tone']).toBe('neutral')
})

it('R10 read again after a conflict: the wait is where the source line was, not a line of its own', async () => {
  const fake = await opened([permission()])
  fireEvent.click(segment('调用权限', '自动'))
  await answer(fake, 'set-setting', { outcome: 'conflict', body: {} })
  expect(foot('调用权限')).toBe('正在读取这一项……')
  expect(row('调用权限').querySelector('.assets-setting-notice')?.textContent).not.toContain(
    '正在读取',
  )
})

it('R11 a secret: unset here with the deployment one standing in, no word but the line under it says so; set, the state word; no receipt once written', async () => {
  const fake = await opened([
    secretView({ owner: OWNER, editable: { kind: 'yes' }, own: 'unset', official: 'available' }),
  ])
  const control = () => row('模型供应商的密钥').querySelector('.assets-setting-control')!
  expect(control().querySelector('[data-state-word]')).toBeNull()
  expect(foot('模型供应商的密钥')).toBe('没填时用部署配的')
  const secret = within(row('模型供应商的密钥'))
  fireEvent.change(secret.getByLabelText(/输入秘密/), { target: { value: 'k-1' } })
  fireEvent.click(secret.getByRole('button', { name: '保存' }))
  await answer(fake, 'set-setting', { outcome: 'succeeded', body: { revision: '3' } })
  await answer(fake, 'describe-setting', {
    outcome: 'succeeded',
    body: {
      item: secretView({
        owner: OWNER,
        editable: { kind: 'yes' },
        own: 'available',
        revision: '3',
      }),
    },
  })
  expect(control().querySelector('[data-state-word]')?.textContent).toBe('可用')
  expect(secret.queryByRole('status')).toBeNull()
})

it('R12 a text row at rest: 设置 is quiet until the field differs from the value shown', async () => {
  await opened([
    ordinary('timezone', '时区', 'string', {
      default: { kind: 'set', value: text('Asia/Shanghai') },
      effective: { value: { kind: 'set', value: text('Asia/Shanghai') }, source: 'default' },
    }),
  ])
  const zone = within(row('时区'))
  const press = () => zone.getByRole('button', { name: '保存' }) as HTMLButtonElement
  const field = zone.getByRole('textbox', { name: '时区：填一个值' })
  expect(press().disabled).toBe(true)
  fireEvent.change(field, { target: { value: 'Asia/Tokyo' } })
  expect(press().disabled).toBe(false)
  fireEvent.change(field, { target: { value: 'Asia/Shanghai' } })
  expect(press().disabled).toBe(true)
})

it("R13 once a confirmed clear lands and the ⋯ goes, focus is on the row's control", async () => {
  const fake = await opened([OWN_AUTO])
  await armClear()
  fireEvent.click(within(row('调用权限')).getByRole('button', { name: '清除' }))
  await answer(fake, 'clear-setting', { outcome: 'succeeded', body: { revision: '2' } })
  await answer(fake, 'describe-setting', {
    outcome: 'succeeded',
    body: { item: permission({ revision: '2' }) },
  })
  expect(within(row('调用权限')).queryByRole('button', { name: '更多' })).toBeNull()
  expect(document.activeElement).toBe(segment('调用权限', '询问'))
})

it('R-number a number item with no value has an empty number field and 设置, says no 没有值, and writes what was typed as a number', async () => {
  const fake = await opened([ordinary('connect-timeout', '连接超时', 'integer')])
  const timeout = within(row('连接超时'))
  const field = timeout.getByRole('textbox', { name: '连接超时：填一个数' }) as HTMLInputElement
  expect(field.inputMode).toBe('decimal')
  const control = row('连接超时').querySelector<HTMLElement>('.assets-setting-control')!
  expect(within(control).queryByText('没有值')).toBeNull()
  const press = () => timeout.getByRole('button', { name: '保存' }) as HTMLButtonElement
  fireEvent.change(field, { target: { value: 'abc' } })
  expect(press().disabled).toBe(true)
  fireEvent.change(field, { target: { value: '30000' } })
  fireEvent.click(press())
  const call = await answer(fake, 'set-setting', { outcome: 'succeeded', body: { revision: '4' } })
  expect(call.body).toMatchObject({
    value: { kind: 'ordinary', value: { kind: 'number', lexeme: '30000' } },
  })
})

it('R14 while a write is out only 设置 waits: nothing in the row greys out, and a second press sends nothing', async () => {
  const fake = await opened([ordinary('timezone', '时区', 'string')])
  const zone = within(row('时区'))
  fireEvent.change(zone.getByRole('textbox', { name: '时区：填一个值' }), {
    target: { value: 'Asia/Tokyo' },
  })
  fireEvent.click(zone.getByRole('button', { name: '保存' }))
  const sent = await fake.next('set-setting')
  await settle()
  const press = zone.getByRole('button', { name: '保存' }) as HTMLButtonElement
  expect(press.getAttribute('aria-busy')).toBe('true')
  expect(row('时区').querySelectorAll(':disabled')).toHaveLength(0)
  fireEvent.click(press)
  await settle()
  expect(writes(fake)).toEqual([sent])
})

it('R-gate a gate no governance declaration interprets now is not drawn: no value; once one does it is the choice row', async () => {
  await opened([
    permission({
      own: 'auto',
      undeclared: true,
      effective: { kind: 'empty-bound' },
      editable: { kind: 'no', reason: 'not-a-source' },
    }),
    ordinary('timezone', '时区', 'string'),
  ])
  expect(screen.queryByRole('heading', { name: '调用权限' })).toBeNull()
  expect(document.body.textContent).not.toContain('allowedSet')
  expect(row('时区')).toBeTruthy()
  cleanup()
  await opened([permission()])
  expect(checked('调用权限')).toEqual(['询问'])
})

it('R-fixed a gate no one may set to 自动 says so while it asks, and says what 拒绝 means once refused', async () => {
  const two = permission().choices.filter(choice => choice.value !== 'auto')
  await opened([permission({ choices: two })])
  expect(segments('调用权限').map(button => button.textContent)).toEqual(['拒绝', '询问'])
  expect(within(row('调用权限')).getByText('每次先问你，不能改成自动。')).toBeTruthy()
  cleanup()
  await opened([
    permission({ choices: two, effective: { kind: 'value', value: 'deny', source: 'tenant' } }),
  ])
  expect(within(row('调用权限')).queryByText(/不能改成自动/u)).toBeNull()
  expect(within(row('调用权限')).getByText('不允许调用。')).toBeTruthy()
})

const enumOf = (values: readonly string[]) => ({
  kind: 'object',
  entries: [
    { key: 'type', value: text('string') },
    { key: 'enum', value: { kind: 'array', items: values.map(text) } },
  ],
})

it('R-pick four choices or fewer are segments, more are a list; either way the meaning of the one in effect is under it', async () => {
  const five = ['mon', 'tue', 'wed', 'thu', 'fri']
  await opened([
    permission(),
    ordinary('season', '哪一季', 'string', {
      valueSchema: enumOf(['spring', 'summer', 'autumn', 'winter']),
    }),
    ordinary('day', '哪一天', 'string', {
      valueSchema: enumOf(five),
      enumLabels: five.map((value, at) => ({
        value: text(value),
        title: `第 ${String(at + 1)} 天`,
        description: `${value} 那一天。`,
      })),
      effective: { value: { kind: 'set', value: text('wed') }, source: 'default' },
    }),
  ])
  expect(segments('调用权限').map(button => button.textContent)).toEqual(['拒绝', '询问', '自动'])
  const asked = permission().choices.find(choice => choice.value === 'ask')
  expect(within(row('调用权限')).getByText(asked!.description!)).toBeTruthy()
  const denied = permission().choices.find(choice => choice.value === 'deny')
  fireEvent.keyDown(window, { key: 'Tab' })
  await act(async () => segment('调用权限', '拒绝').focus())
  expect((await screen.findByRole('tooltip')).textContent).toBe(denied!.description)
  expect(segments('哪一季').map(button => button.textContent)).toEqual([
    'spring',
    'summer',
    'autumn',
    'winter',
  ])
  expect(segments('哪一天')).toEqual([])
  const list = within(row('哪一天')).getByRole('combobox', { name: '哪一天：挑一档' })
  expect(list.textContent).toBe('第 3 天')
  expect(within(row('哪一天')).getByText('wed 那一天。')).toBeTruthy()
  expect(within(row('哪一天')).queryByText('mon 那一天。')).toBeNull()
})

it('edits an ordinary object as JSON, refuses malformed input, and sends the parsed value', async () => {
  const oldValue = { kind: 'object', entries: [{ key: 'type', value: text('auto') }] } as const
  const drawer: RenderDrawer = {
    drawnAt: (_point, _key, _subject, generic, frame) => {
      const node = generic()
      return frame === undefined ? node : frame(node)
    },
  }
  const fake = await opened(
    [
      ordinary('options', '原生选项', 'object', {
        own: { kind: 'set', value: oldValue },
        effective: { value: { kind: 'set', value: oldValue }, source: 'tenant' },
      }),
    ],
    drawer,
  )
  const controls = within(row('原生选项'))
  const input = controls.getByRole('textbox', { name: '原生选项：JSON' })
  expect((input as HTMLTextAreaElement).value).toBe('{"type":"auto"}')
  fireEvent.change(input, { target: { value: '{"type":' } })
  expect(controls.getByRole('button', { name: '保存' }).hasAttribute('disabled')).toBe(true)
  expect(writes(fake)).toHaveLength(0)
  fireEvent.change(input, { target: { value: '{"type":"neural"}' } })
  fireEvent.click(controls.getByRole('button', { name: '保存' }))
  const sent = await fake.next('set-setting')
  expect(sent.body).toMatchObject({
    value: {
      kind: 'ordinary',
      value: { kind: 'object', entries: [{ key: 'type', value: text('neural') }] },
    },
  })
})

it('edits ordinary array settings without changing scalar or secret controls', async () => {
  const fake = await opened([ordinary('domains', '域名', 'array')])
  const controls = within(row('域名'))
  const input = controls.getByRole('textbox', { name: '域名：JSON' })
  fireEvent.change(input, { target: { value: '{}' } })
  expect(controls.getByRole('button', { name: '保存' }).hasAttribute('disabled')).toBe(true)
  fireEvent.change(input, { target: { value: '["example.com"]' } })
  fireEvent.click(controls.getByRole('button', { name: '保存' }))
  expect((await fake.next('set-setting')).body).toMatchObject({
    value: { kind: 'ordinary', value: { kind: 'array', items: [text('example.com')] } },
  })
})

it('R20 a targeted permission lists each target with its pick, and withdraws one target at a time', async () => {
  const site = 'https://example.com'
  const fake = await opened([
    permission({
      targets: [
        { target: site, pick: 'auto' },
        { target: 'https://other.test', pick: 'deny' },
      ],
    }),
  ])
  const listed = within(within(row('调用权限')).getByLabelText('逐个目标的设定'))
  expect(listed.getByText(site)).toBeTruthy()
  expect(listed.getByText('自动')).toBeTruthy()
  expect(listed.getByText('拒绝')).toBeTruthy()
  fireEvent.click(listed.getByRole('button', { name: `撤回 ${site}` }))
  const clear = await fake.next('clear-setting')
  expect(clear.body).toMatchObject({ item: 'call-permission', expectedRevision: '1', target: site })
})

it('R21 a permission without targets shows no list of targets', async () => {
  await opened([permission()])
  expect(within(row('调用权限')).queryByLabelText('逐个目标的设定')).toBeNull()
})

it('R22 a permission names the agents the person let through for it, each with its target, and says nothing where there is none', async () => {
  await opened([permission({ unasked: [{ by: 'packer' }, { by: 'tidy', target: 'git push' }] })])
  expect(row('调用权限').textContent).toContain(
    '这些 agent 做这件事不问你：packer、tidy（git push）',
  )
  cleanup()
  await opened([permission()])
  expect(row('调用权限').textContent).not.toContain('不问你')
})

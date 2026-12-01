// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import type { SettingView } from '@omne-harness/assets-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import type { KeyRender, RenderDrawer } from '@omne-harness/shell-contract'
import { SettingsPage } from '../src/index.ts'
import { assetsControl, type AssetsControlSubject } from '../src/model/points.ts'
import { ControlDrawContext } from '../src/view/control-draw.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'

const TENANT_TEXT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const TENANT = readTenantText(TENANT_TEXT)
const INDEPENDENT = { kind: 'independent' }

beforeAll(stubAnimation)

afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const text = (value: string) => ({ kind: 'string', value }) as const
const schema = (entries: Record<string, unknown>) => ({
  kind: 'object',
  entries: Object.entries(entries).map(([key, value]) => ({ key, value })),
})

const CALENDAR = { kind: 'independent', providerId: 'calendar', definitionId: 'environment' }
const SCHEDULE = { kind: 'independent', providerId: 'schedule', definitionId: 'agent-authoring' }
const CALENDAR_GROUP = { id: 'calendar', title: '日历与时区', description: '日期问题用的日历。' }
const SCHEDULE_GROUP = {
  id: 'authoring',
  title: 'agent 管理日程',
  description: 'agent 能怎样改日程。',
}

function ordinary(
  owner: typeof CALENDAR,
  group: typeof CALENDAR_GROUP,
  item: string,
  title: string,
  valueSchema: unknown,
  own: unknown = { kind: 'unset' },
): SettingView {
  return {
    kind: 'ordinary',
    owner,
    item,
    revision: '3',
    declaration: {
      title,
      purpose: `${title}的用途。`,
      appliesAt: '下一次读取起生效。',
      clearEffect: '这一层不再提供这个值。',
      group,
    },
    valueSchema,
    default: { kind: 'unset' },
    own,
    effective: { value: { kind: 'unset' }, source: null },
    lockedBy: null,
    editable: { kind: 'yes' },
  } as SettingView
}

const TIMEZONE = ordinary(
  CALENDAR,
  CALENDAR_GROUP,
  'timezone',
  '时区',
  schema({ type: text('string') }),
)
const WHICH = ordinary(
  CALENDAR,
  CALENDAR_GROUP,
  'calendar',
  '生效的日历',
  schema({ type: text('string'), enum: { kind: 'array', items: [text('cn'), text('iso')] } }),
  { kind: 'set', value: text('cn') },
)
const MODE = ordinary(
  SCHEDULE,
  SCHEDULE_GROUP,
  'mode',
  '管理方式',
  schema({ enum: { kind: 'array', items: [text('auto'), text('draft')] } }),
)

async function opened(
  items: readonly SettingView[] = [TIMEZONE, WHICH, MODE],
): Promise<FakeClient> {
  const fake = createFakeClient()
  render(<SettingsPage client={fake.client} tenant={TENANT_TEXT} newId={() => 'op-1'} />)
  const list = await fake.next('list-settings')
  expect(list.body).toEqual({ tenant: TENANT, scope: INDEPENDENT, after: null, limit: 100 })
  list.answer({ outcome: 'succeeded', body: { items, next: null, completeness: 'complete' } })
  await settle()
  return fake
}

const block = (title: string) => screen.getByRole('region', { name: title })
const row = (title: string) => screen.getByRole('heading', { name: title }).closest('li')!
const labels = (title: string) =>
  [...row(title).querySelectorAll('[data-segment]')].map(button => button.textContent)

it('只要独立设置，按归属与分组分块：块的标题与说明取分组的', async () => {
  await opened()
  const calendar = within(block('日历与时区'))
  expect(calendar.getByText('日期问题用的日历。')).toBeTruthy()
  expect(
    calendar.getAllByRole('heading', { level: 4 }).map(heading => heading.textContent),
  ).toEqual(['时区', '生效的日历'])
  const schedule = within(block('agent 管理日程'))
  expect(
    schedule.getAllByRole('heading', { level: 4 }).map(heading => heading.textContent),
  ).toEqual(['管理方式'])
})

it('枚举的点一档就写：写的是独立归属的这一项，值是挑的那个字符串', async () => {
  const fake = await opened()
  const which = within(row('生效的日历'))
  expect(labels('生效的日历')).toEqual(['cn', 'iso'])
  expect(which.queryByRole('button', { name: '设置' })).toBeNull()
  fireEvent.click(which.getByRole('button', { name: 'iso' }))
  const write = await fake.next('set-setting')
  expect(write.body).toEqual({
    tenant: TENANT,
    owner: CALENDAR,
    item: 'calendar',
    operation: 'op-1',
    expectedRevision: '3',
    value: { kind: 'ordinary', value: text('iso') },
  })
})

it('枚举的选项写声明给的名字与一句说明，值仍是原值；数写声明给的单位', async () => {
  const labelled = {
    ...WHICH,
    enumLabels: [
      { value: text('cn'), title: '中国法定节假日', description: '按国务院发布的放假安排。' },
      { value: text('iso'), title: '只看周末', description: '周六周日休息。' },
    ],
  } as SettingView
  const wait = {
    ...ordinary(CALENDAR, CALENDAR_GROUP, 'wait', '等多久', schema({ type: text('integer') })),
    unit: '分钟',
  } as SettingView
  await opened([TIMEZONE, labelled, wait])
  const which = within(row('生效的日历'))
  expect(labels('生效的日历')).toEqual(['中国法定节假日', '只看周末'])
  expect(which.queryByText('按国务院发布的放假安排。')).toBeNull()
  fireEvent.click(which.getByRole('button', { name: '只看周末' }))
  await settle()
  expect(which.getByText('周六周日休息。')).toBeTruthy()
  expect(which.queryByText('按国务院发布的放假安排。')).toBeNull()
  expect(which.queryByText('cn')).toBeNull()
  expect(within(row('等多久')).getByText('分钟')).toBeTruthy()
})

it('文本的填好再点「设置」：值是填的文本；没填时不能交', async () => {
  const fake = await opened()
  const timezone = within(row('时区'))
  const set = timezone.getByRole('button', { name: '设置' }) as HTMLButtonElement
  expect(set.disabled).toBe(true)
  fireEvent.change(timezone.getByRole('textbox', { name: '时区：填一个值' }), {
    target: { value: 'Asia/Shanghai' },
  })
  fireEvent.click(set)
  const write = await fake.next('set-setting')
  expect(write.body).toMatchObject({
    owner: CALENDAR,
    item: 'timezone',
    value: { kind: 'ordinary', value: text('Asia/Shanghai') },
  })
})

const flag = (own: { kind: 'unset' } | { kind: 'set'; value: unknown }) => {
  const view = ordinary(
    CALENDAR,
    CALENDAR_GROUP,
    'strict',
    '严格模式',
    schema({ type: text('boolean') }),
    own,
  )
  return own.kind === 'set'
    ? ({ ...view, effective: { value: own, source: 'tenant' } } as SettingView)
    : view
}

it('布尔的拨一下就写：值是拨到的那一边，没有「设置」', async () => {
  const fake = await opened([flag({ kind: 'unset' })])
  const strict = within(row('严格模式'))
  const toggle = strict.getByRole('switch', { name: '严格模式：开或关' })
  expect(strict.queryByRole('button', { name: '设置' })).toBeNull()
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(toggle)
  const write = await fake.next('set-setting')
  expect(write.body).toMatchObject({
    owner: CALENDAR,
    item: 'strict',
    value: { kind: 'ordinary', value: { kind: 'boolean', value: true } },
  })
})

it('布尔的这一层已经设成开：开关是开的，拨回关就写关', async () => {
  const fake = await opened([flag({ kind: 'set', value: { kind: 'boolean', value: true } })])
  const strict = within(row('严格模式'))
  const toggle = strict.getByRole('switch', { name: '严格模式：开或关' })
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(toggle)
  const write = await fake.next('set-setting')
  expect(write.body).toMatchObject({
    value: { kind: 'ordinary', value: { kind: 'boolean', value: false } },
  })
})

it('读不了时一句话与「重试」，重试从头再读；没有一项时一句话', async () => {
  const fake = createFakeClient()
  render(<SettingsPage client={fake.client} tenant={TENANT_TEXT} />)
  ;(await fake.next('list-settings')).answer({ outcome: 'unavailable' })
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  const again = await fake.next('list-settings')
  expect(again.body).toMatchObject({ scope: INDEPENDENT, after: null })
  again.answer({ outcome: 'succeeded', body: { items: [], next: null, completeness: 'complete' } })
  await settle()
  expect(screen.getByText('不属于资产的设置会按组列在这里。')).toBeTruthy()
})

it('P0 the settings page, its groups and its rows carry their parts', async () => {
  await opened()
  const on = (name: string) => document.querySelectorAll(`[data-omne-part="${name}"]`)
  expect(on('assets.settings-page')[0]?.classList.contains('assets-settings')).toBe(true)
  expect(on('assets.settings-page.group')).toHaveLength(2)
  expect([...on('assets.settings-page.group')].map(group => group.className)).toEqual([
    'omne-section',
    'omne-section',
  ])
  expect(on('assets.setting')[0]?.tagName).toBe('LI')
  expect(on('assets.setting.control')[0]?.classList.contains('assets-setting-control')).toBe(true)
})

const TINT = ordinary(
  CALENDAR,
  CALENDAR_GROUP,
  'tint',
  '主色',
  schema({ type: text('string'), format: text('color') }),
  { kind: 'set', value: text('#111111') },
)

/** A shell that draws what is put on a key, and the generic drawing when nothing is or it throws. */
function drawerOf(
  drawings: Readonly<Record<string, KeyRender<AssetsControlSubject>>>,
): RenderDrawer {
  return {
    drawnAt: (point, key, subject, generic, frame = drawn => drawn) => {
      const render = point === assetsControl.name ? drawings[key] : undefined
      if (render === undefined) return generic()
      try {
        return frame(
          render({ scope: TENANT_TEXT, subject: subject as AssetsControlSubject, generic }),
        )
      } catch {
        return generic()
      }
    },
  }
}

async function openedWith(
  drawings: Readonly<Record<string, KeyRender<AssetsControlSubject>>>,
  items: readonly SettingView[],
): Promise<FakeClient> {
  const fake = createFakeClient()
  render(
    <ControlDrawContext.Provider value={drawerOf(drawings)}>
      <SettingsPage client={fake.client} tenant={TENANT_TEXT} newId={() => 'op-1'} />
    </ControlDrawContext.Provider>,
  )
  const list = await fake.next('list-settings')
  list.answer({ outcome: 'succeeded', body: { items, next: null, completeness: 'complete' } })
  await settle()
  return fake
}

const controlsOf = (title: string) =>
  row(title)
    .querySelector('.assets-setting-control')!
    .innerHTML.replace(/ (id|aria-controls)="[^"]*"/g, '')

it('放了一个新种类的控件：带这个种类的设置项用它，收到标题、声明、这一层的值；别的设置项照旧', async () => {
  await openedWith({}, [TIMEZONE, WHICH, MODE])
  const plain = ['时区', '生效的日历', '管理方式'].map(controlsOf)
  cleanup()
  const seen: unknown[] = []
  await openedWith(
    {
      color: ({ subject }) => {
        seen.push([subject.title, subject.schema, subject.value, subject.disabled])
        return <button type="button">取色</button>
      },
    },
    [TIMEZONE, WHICH, MODE, TINT],
  )
  expect(['时区', '生效的日历', '管理方式'].map(controlsOf)).toEqual(plain)
  const tint = within(row('主色'))
  expect(tint.getByRole('button', { name: '取色' })).toBeTruthy()
  expect(tint.queryByRole('textbox')).toBeNull()
  expect(seen.at(-1)).toEqual([
    '主色',
    TINT.kind === 'ordinary' && TINT.valueSchema,
    text('#111111'),
    false,
  ])
})

it('新种类的控件改了值再点「设置」：写的是它给的值；没改时不能交；⋯ 还在', async () => {
  const fake = await openedWith(
    {
      color: ({ subject }) => (
        <button type="button" onClick={() => subject.change(text('#0a7a4a'))}>
          取色
        </button>
      ),
    },
    [TINT],
  )
  const tint = within(row('主色'))
  const set = tint.getByRole('button', { name: '设置' }) as HTMLButtonElement
  expect(set.disabled).toBe(true)
  expect((tint.getByRole('button', { name: '更多' }) as HTMLButtonElement).disabled).toBe(false)
  fireEvent.click(tint.getByRole('button', { name: '取色' }))
  expect(set.disabled).toBe(false)
  fireEvent.click(set)
  const write = await fake.next('set-setting')
  expect(write.body).toMatchObject({
    owner: CALENDAR,
    item: 'tint',
    value: { kind: 'ordinary', value: text('#0a7a4a') },
  })
})

it('放给布尔的控件拨了就写，旁边没有「设置」；在途时它收到的是拨到的那一边', async () => {
  const seen: unknown[] = []
  const fake = await openedWith(
    {
      boolean: ({ subject }) => {
        seen.push([subject.value, subject.disabled])
        return (
          <button type="button" onClick={() => subject.change({ kind: 'boolean', value: true })}>
            拨
          </button>
        )
      },
    },
    [flag({ kind: 'unset' })],
  )
  const strict = within(row('严格模式'))
  expect(strict.queryByRole('button', { name: '设置' })).toBeNull()
  fireEvent.click(strict.getByRole('button', { name: '拨' }))
  const write = await fake.next('set-setting')
  expect(write.body).toMatchObject({
    item: 'strict',
    value: { kind: 'ordinary', value: { kind: 'boolean', value: true } },
  })
  expect(seen.at(-1)).toEqual([{ kind: 'boolean', value: true }, true])
})

it('没有放控件的种类、放的控件抛出，都画自带的：有格式的文本仍是输入框', async () => {
  await openedWith({}, [TINT])
  expect(within(row('主色')).getByRole('textbox', { name: '主色：填一个值' })).toBeTruthy()
  cleanup()
  await openedWith(
    {
      color: () => {
        throw new Error('this control is broken')
      },
    },
    [TINT],
  )
  expect(within(row('主色')).getByRole('textbox', { name: '主色：填一个值' })).toBeTruthy()
})

it('给已有的种类放控件，这个种类的设置项都换成它', async () => {
  await openedWith({ enum: () => <span>自己的单选</span> }, [WHICH, MODE, TIMEZONE])
  expect(labels('生效的日历')).toEqual([])
  expect(within(row('管理方式')).getByText('自己的单选')).toBeTruthy()
  expect(within(row('时区')).getByRole('textbox')).toBeTruthy()
})

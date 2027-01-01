// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { LineDriver } from '../src/model/line-driver.ts'
import { afterOpening, becameOf, leadOf, sharesOf, underOf, whereOf } from '../src/model/words.ts'
import { LongRunPanel } from '../src/view/panel.tsx'
import { askOf, EMPTY, fakeClient, LINE, read, SESSION, TENANT, turns } from './fixtures/client.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'

beforeAll(stubAnimation)
afterEach(cleanup)

async function shown(line: Parameters<typeof fakeClient>[0] = LINE) {
  const fake = fakeClient(line)
  const driver = new LineDriver({ client: fake.client, tenant: TENANT, session: SESSION })
  const view = render(<LongRunPanel driver={driver} asks={<p>那张卡</p>} />)
  await act(turns)
  return { ...fake, view }
}
const part = (name: string) => within(screen.getByRole('region', { name }))

it('says how much is left and in whose hands, and lists each with where it stands', async () => {
  await shown()
  expect(screen.getByText('还差 2 件')).toBeDefined()
  expect(screen.getByText('1 件等你定，1 件它在办，1 句话还没安排')).toBeDefined()
  expect(part('等你定').getByText('那张卡')).toBeDefined()
  expect(part('还差的').getByText('接下来：先压图片')).toBeDefined()
  expect(part('还差的').getByText('问你：短信还是邮箱？')).toBeDefined()
  expect(part('办到了').getByText('看到：写了两行')).toBeDefined()
  expect(part('办到了').getByText('再看一次：打开 CHANGELOG')).toBeDefined()
  expect(part('它说办到了，但没法再核').getByText('看着舒服')).toBeDefined()
  expect(part('刚收到，还没安排').getByText('图标再大一点')).toBeDefined()
})

it('lists apart what is to be kept to throughout, and counts none of it as left', async () => {
  const rules = [{ id: 'R9', says: '每单留一句话', was: null }]
  await shown({ ...EMPTY, rules })
  expect(screen.getByText('眼下没有要办的')).toBeDefined()
  expect(part('一直要守的').getByText('每单留一句话')).toBeDefined()
  expect(screen.queryByRole('region', { name: '还差的' })).toBeNull()
  const word = { id: 'W1', says: '每单都留一句', opening: false }
  const became = { asks: ['R9'], note: null }
  expect(becameOf({ ...word, became }, { asks: [], rules })).toEqual(['一直守着：每单留一句话'])
})

it('shows what the agent reads to the letter, and says how much had no room', async () => {
  await shown()
  fireEvent.click(screen.getByRole('button', { name: 'agent 换一段接手时，读到的原文' }))
  expect(screen.getByText('R1 首页一秒内打开 | next: 先压图片')).toBeDefined()
  expect(screen.getByText(/一字不改.*还有 2 条放不下/u)).toBeDefined()
})

it('reads the words when that part is opened, each with what became of it', async () => {
  const { script, calls } = await shown()
  const said = [
    { id: 'W3', says: '图标再大一点', opening: false, became: null },
    {
      id: 'W2',
      says: '还要登录',
      opening: false,
      became: { asks: ['R2', 'R9'], note: '改了说明' },
    },
    { id: 'W1', says: null, opening: true, became: { asks: ['R1'], note: null } },
  ]
  script.said = { outcome: 'succeeded', body: { said, before: null } }
  expect(calls.some(([name]) => name === 'list-said')).toBe(false)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '你说过的话，3 句，各成了什么' }))
    await turns()
  })
  expect(screen.getByText('刚收到，还没安排', { selector: 'ol p' })).toBeDefined()
  for (const landed of ['等你定：登录怎么做', 'R9 后来不要了', '改了说明'])
    expect(screen.getByText(landed)).toBeDefined()
  expect(screen.getByText('开长程之前说的')).toBeDefined()
  expect(screen.queryByRole('button', { name: '更早的' })).toBeNull()
})

it('before anything was asked it says what it is for', async () => {
  await shown(EMPTY)
  expect(screen.getByText('你说的每件事，都会记到这里。')).toBeDefined()
  expect(screen.queryByText('还没有要办的事')).toBeNull()
})

it('that cannot be read says so, and never that there is nothing', async () => {
  const { script, streams } = await shown()
  script.read = { outcome: 'basis-unavailable' }
  await act(async () => {
    streams[0]!.push()
    await turns()
  })
  expect(screen.getByText('现在读不到最新的。下面是上次读到的。')).toBeDefined()
  expect(screen.getByText('还差 2 件')).toBeDefined()
  script.read = read(LINE)
  await act(async () => {
    streams[0]!.push()
    await turns()
  })
  expect(screen.queryByText('现在读不到最新的。下面是上次读到的。')).toBeNull()
})

it('tells each standing in the words of a person', () => {
  const at = '2027-01-31T08:00:00Z'
  expect(whereOf(askOf(1, { with: 'time', waits: at }))).toBe('在等')
  expect(underOf(askOf(1, { with: 'time', waits: at }))[0]).toMatch(/^等到 2027年1月31日/u)
  expect(underOf(askOf(1, { with: 'time', waits: 'soon' }))).toEqual(['等到 soon'])
  expect(underOf(askOf(1, { with: 'event', waits: '定稿', was: '快一点' }))).toEqual([
    '等：定稿',
    '原来说的是：快一点',
  ])
  const back = (by: 'person' | 'answered' | 'closed' | 'others' | 'self' | 'time') =>
    underOf(askOf(1, { back: { by, why: 'why it is back' } }))[0]
  expect(back('person')).toBe('你说：why it is back')
  for (const by of ['answered', 'closed', 'others', 'self', 'time'] as const)
    expect(back(by)).not.toMatch(/[a-z]/u)
  expect(sharesOf(EMPTY)).toBe('')
  const noted = { id: 'W1', says: '谢谢', opening: false, became: { asks: [], note: '不用做什么' } }
  expect(becameOf(noted, { asks: [] })).toEqual(['不用做什么'])
  expect(leadOf({ asks: [], items: LINE.items })).toBe('刚开，等它来安排')
  expect(leadOf({ asks: [LINE.asks[2]!], items: [] })).toBe('要办的都办到了')
})

it('says after opening only what the person would not expect', () => {
  expect(afterOpening({ kind: 'opened', handoffs: 'lifted' })).toBeNull()
  expect(afterOpening({ kind: 'opened', handoffs: 'locked' })?.body).toContain('组织锁住了')
  expect(afterOpening({ kind: 'opened', handoffs: 'unknown' })?.title).toContain('长程开了')
  for (const kind of ['archived', 'not-a-conversation', 'denied', 'not-sent'] as const)
    expect(afterOpening({ kind })?.title).toBe('长程没有开成')
  expect(afterOpening({ kind: 'unknown' })?.title).toBe('不知道长程开了没有')
})

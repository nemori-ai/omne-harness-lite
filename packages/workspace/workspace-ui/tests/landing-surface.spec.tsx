// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { crewBeside, crewWorld, idle, SHOP } from './fixtures/crew-beside.tsx'
import { tenant } from './fixtures/fake-files.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { stubSight } from './fixtures/in-sight.ts'

beforeEach(() => {
  stubAnimation()
  stubSight()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const row = (name: string) =>
  [...document.querySelectorAll('.workspace-landing-face')].find(each =>
    each.textContent?.startsWith(name),
  )!
const files = () => [...document.querySelectorAll('pre[data-file]')]
const press = async (element: Element) => {
  fireEvent.click(element)
  await idle()
}

async function opened(name: string, beside: Awaited<ReturnType<typeof crewBeside>>) {
  await press(row(name))
  const surface = beside.shown.at(-1)!
  render(<div data-testid="preview">{surface.draw()}</div>)
  await idle()
  return surface
}

it('a press on one opens what it brought: its files, and of each only its own before and after', async () => {
  const beside = await crewBeside()
  await beside.through('tax-landed')
  const surface = await opened('运费', beside)
  expect([surface.title, surface.origin]).toEqual(['运费', '这一次合进来的改动'])
  expect(screen.getByTestId('preview').textContent).toContain('2 个文件，验过 npm test')
  expect(screen.getByTestId('preview').textContent).toContain('运费按折后的钱算。')
  expect(files()).toHaveLength(1)
  const [before = '', after = ''] = files()[0]!.textContent!.split(' ⇒ ')
  expect(before).toContain('return Math.max(0, sum - off)')
  expect(after).toContain('return paid + shipping(paid)')
  expect(after).not.toContain('tax(paid)')
  await press(screen.getByRole('button', { name: /^shipping\.ts/u }))
  expect(files()[1]!.textContent).toMatch(/^没有 ⇒ export const shipping/u)
})

it('the same landing is the same tab, another one is another, and none is that of the file', async () => {
  const beside = await crewBeside()
  await beside.through('tax-landed')
  await press(row('运费'))
  await press(row('运费'))
  await press(row('税'))
  const [one, again, other] = beside.shown.map(({ identity }) => identity)
  expect(again).toBe(one)
  expect(other).not.toBe(one)
  expect(one).not.toContain('cart.ts')
})

it('pointed at in a message it opens again in the same tab, and says when it cannot', async () => {
  const beside = await crewBeside()
  await beside.through('coupon-landed')
  await press(row('优惠券'))
  const { coupon: landing } = beside.crew.landings
  const at = { tenant, workspace: SHOP.workspace }
  expect(await beside.changed.openNamed({ at, landing })).toBe('opened')
  const [pressed, named] = beside.shown
  expect([named?.identity, named?.title]).toEqual([pressed?.identity, '优惠券'])
  expect(await beside.changed.openNamed({ at, landing: 'lnd_none' })).toBe('cannot')
  const left = await crewBeside({ isLeft: true, world: crewWorld() })
  await left.through('coupon-landed')
  const there = { at, landing: left.crew.landings.coupon }
  expect(await left.changed.openNamed(there)).toBe('cannot')
})

it('no session is open where it could stand: the row says so', async () => {
  const beside = await crewBeside({ isLeft: true })
  await beside.through('coupon-landed')
  await press(row('优惠券'))
  expect(screen.getByText('现在没有打开的会话，看不了')).toBeTruthy()
})

it('one that an agent took out by a change of its own leads to that change', async () => {
  const beside = await crewBeside()
  await beside.through('tax-landed')
  const { shipping, tax } = beside.crew.landings
  beside.fake.stand(shipping, {
    kind: 'entangled',
    toward: 'out',
    with: [],
    places: [],
    moved: { count: 0, first: [] },
    sorting: { kind: 'sorted', session: 'ses_1', atMs: 1, landing: tax },
  })
  await idle()
  await press(screen.getByRole('button', { name: '看 agent 改了什么' }))
  expect(beside.shown.at(-1)?.title).toBe('税')
})

it('what could not be read says why and is read when asked again; what was cleared says that', async () => {
  const beside = await crewBeside()
  await beside.through('coupon-landed')
  beside.fake.answers('read-landing', { outcome: 'unavailable' })
  await opened('优惠券', beside)
  expect(screen.getByText(/现在读不到这一次的改动：连不上服务/u)).toBeTruthy()
  beside.fake.answers('read-landed-file', { outcome: 'not-found', body: { what: 'contents' } })
  await press(screen.getByRole('button', { name: '再读一次' }))
  expect(screen.getByText(/那时的内容过了保留期，已经清掉了/u)).toBeTruthy()
  await press(screen.getByRole('button', { name: '再读一次' }))
  expect(files()).toHaveLength(1)
})

it('it has no place to stand after all: the row says so', async () => {
  const beside = await crewBeside({ isLeft: 'late' })
  await beside.through('coupon-landed')
  await press(row('优惠券'))
  expect(screen.getByText('现在没有打开的会话，看不了')).toBeTruthy()
})

it('of more files than are listed it says how many are not', async () => {
  const beside = await crewBeside()
  await beside.through('coupon-landed')
  const { body } = (await beside.fake.calls['read-landing']({
    ...SHOP,
    landing: beside.crew.landings.coupon,
  } as never)) as { body: object }
  beside.fake.answers('read-landing', {
    outcome: 'succeeded',
    body: { ...body, count: 9 },
  } as never)
  await opened('优惠券', beside)
  expect(screen.getByText('还有 7 个文件没有列出。')).toBeTruthy()
})

it('a long file is read part by part, all of it', async () => {
  const world = crewWorld()
  const id = world.fake.copy({ name: '长文件' })
  const long = 'x'.repeat(1_300_000)
  world.fake.land(id, { 'a.txt': [null, long] })
  const beside = await crewBeside({ world })
  await opened('长文件', beside)
  await idle(60)
  expect(files()[0]!.textContent).toBe(`没有 ⇒ ${long}`)
})

it('what its agent said of it is drawn as it was written, with no marks in sight', async () => {
  const world = crewWorld()
  const id = world.fake.copy({ name: '运费' })
  const about = '合到一起了。\n\n- **合计**：改了 `due`\n- 11 条全过'
  world.fake.land(id, { 'a.txt': [null, 'x'] }, { about })
  const beside = await crewBeside({ world })
  await opened('运费', beside)
  const said = screen.getByTestId('preview').querySelector('.workspace-landing-about')!
  expect(said.textContent).not.toMatch(/\*\*|`/u)
  expect([...said.querySelectorAll('li')].map(({ textContent }) => textContent?.trim())).toEqual([
    '合计：改了 due',
    '11 条全过',
  ])
})

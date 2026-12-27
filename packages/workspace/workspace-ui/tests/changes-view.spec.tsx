// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { crewBeside, crewWorld, idle, SHOP } from './fixtures/crew-beside.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { place } from './fixtures/fake-files.ts'
import { stubSight } from './fixtures/in-sight.ts'

let sight: ReturnType<typeof stubSight>
let clock = 0
beforeEach(() => {
  stubAnimation()
  sight = stubSight()
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const half = (name: string) => screen.getByRole('button', { name })
const isOn = (name: string) => half(name).getAttribute('aria-pressed') === 'true'
const tree = () => screen.queryByRole('tree')
const lanes = () =>
  within(screen.getByRole('list', { name: '从 shop 分出去的几路' }))
    .getAllByRole('listitem')
    .map(lane => {
      const said = lane.cloneNode(true) as HTMLElement
      said.querySelector('.sr-only')?.remove()
      return [...said.querySelectorAll('.omne-lane-name, .omne-lane-word, .omne-lane-say')]
        .map(each => each.textContent)
        .filter(text => text !== '')
        .join(' | ')
    })
const landings = () =>
  [...document.querySelectorAll('.workspace-landing')].map(row =>
    [...row.querySelectorAll('.workspace-landing-what, .workspace-landing-facts > :not(time)')]
      .map(each => each.textContent?.trim())
      .join(' | '),
  )
/** A person who presses once and looks what came of it. */
const press = async (name: string) => {
  clock += 1_000
  fireEvent.click(screen.getByRole('button', { name }))
  await idle()
}

it('no copy and nothing landed: there are only the files, and nothing to switch', async () => {
  await crewBeside()
  expect(tree()).not.toBeNull()
  expect(screen.queryByRole('button', { name: '全部' })).toBeNull()
})

it('an older service that knows no copies is not asked, and the files are there', async () => {
  const { fake, through } = await crewBeside({ isOld: true })
  await through('dispatched')
  expect(tree()).not.toBeNull()
  expect(screen.queryByRole('button', { name: '全部' })).toBeNull()
  expect(fake.asked).toEqual([])
})

it('the first copy the session sends out brings the changes on show by itself, with how many are not in yet', async () => {
  const { through } = await crewBeside()
  await through('dispatched')
  expect(isOn('改动 3')).toBe(true)
  expect(tree()).toBeNull()
  await through('coupon-landed')
  expect(isOn('改动 2')).toBe(true)
  await through('tax-landed')
  expect(isOn('改动')).toBe(true)
})

it('copies another session sent out are offered, and the files stay on show', async () => {
  const { through } = await crewBeside({ session: 'ses_other' })
  await through('dispatched')
  expect(isOn('全部')).toBe(true)
  expect(tree()).not.toBeNull()
  await press('改动 3')
  expect(lanes()).toHaveLength(3)
})

it('what a person chose in a session stays, also when they come back to it later', async () => {
  const kept = new Map<string, string>()
  const store = () => ({
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  })
  const { through } = await crewBeside({ store })
  await through('dispatched')
  await press('全部')
  await through('coupon-landed')
  expect(isOn('全部')).toBe(true)
  cleanup()
  const again = await crewBeside({ store })
  await again.through('dispatched')
  expect(isOn('全部')).toBe(true)
})

it('a person at work in the tree is not taken away from it: the changes come once they leave it', async () => {
  const { through } = await crewBeside()
  const field = screen.getByRole('combobox', { name: '按名字或内容找' })
  field.focus()
  await through('dispatched')
  expect(isOn('全部')).toBe(true)
  expect(document.activeElement).toBe(field)
  field.blur()
  await idle()
  expect(isOn('改动 3')).toBe(true)
})

it('each line tells its name, where it is, and the one thing it does now, in place', async () => {
  const { crew, through, says } = await crewBeside()
  await through('dispatched')
  const { coupon, shipping, tax } = crew.lines
  await says(coupon, '跑测试', '都过')
  await says(shipping, '改 cart.ts 第 9 行')
  const [first] = screen.getAllByText('优惠券')
  expect(lanes()).toEqual([
    '优惠券 | 在做 | 跑测试，都过',
    '运费 | 在做 | 改 cart.ts 第 9 行',
    '税 | 在做',
  ])
  await through('coupon-landed')
  expect(lanes()[0]).toBe('优惠券 | 合进来了 | 改了 cart.ts、coupon.ts')
  expect(screen.getAllByText('优惠券')[0]).toBe(first)
  await through('brought-along')
  expect(lanes().slice(1)).toEqual([
    '运费 | 在做 | cart.ts 第 3 行撞着优惠券，做完再理',
    '税 | 在做 | 优惠券改的 cart.ts 带进来了',
  ])
  await says(tax, '补 tax.ts 的用例')
  expect(lanes()[2]).toBe('税 | 在做 | 补 tax.ts 的用例')
})

it('a line sent back says why, and what it does about it', async () => {
  const { crew, through, says } = await crewBeside()
  await through('shipping-clashes')
  expect(lanes()[1]).toBe('运费 | 返工 | cart.ts 第 3 行和优惠券撞上了')
  await through('tax-fails')
  await says(crew.lines.tax, '改成按折后算')
  expect(lanes()[2]).toBe('税 | 返工 | 检查没过：31 条里 1 条没过改成按折后算')
})

it('what happened to a line is told in words too, in the order it happened', async () => {
  const { through } = await crewBeside()
  await through('shipping-landed')
  expect(document.querySelectorAll('.omne-lane .sr-only')[1]?.textContent).toBe(
    '从 shop 分出去；cart.ts 第 3 行撞着优惠券，做完再理；撞上了，退回去返工；合进来了',
  )
})

it('while a line clashes both sides are shown; once it is in, what they were made into, until the person goes', async () => {
  const { through } = await crewBeside()
  await through('shipping-clashes')
  const clash = () => document.querySelector('.workspace-clashes')?.textContent ?? null
  expect(clash()).toContain('运费撞着的地方')
  expect(clash()).toContain('src/cart.ts 第 3 行')
  expect(clash()).toContain('return Math.max(0, sum - off)')
  expect(clash()).toContain('return sum + shipping(sum)')
  await through('shipping-landed')
  expect(clash()).toContain('解成了这样')
  expect(clash()).toContain('return paid + shipping(paid)')
  await press('全部')
  await press('改动 1')
  expect(clash()).toBeNull()
})

it('a person who goes to another tab beside the session has left the clashes too', async () => {
  const { through } = await crewBeside()
  await through('shipping-clashes')
  await through('shipping-landed')
  expect(document.querySelector('.workspace-clashes')).not.toBeNull()
  sight.see(false)
  await idle()
  sight.see(true)
  await idle()
  expect(document.querySelector('.workspace-clashes')).toBeNull()
})

it('what landed stands with the latest first; one is taken out without a question and can be had again', async () => {
  const { fake, through } = await crewBeside()
  await through('tax-landed')
  expect(landings()).toEqual([
    '税 cart.ts、tax.ts | 验过 npm test',
    '运费 cart.ts、shipping.ts | 验过 npm test',
    '优惠券 cart.ts、coupon.ts | 验过 npm test',
  ])
  await press('退回「运费」')
  expect(landings()[1]).toBe('运费 cart.ts、shipping.ts | 退回了 | 验过 npm test')
  expect(document.querySelectorAll('.workspace-landing[data-out]')).toHaveLength(1)
  expect(lanes()[1]).toBe('运费 | 退回了')
  await press('再要回来「运费」')
  expect(landings()[1]).toBe('运费 cart.ts、shipping.ts | 验过 npm test')
  expect(fake.asked.filter(({ operation }) => operation.endsWith('do-landing'))).toHaveLength(2)
})

it('while it is taken out the row says so and whom it waits for, and a press does nothing', async () => {
  const world = crewWorld({ moves: 'held' })
  const { crew, fake, through } = await crewBeside({ world })
  await through('tax-landed')
  await press('退回「运费」')
  expect(landings()[1]).toContain('正在退回')
  await press('退回「运费」')
  expect(fake.asked.filter(({ operation }) => operation === 'undo-landing')).toHaveLength(1)
  fake.stand(crew.landings.shipping, {
    kind: 'going',
    toward: 'out',
    waitsFor: { kind: 'named', landing: 'lnd_x', name: '税' },
  })
  await idle()
  expect(landings()[1]).toContain('正在退回，等税写完')
})

it('one that hangs together with later changes says so; when nobody sorts it out a session can be opened for it', async () => {
  const { crew, fake, made, opened, through } = await crewBeside()
  await through('tax-landed')
  const { shipping, tax } = crew.landings
  const knot = { with: [{ kind: 'named', landing: tax, name: '税' }], places: [] } as const
  const moved = { count: 0, first: [] }
  fake.entangle(shipping, { ...knot, moved, sorting: { kind: 'nobody' } })
  await press('退回「运费」')
  expect(landings()[1]).toContain('和税的改动连着，还没有谁来理顺')
  await press('在一个会话里处理「运费」')
  expect(made).toEqual([
    expect.objectContaining({ workspace: SHOP.workspace, instance: SHOP.source }),
  ])
  expect(opened).toEqual([['ses_new', 'workspace.files']])
  expect(landings()[1]).toContain('和税的改动连着，正在理顺')
  expect(fake.standing(shipping)).toMatchObject({ sorting: { kind: 'asked', session: 'ses_new' } })
})

it('no session could be opened for it: the row says why, and it is not handed to anybody', async () => {
  const makes = { kind: 'not-made', reason: '这个目录现在用不了' } as const
  const { crew, fake, opened, through } = await crewBeside({ makes })
  await through('tax-landed')
  const moved = { count: 0, first: [] }
  fake.entangle(crew.landings.tax, { with: [], places: [], moved, sorting: { kind: 'nobody' } })
  await press('退回「税」')
  await press('在一个会话里处理「税」')
  expect(screen.getByText('没有交给会话处理：这个目录现在用不了')).toBeTruthy()
  expect(fake.asked.some(({ operation }) => operation === 'sort-out-landing')).toBe(false)
  expect(opened).toEqual([])
})

it('it could not be handed to the session made for it: the person stays, reads why, and asks again with the same', async () => {
  const { crew, fake, made, opened, through } = await crewBeside()
  await through('tax-landed')
  const moved = { count: 0, first: [] }
  fake.entangle(crew.landings.tax, { with: [], places: [], moved, sorting: { kind: 'nobody' } })
  await press('退回「税」')
  fake.answers('sort-out-landing', { outcome: 'basis-unavailable' })
  await press('在一个会话里处理「税」')
  expect(opened).toEqual([])
  expect(screen.getByText('没有交给会话处理：服务暂时不可用，稍后再试')).toBeTruthy()
  await press('在一个会话里处理「税」')
  expect([made.length, opened]).toEqual([1, [['ses_new', 'workspace.files']]])
})

it('pressed twice at once it is one session, and the button is busy from the press on', async () => {
  const { crew, fake, made, through } = await crewBeside()
  await through('tax-landed')
  const moved = { count: 0, first: [] }
  fake.entangle(crew.landings.tax, { with: [], places: [], moved, sorting: { kind: 'nobody' } })
  await press('退回「税」')
  const button = screen.getByRole('button', { name: '在一个会话里处理「税」' })
  clock += 1_000
  fireEvent.click(button)
  expect(button.getAttribute('aria-busy')).toBe('true')
  fireEvent.click(button)
  await idle()
  expect(made).toHaveLength(1)
})

it('two quick presses, or a key held down, take one out and do not ask it back; a press once it is out does', async () => {
  const { fake, through } = await crewBeside()
  await through('coupon-landed')
  const button = screen.getByRole('button', { name: '退回「优惠券」' })
  await press('退回「优惠券」')
  for (let time = 0; time < 3; time += 1) {
    clock += 400
    fireEvent.click(button)
    await idle()
  }
  expect(screen.getByRole('button', { name: '再要回来「优惠券」' })).toBe(button)
  const moves = () => fake.asked.filter(({ operation }) => operation.endsWith('do-landing')).length
  expect(moves()).toBe(1)
  await press('再要回来「优惠券」')
  expect(moves()).toBe(2)
})

it('it took a while to take one out: a press the moment it is out is taken', async () => {
  const world = crewWorld({ moves: 'held' })
  const { fake, through } = await crewBeside({ world })
  await through('coupon-landed')
  await press('退回「优惠券」')
  clock += 2_000
  fake.settle()
  await idle()
  fireEvent.click(screen.getByRole('button', { name: '再要回来「优惠券」' }))
  await idle()
  expect(fake.asked.some(({ operation }) => operation === 'redo-landing')).toBe(true)
})

it('while one is being taken out its button stays, busy, and the keys stay with it', async () => {
  const world = crewWorld({ moves: 'held' })
  const { fake, through } = await crewBeside({ world })
  await through('tax-landed')
  const button = screen.getByRole('button', { name: '退回「运费」' })
  button.focus()
  await press('退回「运费」')
  expect(landings()[1]).toContain('正在退回')
  expect([document.activeElement, button.getAttribute('aria-busy')]).toEqual([button, 'true'])
  fake.settle()
  await idle()
  expect(document.activeElement).toBe(button)
  expect([button.getAttribute('aria-label'), button.getAttribute('aria-busy')]).toEqual([
    '再要回来「运费」',
    null,
  ])
})

it('not known how the last press ended: pressed again it is asked after by the same name first', async () => {
  const { fake, through } = await crewBeside()
  await through('coupon-landed')
  fake.answers('undo-landing', { outcome: 'uncertain' })
  fake.answers('query-undo-landing', { outcome: 'uncertain' })
  fake.answers('query-undo-landing', { outcome: 'uncertain' })
  await press('退回「优惠券」')
  await press('退回「优惠券」')
  const asked = () =>
    fake.asked
      .filter(({ operation }) => operation.endsWith('undo-landing'))
      .map(({ operation, body }) => [operation, (body as { operation: string }).operation])
  expect(asked().map(([operation]) => operation)).toEqual([
    'undo-landing',
    'query-undo-landing',
    'query-undo-landing',
  ])
  expect(new Set(asked().map(([, name]) => name)).size).toBe(1)
  await press('退回「优惠券」')
  expect(asked().map(([operation]) => operation)).toEqual([
    'undo-landing',
    'query-undo-landing',
    'query-undo-landing',
    'query-undo-landing',
    'undo-landing',
  ])
  expect(landings()[0]).toContain('退回了')
})

it('out of sight nobody follows what the lines do', async () => {
  const { followed, through } = await crewBeside()
  await through('dispatched')
  expect(followed()).toHaveLength(3)
  sight.see(false)
  await idle()
  expect(followed()).toEqual([])
})

it('the person goes to another window from the files: that is not leaving them', async () => {
  const { through } = await crewBeside()
  const field = screen.getByRole('combobox', { name: '按名字或内容找' })
  field.focus()
  await through('dispatched')
  field.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
  await idle()
  expect(isOn('改动 3')).toBe(false)
  field.blur()
  await idle()
  expect(isOn('改动 3')).toBe(true)
})

it('no answer came to taking one out: it is asked whether it was done, never done twice', async () => {
  const { fake, through } = await crewBeside()
  await through('coupon-landed')
  fake.answers('undo-landing', { outcome: 'uncertain' })
  fake.answers('query-undo-landing', { outcome: 'uncertain' })
  await press('退回「优惠券」')
  expect(screen.getByText('不知道退回成没有')).toBeTruthy()
  expect(landings()[0]).not.toContain('退回了')
  await press('再确认一次')
  expect(screen.getByText('没有退回成。')).toBeTruthy()
  const operations = fake.asked
    .filter(({ operation }) => operation.includes('undo-landing'))
    .map(({ body }) => (body as { operation: string }).operation)
  expect(operations).toHaveLength(3)
  expect(new Set(operations).size).toBe(1)
})

it('the connection goes: what was read stays, with a word that it may be old, and it goes on by itself', async () => {
  const { fake, through } = await crewBeside()
  await through('coupon-landed')
  fake.offline(true)
  await idle()
  expect(screen.getByText(/看到的可能是旧的/u)).toBeTruthy()
  expect(lanes()).toHaveLength(3)
  expect(landings()).toHaveLength(1)
  await press('退回「优惠券」')
  expect(screen.getByText('没有退回：连不上服务')).toBeTruthy()
  await press('收掉')
  expect(screen.queryByText('没有退回：连不上服务')).toBeNull()
  fake.offline(false)
  fireEvent(window, new Event('focus'))
  await idle(120)
  expect(screen.queryByText(/看到的可能是旧的/u)).toBeNull()
})

it('nothing could be read at first while the changes were chosen: it says so, and not that there are none', async () => {
  const world = crewWorld()
  world.crew.through('dispatched')
  const kept = JSON.stringify([['ses_1', 'changes']])
  world.fake.offline(true)
  await crewBeside({ world, store: () => ({ getItem: () => kept, setItem: () => undefined }) })
  expect(screen.getByText('现在读不到有没有人在改：连不上服务。')).toBeTruthy()
})

it('of another participant only that somebody is there, the files and when are shown', async () => {
  const world = crewWorld()
  world.fake.copyOfAnother({ stage: 'checking' })
  world.fake.landingOfAnother({ 'src/pay.ts': ['a', 'b'] })
  await crewBeside({ world })
  await press('改动 1')
  expect(lanes()).toEqual(['另一位参与者 | 在验'])
  expect(landings()).toEqual(['另一位参与者 pay.ts | 验过'])
  expect(screen.queryByRole('button', { name: /退回/u })).toBeNull()
})

it('twelve lines: those not in yet are drawn first, the others are a count that opens', async () => {
  const world = crewWorld()
  const ids = Array.from({ length: 12 }, (_, at) => world.fake.copy({ name: `第 ${at + 1} 路` }))
  for (const id of ids.slice(0, 5)) world.fake.land(id, { 'a.ts': ['a', 'b'] })
  await crewBeside({ world })
  expect(lanes().map(lane => lane.split(' | ')[0])).toEqual(
    [5, 6, 7, 8, 9, 10, 11, 12].map(at => `第 ${at} 路`),
  )
  await press('另外 4 路合进来了')
  expect(lanes()).toHaveLength(12)
})

it('all closed: the lines are one line that counts them, and what landed is still there', async () => {
  const { crew, fake, through } = await crewBeside()
  await through('shipping-undone')
  for (const copy of fake.copies()) {
    if (copy.kind !== 'own' || copy.stage.kind !== 'done') continue
    const { landed } = copy.stage
    const keptUntilMs = fake.now() + 1_000_000
    fake.stage(copy.copy, { kind: 'closed', as: { why: 'all-landed' }, landed, keptUntilMs })
  }
  await idle()
  expect(document.querySelector('.workspace-lanes-over')?.textContent).toBe(
    '2 路合进来了，1 路退回了',
  )
  expect(landings()).toHaveLength(3)
  expect(crew.landings.tax).not.toBe('')
})

it('a line that ended without a change says so', async () => {
  const { crew, fake, through } = await crewBeside()
  await through('dispatched')
  fake.stage(crew.lines.tax, { kind: 'done', landed: null })
  await idle()
  expect(lanes()[2]).toBe('税 | 已结束 | 没有改动')
})

it('a session that works in a copy itself sees the lines of its source', async () => {
  const world = crewWorld()
  world.crew.through('dispatched')
  const instance = world.crew.lines.tax
  await crewBeside({
    world,
    session: `ses_${instance}`,
    places: [place({ workspace: SHOP.workspace, instance })],
  })
  await press('改动 3')
  expect(lanes()).toHaveLength(3)
})

it('what landed is read on at its end, and a change later reads no less of it', async () => {
  const world = crewWorld()
  const id = world.fake.copy({ name: '长跑' })
  for (let at = 0; at < 120; at += 1) world.fake.land(id, { 'a.ts': ['a', 'b'] })
  await crewBeside({ world })
  await idle(200)
  expect(landings()).toHaveLength(120)
  world.fake.land(id, { 'a.ts': ['a', 'b'] })
  await idle(100)
  expect(landings().length).toBeGreaterThanOrEqual(120)
})

it('nobody looks: nothing is watched and nobody is followed', async () => {
  const { fake, followed, through, view } = await crewBeside()
  await through('dispatched')
  expect(fake.observers()).toBe(1)
  expect(followed()).toHaveLength(3)
  sight.see(false)
  await idle()
  expect(fake.observers()).toBe(0)
  view.unmount()
  await idle()
  expect(followed()).toEqual([])
})

it('a session that works in a copy sees the others made of the same source, and none of another', async () => {
  const world = crewWorld()
  world.crew.through('dispatched')
  world.fake.copy({ name: '别处的', source: 'wsi_9' })
  const { shipping } = world.crew.lines
  await crewBeside({
    world,
    places: [place({ workspace: SHOP.workspace, instance: shipping })],
    session: `ses_${shipping}`,
  })
  await press('改动 3')
  expect(lanes().map(lane => lane.split(' | ')[0])).toEqual(['优惠券', '运费', '税'])
  expect(document.body.textContent).not.toContain('别处的')
})

it('what one was last asked and did not do is told, with why', async () => {
  const { crew, fake, through } = await crewBeside()
  await through('tax-landed')
  const untilMs = 9_000_000_000_000
  const why = { kind: 'under-way', what: 'rebase' } as const
  fake.stand(crew.landings.tax, { kind: 'in', untilMs, couldNot: { toward: 'out', atMs: 1, why } })
  fake.stand(crew.landings.coupon, {
    kind: 'out',
    atMs: 1,
    untilMs,
    couldNot: { toward: 'in', atMs: 2, why: { kind: 'unsupported', reason: 'kept-no-more' } },
  })
  await idle()
  expect(landings()[0]).toContain('上次没有退成：shop 正在变基')
  expect(landings()[2]).toContain('退回了；上次没有放回来：过了保留期，那时的内容已经清掉了')
})

it('in a session that works in a copy the source is called what it is called itself', async () => {
  const world = crewWorld()
  world.crew.through('dispatched')
  const { tax } = world.crew.lines
  const instances = [
    { instance: SHOP.source, address: '/work/shop' },
    { instance: tax, address: '/copies/tax-1', copyOf: SHOP.source },
  ]
  await crewBeside({
    world,
    describes: instances,
    session: 'ses_x',
    places: [place({ workspace: SHOP.workspace, instance: tax, name: 'tax-1' })],
  })
  await press('改动 3')
  expect(lanes()).toHaveLength(3)
})

it('where a line of another participant clashes only how many lines are told, and no empty frame stands for them', async () => {
  const { fake } = await crewBeside()
  const id = fake.copyOfAnother({ stage: 'rework' })
  const another = { kind: 'another-participant' } as const
  const clash = { how: 'same-lines', with: [another], inCopy: 'both' } as const
  fake.look(id, {
    places: [
      {
        ...clash,
        path: 'src/cart.ts',
        sides: { own: { line: 5, lines: [], more: 2 }, theirs: { line: 4, lines: [], more: 1 } },
      },
      {
        ...clash,
        path: 'src/tax.ts',
        sides: { own: { line: 1, lines: [], more: 0 }, theirs: { line: 1, lines: [], more: 3 } },
      },
      { ...clash, path: 'logo.png', how: 'whole-file', sides: null },
    ],
  })
  await idle()
  await press('改动 1')
  await idle()
  const clashes = document.querySelector('.workspace-clashes')!
  expect(clashes.querySelector('h4')?.textContent).toBe('另一位参与者撞着的地方')
  expect([...clashes.querySelectorAll('li')].map(each => each.textContent)).toEqual([
    'src/cart.ts 第 4 行两边改了同一处源里第 4 行起 1 行，它那一份里第 5 行起 2 行；写了什么这里看不到',
    'src/tax.ts 第 1 行两边改了同一处源里第 1 行起 3 行，它那一份里删掉了；写了什么这里看不到',
    'logo.png两边都换过，不能按行合，另一边是另一位参与者',
  ])
  expect(clashes.querySelector('.workspace-clash-sides')).toBeNull()
})

it('a landing can be pointed out to the agent by the name of its record, and not where nobody points', async () => {
  const none = await crewBeside()
  await none.through('coupon-landed')
  expect(screen.queryByRole('button', { name: '把「优惠券」指给 agent' })).toBeNull()
  cleanup()
  const pointed: unknown[] = []
  const pointing = { drag: 'x', point: (things: unknown) => (pointed.push(things), true as const) }
  const { through, crew } = await crewBeside({ pointing: { ...pointing, offer: () => () => {} } })
  await through('coupon-landed')
  await press('把「优惠券」指给 agent')
  expect(pointed).toEqual([
    [
      {
        source: 'workspace',
        identity: JSON.stringify(['landing', SHOP.workspace, crew.landings.coupon]),
        version: null,
        shown: '@优惠券',
        kind: '合入',
        icon: 'compare',
        name: '优惠券',
        within: 'shop',
      },
    ],
  ])
})

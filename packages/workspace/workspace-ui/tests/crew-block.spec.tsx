// @vitest-environment happy-dom
import type { ItemPutter } from '@omne-harness/shell-contract'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { crewKit, gatherCrew } from '../src/crew-kit.tsx'
import type { ToolCallTold } from '../src/ports.ts'
import { crewBeside, idle } from './fixtures/crew-beside.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { TENANT } from './fixtures/fake-files.ts'
import { stubSight } from './fixtures/in-sight.ts'

let sight: ReturnType<typeof stubSight>
beforeEach(() => {
  stubAnimation()
  sight = stubSight()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

type Item = Readonly<{
  gathers: (call: ToolCallTold) => boolean
  render: (given: object) => ReactNode
}>
const call = (name: string, given: Partial<ToolCallTold> = {}): ToolCallTold => ({
  session: 'ses_1',
  call: `ref_${name}`,
  callId: null,
  startedAtMs: 0,
  arguments: { command: 'dispatch', params: { isolated: true, name } },
  state: 'working',
  why: null,
  result: null,
  brief: null,
  gathered: null,
  ...given,
})

async function block(
  given: Parameters<typeof crewBeside>[0] = {},
  calls?: readonly ToolCallTold[],
) {
  const beside = await crewBeside(given)
  beside.view.unmount()
  let item: Item | undefined
  const shell: ItemPutter = {
    putItem: (_spot, put) => ((item = put as Item), () => undefined),
  }
  const opened: unknown[] = []
  const always = <T,>(value: T) => ({ get: () => value, subscribe: () => () => undefined })
  const kit = crewKit({
    ...beside.ports,
    changes: beside.changed,
    sideOpener: always({ open: (...asked: unknown[]) => void opened.push(asked) }),
    side: 'workspace.files',
  })
  gatherCrew(shell, { name: 'session.tool-call' }, kit)
  const gathered = calls ?? ['优惠券', '运费', '税'].map(name => call(name))
  const drawn = () => (
    <>
      {item!.render({
        scope: TENANT,
        subject: { ...gathered[0]!, gathered },
        generic: () => '一行',
      })}
    </>
  )
  const { unmount } = render(drawn())
  await idle()
  return { ...beside, item: item!, sides: opened, unmount }
}

const rows = () =>
  [...document.querySelectorAll('.workspace-crew-line')].map(row =>
    [
      ...row.querySelectorAll(
        '.list-reading-row-title, .list-reading-row-facts > span > span, .workspace-crew-still > span:first-child, .workspace-crew-still > span:nth-child(2) > span, [data-state-word]',
      ),
    ]
      .map(each => each.textContent)
      .join(' | '),
  )

it('a line each: its name, what it does now and where it is, all of it in place', async () => {
  const { crew, says, through } = await block()
  expect(rows()).toEqual([
    '优惠券 | 正在派出去 | 在做',
    '运费 | 正在派出去 | 在做',
    '税 | 正在派出去 | 在做',
  ])
  const [first] = document.querySelectorAll('.workspace-crew-line')
  await through('dispatched')
  await says(crew.lines.shipping, '改 cart.ts 第 9 行')
  expect(rows()).toEqual(['优惠券 | 在做', '运费 | 改 cart.ts 第 9 行 | 在做', '税 | 在做'])
  await through('shipping-clashes')
  expect(rows()).toEqual([
    '优惠券 | 改了 cart.ts、coupon.ts | 合进来了',
    '运费 | cart.ts 第 3 行和优惠券撞上了 | 返工',
    '税 | 优惠券改的 cart.ts 带进来了 | 在做',
  ])
  expect(document.querySelectorAll('.workspace-crew-line')[0]).toBe(first)
})

it('a press on a line opens the session it goes on in; another opens the changes beside this one', async () => {
  const { changed, crew, opened, sides, through } = await block()
  await through('dispatched')
  fireEvent.click(screen.getByRole('button', { name: /^运费/u }))
  expect(opened).toEqual([[`ses_${crew.lines.shipping}`, null]])
  changed.views.choose('ses_1', 'all')
  fireEvent.click(screen.getByRole('button', { name: '看「税」的改动' }))
  expect(sides).toEqual([['ses_1', 'workspace.files']])
  expect(changed.views.of('ses_1')).toBe('changes')
})

it('it cannot be read now: what was read stays and it says so, and nothing reads as stopped', async () => {
  const { fake, through } = await block()
  await through('shipping-clashes')
  const before = rows()
  fake.offline(true)
  await idle()
  expect(rows()).toEqual(before)
  expect(screen.getByText('现在读不到各到哪了，上面是上一次读到的。')).toBeTruthy()
})

it('its copies are long gone: the call tells how it ended', async () => {
  await block({}, [
    call('优惠券', { state: 'completed', brief: '合进来了' }),
    call('运费', { state: 'failed' }),
  ])
  expect(rows()).toEqual(['优惠券 | 合进来了 | 已完成', '运费 | 失败'])
})

it('one line alone is a block of one', async () => {
  await block({}, [call('税')])
  expect(rows()).toHaveLength(1)
})

it('only work in a copy of its own is taken, and none of it by a service that knows no copies', async () => {
  const { item } = await block()
  const plain = { command: 'dispatch', params: { mode: 'delegate' } }
  expect(item.gathers(call('税'))).toBe(true)
  expect(item.gathers(call('税', { arguments: plain }))).toBe(false)
  expect(item.render({ scope: TENANT, subject: call('税'), generic: () => '一行' })).toBe('一行')
  const old = await block({ isOld: true }, [])
  expect(old.item.gathers(call('税'))).toBe(false)
})

it('out of sight nothing is watched for it', async () => {
  const { fake, followed, through } = await block()
  await through('dispatched')
  expect(fake.observers()).toBe(1)
  expect(followed()).toHaveLength(3)
  sight.see(false)
  await idle()
  expect([fake.observers(), followed()]).toEqual([0, []])
})

it('one that landed has changes to look at, one that changed nothing has none', async () => {
  const { crew, fake, through } = await block()
  await through('coupon-landed')
  fake.stage(crew.lines.tax, { kind: 'done', landed: null })
  await idle()
  expect(screen.getByRole('button', { name: '看「优惠券」的改动' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '看「税」的改动' })).toBeNull()
})

it('one reading that failed among those that are heard: it says that this may be old', async () => {
  const { crew, fake, through } = await block()
  await through('dispatched')
  fake.answers('list-copies', { outcome: 'basis-unavailable' })
  fake.stage(crew.lines.tax, { kind: 'waiting', ahead: 1 })
  await idle()
  expect(rows()).toHaveLength(3)
  expect(screen.getByText('现在读不到各到哪了，上面是上一次读到的。')).toBeTruthy()
})

it('nobody can tell now which session a line goes on in: the line stays as it was and says so', async () => {
  const { crew, fake, opened, through } = await block()
  await through('shipping-clashes')
  const [first] = document.querySelectorAll('.workspace-crew-line')
  fake.change(crew.lines.coupon, { session: null })
  await idle()
  expect(rows()[0]).toBe(
    '优惠券 | 改了 cart.ts、coupon.ts | 现在读不到是哪个会话在做，这是上一次读到的 | 合进来了',
  )
  expect(document.querySelectorAll('.workspace-crew-line')[0]).toBe(first)
  fireEvent.click(screen.getByRole('button', { name: /^优惠券/u }))
  expect(opened).toEqual([[`ses_${crew.lines.coupon}`, null]])
})

it('one that was refused does not read as the one of its name that landed', async () => {
  const { through } = await block({}, [call('优惠券', { state: 'no-result', why: 'denied' })])
  await through('coupon-landed')
  expect(rows()).toEqual(['优惠券 | 被拒'])
})

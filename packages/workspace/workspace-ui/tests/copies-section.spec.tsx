// @vitest-environment happy-dom
import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { copiesKit } from '../src/copies-kit.ts'
import { copiesHere } from '../src/model/copies-here.ts'
import type { SessionOpening } from '../src/ports.ts'
import { CopiesSection } from '../src/view/copies-section.tsx'
import { crewWorld, idle, SHOP } from './fixtures/crew-beside.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { TENANT, tenant } from './fixtures/fake-files.ts'

let clock = 0
beforeEach(() => {
  stubAnimation()
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const always = <T,>(value: T) => ({ get: () => value, subscribe: () => () => undefined })

async function section(
  world = crewWorld(),
  given: Readonly<{
    isOld?: boolean
    canOpen?: boolean
    makes?: Awaited<ReturnType<SessionOpening['make']>>
  }> = {},
) {
  const { fake } = world
  const client = {
    ...fake.calls,
    observe: fake.observe,
  } as unknown as ClientOf<WorkspaceProtocol>
  const asked: unknown[] = []
  const shown: string[] = []
  const opening: SessionOpening = {
    async make({ workspace, instance }) {
      asked.push({ workspace, instance })
      return given.makes ?? { kind: 'made', session: 'ses_new' }
    },
    show: session => void shown.push(session),
  }
  const doing = copiesKit({
    client,
    isServed: () => given.isOld !== true,
    scope: () => TENANT,
    opening: always(given.canOpen === false ? undefined : opening),
    titles: always({ read: async (_of, ids) => new Map(ids.map(id => [id, `做${id}`])) }),
    side: 'workspace.files',
  })
  render(
    <CopiesSection
      doing={doing}
      tenant={tenant}
      workspace={SHOP.workspace}
      nameOf={instance => (instance === SHOP.source ? 'shop' : '别处')}
    />,
  )
  await idle()
  return { ...world, asked, shown, doing }
}

const rows = () =>
  [...document.querySelectorAll('.workspace-copy')].map(row =>
    [...row.querySelectorAll('strong, [data-state-word], .workspace-landing-facts > span')]
      .map(each => each.textContent)
      .join(' | '),
  )
/** A person who presses once and looks what came of it. */
const isRawShown = () =>
  document.querySelector('.workspace-raw')?.getAttribute('data-state') === 'open'
const press = async (name: string) => {
  clock += 1_000
  fireEvent.click(screen.getByRole('button', { name }))
  await idle()
}

it('without a copy there is no such part, nor with a service that knows none', async () => {
  await section()
  expect(document.body.textContent).toBe('')
  cleanup()
  const { fake } = await section(crewWorld(), { isOld: true })
  expect(document.body.textContent).toBe('')
  expect(fake.asked).toEqual([])
})

it('a row each: its name, where it is, what is not in yet, and the session that uses it', async () => {
  const world = crewWorld()
  world.crew.through('shipping-clashes')
  const { shipping } = world.crew.lines
  const files = [1, 2, 3].map(at => ({ how: 'changed', path: `${at}.ts` }) as const)
  world.fake.look(shipping, { left: { kind: 'read', count: 3, files } })
  await section(world)
  expect(rows()).toHaveLength(3)
  expect(rows()).toContain(
    `运费 | 返工 | cart.ts 第 3 行和优惠券撞上了 | 还有 3 个文件没合 | 会话「做ses_${shipping}」在用`,
  )
})

it('one is discarded without a question, says until when it can be had back, and is had back', async () => {
  const world = crewWorld()
  world.fake.copy({ name: '税' })
  await section(world)
  await press('丢弃「税」')
  expect(rows()[0]).toMatch(/^税 \| 丢弃了 \| [^|]*用过它 \| .*之前找得回来$/u)
  await press('找回「税」')
  expect(rows()[0]).toMatch(/^税 \| 已结束/u)
  expect(screen.getByRole('button', { name: '丢弃「税」' })).toBeTruthy()
})

it('why one could not be discarded stands on its row', async () => {
  const world = crewWorld()
  const id = world.fake.copy({ name: '税' })
  world.fake.stage(id, {
    kind: 'rework',
    why: { kind: 'still-changing', files: { count: 1, first: ['a.ts'] } },
    timesSentBack: 1,
    isPartly: true,
  })
  await section(world)
  await press('丢弃「税」')
  expect(screen.getByText('没有丢弃：它已经合进去了一部分，先让它合完或停下')).toBeTruthy()
  expect(world.fake.copies()[0]).toMatchObject({ stage: { kind: 'rework' } })
})

it('going on: in its session while that is there', async () => {
  const world = crewWorld()
  const id = world.fake.copy({ name: '税' })
  const { asked, fake, shown } = await section(world)
  await press('在一个会话里接着做「税」')
  expect([asked, shown]).toEqual([[], [`ses_${id}`]])
  expect(fake.asked.some(({ operation }) => operation === 'continue-copy')).toBe(false)
})

it('going on where the session is archived: a new one that works in the copy, and has it from then on', async () => {
  const world = crewWorld()
  const session = { session: 'ses_old', dispatchedBy: null, callId: null, isArchived: true }
  const id = world.fake.copy({ name: '税', session })
  const { asked, fake } = await section(world)
  await press('在一个会话里接着做「税」')
  expect(asked).toEqual([{ workspace: SHOP.workspace, instance: id }])
  expect(fake.copies()[0]).toMatchObject({ session: { session: 'ses_new' } })
})

it('going on with one that is closed: it is had back first', async () => {
  const world = crewWorld()
  world.fake.copy({ name: '税' })
  const { fake } = await section(world)
  await press('丢弃「税」')
  await press('在一个会话里接着做「税」')
  const done = fake.asked.map(({ operation }) => operation).filter(each => each.endsWith('-copy'))
  expect(done.filter(each => each !== 'look-at-copy')).toEqual([
    'discard-copy',
    'bring-back-copy',
    'continue-copy',
  ])
})

it('it could not be handed to the new session: asked again it is the same session, not one more', async () => {
  const world = crewWorld()
  const session = { session: 'ses_old', dispatchedBy: null, callId: null, isArchived: true }
  world.fake.copy({ name: '税', session })
  const { asked, fake, shown } = await section(world)
  fake.answers('continue-copy', { outcome: 'invalid', body: { reason: 'landing' } })
  await press('在一个会话里接着做「税」')
  expect(shown).toEqual([])
  expect(screen.getByText('没有交给这个会话接着做：它正在合进去，等合完')).toBeTruthy()
  await press('在一个会话里接着做「税」')
  expect([asked.length, shown]).toEqual([1, ['ses_new']])
  expect(fake.copies()[0]).toMatchObject({ session: { session: 'ses_new' } })
})

it('what cannot be done is not drawn: no session can be opened, it is of another, its time is over', async () => {
  const world = crewWorld()
  world.fake.copy({ name: '税' })
  world.fake.copyOfAnother()
  await section(world, { canOpen: false })
  const buttons = screen.getAllByRole('button').map(each => each.getAttribute('aria-label'))
  expect(buttons).toEqual(['丢弃「税」'])
  expect(rows()).toContain('另一位参与者 | 在做')
})

it('where no copies can be made it says what that means, and draws nothing to press', async () => {
  const world = crewWorld()
  world.fake.supports({ kind: 'unsupported', reason: 'git 2.30 is too old' })
  await section(world)
  expect(document.body.textContent).toContain('这里做不了隔离的副本')
  expect(isRawShown()).toBe(false)
  expect(screen.getAllByRole('button').map(each => each.textContent)).toEqual(['看原话'])
})

it('it cannot be read: it says why, and is read again', async () => {
  const world = crewWorld()
  world.fake.copy({ name: '税' })
  world.fake.answers('list-copies', { outcome: 'basis-unavailable' })
  world.fake.answers('list-copies', { outcome: 'basis-unavailable' })
  await section(world)
  expect(document.body.textContent).toContain('看不了：')
  await press('再读一次')
  expect(rows()).toHaveLength(1)
})

it('others learn which instance is a copy, and how many of its files are not in the source yet', async () => {
  const world = crewWorld()
  const id = world.fake.copy({ name: '税' })
  const { doing } = await section(world)
  const here = copiesHere(doing.book, doing.isServed)
  const at = (instance: string) => ({ workspace: SHOP.workspace, instance })
  const heard = vi.fn()
  const stop = here.subscribe(TENANT, SHOP.workspace, heard)
  world.fake.look(id, {
    left: {
      kind: 'read',
      count: 2,
      files: [
        { how: 'added', path: 'a' },
        { how: 'added', path: 'b' },
      ],
    },
  })
  world.fake.change(id, {})
  await idle()
  expect(here.unlanded(TENANT, at(id))).toEqual({ kind: 'read', count: 2, isOld: false })
  expect(here.unlanded(TENANT, at(SHOP.source))).toBeUndefined()
  expect(heard).toHaveBeenCalled()
  stop()
})

it('a service that knows no copies is not asked about them for others either', async () => {
  const { doing, fake } = await section(crewWorld(), { isOld: true })
  copiesHere(doing.book, doing.isServed).subscribe(TENANT, SHOP.workspace, () => undefined)
  await idle()
  expect([fake.asked, fake.observers()]).toEqual([[], 0])
})

const ARCHIVED = { session: 'ses_old', dispatchedBy: null, callId: null, isArchived: true }

it('pressed twice at once it is one session, and the button is busy from the press on', async () => {
  const world = crewWorld()
  world.fake.copy({ name: '税', session: ARCHIVED })
  const { asked, fake, shown } = await section(world)
  const button = screen.getByRole('button', { name: '在一个会话里接着做「税」' })
  fireEvent.click(button)
  expect(button.getAttribute('aria-busy')).toBe('true')
  fireEvent.click(button)
  await idle()
  expect([asked.length, shown]).toEqual([1, ['ses_new']])
  expect(fake.asked.filter(({ operation }) => operation === 'continue-copy')).toHaveLength(1)
})

it('it was not known whether it was handed over: once that is known the person is taken there', async () => {
  const world = crewWorld()
  world.fake.copy({ name: '税', session: ARCHIVED })
  const { fake, shown } = await section(world)
  fake.answers('query-continue-copy', { outcome: 'uncertain' })
  fake.answers('continue-copy', { outcome: 'uncertain' })
  await press('在一个会话里接着做「税」')
  expect([shown, screen.getByText('不知道交给这个会话接着做成没有')]).toMatchObject([[], {}])
  fake.answers('query-continue-copy', { outcome: 'succeeded', body: {} })
  await press('再确认一次')
  expect(shown).toEqual(['ses_new'])
})

it('nobody can tell the session it is in: it is read once more, and left alone while that stays so', async () => {
  const world = crewWorld()
  const id = world.fake.copy({ name: '税', session: null })
  const { asked, fake, shown } = await section(world)
  await press('在一个会话里接着做「税」')
  expect(
    screen.getByText('没有交给这个会话接着做：现在说不出是哪个会话在用它，稍后再试'),
  ).toBeTruthy()
  expect([asked, shown, fake.asked.some(({ operation }) => operation === 'continue-copy')]).toEqual(
    [[], [], false],
  )
  fake.change(id, {
    session: { session: 'ses_now', dispatchedBy: null, callId: null, isArchived: false },
  })
  await press('在一个会话里接着做「税」')
  expect([asked, shown]).toEqual([[], ['ses_now']])
})

it('nobody could tell at first, and it was only the page that was old: the session is opened', async () => {
  const world = crewWorld()
  const session = { session: 'ses_now', dispatchedBy: null, callId: null, isArchived: false }
  world.fake.copy({ name: '税', session })
  const { doing, shown } = await section(world)
  const [copy] = world.fake.copies()
  if (copy?.kind !== 'own') throw new TypeError('no copy')
  await doing.goOn(tenant, SHOP.workspace, { ...copy, session: null })
  expect(shown).toEqual(['ses_now'])
})

it('one of another participant that this person may not close has nothing to press, and is not said to be had back', async () => {
  const world = crewWorld()
  world.fake.copyOfAnother({ stage: 'closed', keptUntilMs: 1_900_000_000_000 })
  await section(world)
  expect(rows()).toEqual(['另一位参与者 | 已关闭'])
})

it('how many files are not in cannot be read now: it says so, with what was read last', async () => {
  const world = crewWorld()
  const id = world.fake.copy({ name: '税' })
  world.fake.look(id, { left: { kind: 'read', count: 5, files: [] } })
  world.fake.answers('look-at-copy', { outcome: 'basis-unavailable' })
  await section(world)
  expect(rows()[0]).toContain('现在读不出还有几个文件没合 |')
  world.fake.tell()
  await idle()
  expect(rows()[0]).toContain('还有 5 个文件没合')
  world.fake.answers('look-at-copy', { outcome: 'basis-unavailable' })
  world.fake.tell()
  await idle()
  expect(rows()[0]).toContain('现在读不出还有几个文件没合，上一次是 5 个')
})

it('one of another participant that this person may close is discarded and had back as any other', async () => {
  const world = crewWorld()
  world.fake.copyOfAnother({ mayDiscard: true })
  await section(world)
  await press('丢弃「另一位参与者」')
  expect(rows()[0]).toMatch(/^另一位参与者 \| 已关闭 \| .*之前找得回来$/u)
  expect(screen.getAllByRole('button')).toHaveLength(1)
  await press('找回「另一位参与者」')
  expect(rows()[0]).toBe('另一位参与者 | 已结束')
})

it('what a program said of it is there for whoever opens it, and not in the row', async () => {
  const world = crewWorld()
  const id = world.fake.copy({ name: '税' })
  world.fake.stage(id, {
    kind: 'stopped',
    why: { kind: 'round-failed', reason: 'socket hang up' },
    isPartly: false,
  })
  await section(world)
  expect(rows()[0]).toContain('税 | 停下了 | 这一轮失败了')
  expect(isRawShown()).toBe(false)
  await press('看原话')
  expect(isRawShown()).toBe(true)
  expect(screen.getByText('socket hang up')).toBeTruthy()
})

it('it says why no copies can be made here', async () => {
  const world = crewWorld()
  world.fake.supports({
    kind: 'unsupported',
    reason: 'git-too-old: git version 2.30; 2.40 or newer',
  })
  await section(world)
  expect(document.body.textContent).toContain('服务所在的机器上的 Git 太旧。这里做不了隔离的副本')
})

it('its session has a round running: it is not taken over, and says so', async () => {
  const world = crewWorld()
  world.fake.copy({ name: '税', session: ARCHIVED })
  const { fake } = await section(world)
  fake.answers('continue-copy', { outcome: 'invalid', body: { reason: 'round-running' } })
  await press('在一个会话里接着做「税」')
  expect(screen.getByText(/原来那个会话正有一轮在跑，等它停下/u)).toBeTruthy()
})

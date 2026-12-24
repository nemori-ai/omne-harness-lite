// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'
import {
  deliveredEntry,
  listed,
  listPage,
  page,
  plainEntry,
  stateFrame,
  userEntry,
} from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SESSION = 'ses_main'

afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

// A run is underway: the words that started it were taken (routed at 2); words sent since (6, routed at 7) wait.
const UNDERWAY = [
  userEntry('1', '1', '先看第一个文件', 'msg_a'),
  plainEntry('3', '2', 'run.started', { run: 'run_1' }),
  deliveredEntry('4', '2', '先看第一个文件', 'msg_a'),
  userEntry('6', '3', '再帮我看一下第二个文件', 'msg_b'),
]

async function opened(fake: FakeClient, entries = UNDERWAY, revision = '3'): Promise<void> {
  await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed(SESSION, '会话')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '会话' }))
  await settle()
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page(entries, revision) })
  await settle()
}

const input = (id: string, preview: string, more: Record<string, unknown> = {}) => ({
  input: id,
  position: '7',
  source: { name: 'session.member', label: '成员' },
  role: 'user',
  wakes: true,
  preview,
  ...more,
})
const pending = (inputs: readonly unknown[], next: string | null = null) => ({
  outcome: 'succeeded',
  body: { inputs, next },
})
const card = { owner: 'human-intervention', record: 'card_9', revision: '3', digest: 'd' }
const calls = (items: readonly unknown[]) => ({ outcome: 'succeeded', body: { calls: items } })
const work = () => document.querySelector<HTMLElement>('section.omne-session-work')
const fold = () => within(work()!).getByRole('button')

it('排着的话：一行回执重量的字「还有 n 句话排着没处理」，下面写出这些话本身，至多两句，其余的收着；系统排的、这一轮已取走的不算；在等人答的调用不另写一行', async () => {
  const fake = createFakeClient()
  await opened(fake)
  const asked = await fake.next('read-pending')
  expect(asked.body).toMatchObject({ session: SESSION, after: null })
  asked.answer(
    pending([
      input('in_0', '先看第一个文件', { position: '2' }),
      input('in_1', '再帮我看一下第二个文件'),
      input('in_3', '第三个也看'),
      input('in_4', '看完说一声'),
      input('in_2', '定时检查提醒', {
        source: { name: 'schedule.fire', label: '定时' },
        role: 'system_reminder',
        wakes: false,
      }),
    ]),
  )
  const waitingCalls = await fake.next('read-waiting-calls')
  expect(waitingCalls.body).toMatchObject({ session: SESSION })
  waitingCalls.answer(
    calls([{ card, action: 'deploy', passage: 'before-tool', position: '5', run: 'run_1' }]),
  )
  await settle()
  const region = work()!
  expect(region.getAttribute('data-omne-part')).toBe('session.queue')
  expect(screen.getByRole('region', { name: '排着的话' })).toBe(region)
  expect(region.querySelector('p')?.textContent).toBe('还有 3 句话排着没处理')
  const [shown, folded] = [...region.querySelectorAll('ul')]
  const said = (list: Element | undefined) =>
    [...(list?.querySelectorAll('li') ?? [])].map(item => item.textContent)
  expect(said(shown)).toEqual(['再帮我看一下第二个文件', '第三个也看'])
  expect(shown?.closest('[aria-hidden="true"]')).toBeNull()
  expect(fold().textContent).toBe('另外 1 句')
  expect(fold().className).toContain('text-xs')
  expect(folded?.closest('[aria-hidden="true"]')).not.toBeNull()
  fireEvent.click(fold())
  expect(fold().getAttribute('aria-expanded')).toBe('true')
  expect(said(folded)).toEqual(['看完说一声'])
  expect(region.textContent).not.toContain('在等人答')
  expect(region.textContent).not.toContain('deploy')
  expect(region.textContent).not.toContain('card_9')
  expect(region.querySelector('[data-inline-notice], .omne-session-work-part')).toBeNull()
})

it('只有在等人答的调用、没有排着的话：什么都不画', async () => {
  const fake = createFakeClient()
  await opened(fake)
  ;(await fake.next('read-pending')).answer(pending([]))
  ;(await fake.next('read-waiting-calls')).answer(
    calls([{ card, action: 'deploy', passage: 'p', position: '5', run: 'run_1' }]),
  )
  await settle()
  expect(work()).toBeNull()
})

it('都没有时不占地方', async () => {
  const fake = createFakeClient()
  await opened(fake)
  ;(await fake.next('read-pending')).answer(pending([]))
  ;(await fake.next('read-waiting-calls')).answer(calls([]))
  await settle()
  expect(work()).toBeNull()
})

it('读不到是一行中性的原因，不说成没有，也不给人看结果码', async () => {
  const fake = createFakeClient()
  await opened(fake)
  ;(await fake.next('read-pending')).answer({ outcome: 'basis-unavailable' })
  ;(await fake.next('read-waiting-calls')).answer({ outcome: 'denied' })
  await settle()
  const region = work()!
  expect(region.textContent).toBe('还排着哪些话现在读不到：服务端暂时不能处理，稍后再试。')
  expect(region.textContent).not.toContain('basis-unavailable')
  expect(region.querySelector('[data-tone]')).toBeNull()
})

it('到了上界：写「至少还有 n 句话排着没处理」，只列读到的', async () => {
  const fake = createFakeClient()
  await opened(fake)
  ;(await fake.next('read-pending')).answer(pending([input('in_1', '第一句')], '7'))
  ;(await fake.next('read-waiting-calls')).answer(calls([]))
  await settle()
  expect(work()!.querySelector('p')?.textContent).toBe('至少还有 1 句话排着没处理')
  expect([...work()!.querySelectorAll('li')].map(item => item.textContent)).toEqual(['第一句'])
})

const moved = (at: string, attached: readonly string[], more: object = {}) =>
  plainEntry(at, at, 'session.workspace-changed', {
    attached: attached.map(name => ({ workspace: `wsp_${name}`, name })),
    attachedBefore: [{ workspace: 'wsp_shop', name: 'shop' }],
    by: { who: 'person', session: 'this' },
    duringRun: true,
    ...more,
  })
const WAITING = '还有 1 句话排着没处理'
it.each([
  ['发出之后换了工作区', [moved('8', ['docs'])], '7', `${WAITING}，会在新的工作区里做`],
  ['换了之后才发出', [moved('8', ['docs'])], '9', WAITING],
  ['发出之后工作区都拿掉了', [moved('8', [], { emptied: true })], '7', WAITING],
  ['发出之后换过去又换回来', [moved('8', ['docs']), moved('9', ['shop'])], '7', WAITING],
  ['发出之后换过，又改成不选', [moved('8', ['docs']), moved('9', [])], '7', WAITING],
] as const)('排着的话在哪做：%s', async (_name, changes, position, said) => {
  const fake = createFakeClient()
  await opened(fake, [...UNDERWAY, ...changes], '9')
  ;(await fake.next('read-pending')).answer(pending([input('in_1', '第一句', { position })]))
  ;(await fake.next('read-waiting-calls')).answer(calls([]))
  await settle()
  expect(work()!.querySelector('p')?.textContent).toBe(said)
})

it('会话的日志往前走了就重读，旧的答复不盖新的', async () => {
  const fake = createFakeClient()
  await opened(fake)
  const first = await fake.next('read-pending')
  const firstCalls = await fake.next('read-waiting-calls')
  await act(async () => fake.observations[0]!.push(stateFrame(null, '9')))
  await settle()
  const second = await fake.next('read-pending')
  ;(await fake.next('read-waiting-calls')).answer(calls([]))
  second.answer(pending([]))
  first.answer(pending([input('in_1', '早就处理掉的一句')]))
  firstCalls.answer(calls([{ card, action: null, passage: 'p', position: '5', run: null }]))
  await settle()
  expect(work()).toBeNull()
})

it('一轮失败、在等人：排着的话不另起一行，提示里「还有 n 条消息没有处理」原地展开成这些话', async () => {
  const fake = createFakeClient()
  await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed(SESSION, '会话')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '会话' }))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page(
      [
        userEntry('1', '1', '这一轮请失败', 'msg_a'),
        plainEntry('2', '2', 'run.terminal', { terminal: { run: 'run_1', outcome: 'failed' } }),
      ],
      '2',
    ),
  })
  await settle()
  ;(await fake.next('read-waiting')).answer({
    outcome: 'succeeded',
    body: { waiting: { run: 'run_1', pending: 1, cause: null } },
  })
  await settle()
  for (let read = 0; read < 2; read += 1) {
    ;(await fake.next('read-pending')).answer(pending([input('in_1', '这一轮请失败')]))
    ;(await fake.next('read-waiting-calls')).answer(calls([]))
    await settle()
  }
  expect(work()).toBeNull()
  expect(document.body.textContent).not.toContain('句话排着没处理')
  const notice = screen.getByRole('status', { name: '这一轮失败了' })
  const count = within(notice).getByRole('button', { name: '还有 1 条消息没有处理' })
  fireEvent.click(count)
  expect(count.getAttribute('aria-expanded')).toBe('true')
  expect([...notice.querySelectorAll('li')].map(item => item.textContent)).toEqual(['这一轮请失败'])
})

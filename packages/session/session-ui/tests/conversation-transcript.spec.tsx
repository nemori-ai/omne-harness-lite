// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionToolCall } from '../src/points.ts'
import { TranscriptRow } from '../src/view/transcript-arrivals.tsx'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'
import { userMessageId } from '@omne-harness/session-protocol'
import { judgeMessage } from '@omne-harness/message'
import { parseInstant } from '@omne-harness/utc-instant'
import {
  assistantEntry,
  deliveredEntry,
  messageEntry,
  deltaTree,
  listed,
  listPage,
  page,
  plainEntry,
  snapshotTree,
  stateFrame,
  toolCallBlock,
  userEntry,
} from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'
import { type } from './fixtures/words.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SESSION = 'ses_main'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

async function opened(
  fake: FakeClient,
  entries: Parameters<typeof page>[0] = [],
  upper = '0',
): Promise<void> {
  await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed(SESSION, '会话')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '会话' }))
  await settle()
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page(entries, upper) })
  await settle()
}

const transcript = () => document.querySelector<HTMLElement>('.omne-conversation')!
const composer = () => screen.getByRole('combobox', { name: '输入消息' })

it('跨天有一行日期；停在消息上看得到几点说的，日志没记时刻的不写', async () => {
  const instant = (text: string) => {
    const parsed = parseInstant(text)
    if (!parsed.ok) throw new Error(text)
    return parsed.value
  }
  const old = new Date(2020, 0, 5, 9, 7).toISOString()
  const later = new Date(2020, 0, 6, 21, 30).toISOString()
  const fake = createFakeClient()
  await opened(
    fake,
    [
      { ...userEntry('1', '1', '第一句', 'msg_a'), at: instant(old) },
      { ...assistantEntry('2', '2', '第一个回答'), at: instant(old) },
      { ...userEntry('3', '3', '第二句', 'msg_b'), at: instant(later) },
      assistantEntry('4', '4', '没记时刻'),
    ],
    '4',
  )
  const days = [...transcript().querySelectorAll('.omne-marker > time')]
  expect(days.map(day => [day.textContent, day.getAttribute('datetime')])).toEqual([
    ['2020年1月5日星期日', old],
    ['2020年1月6日星期一', later],
  ])
  const clocks = [...transcript().querySelectorAll('article')].map(
    article => article.querySelector('.omne-message-beside time')?.getAttribute('datetime') ?? null,
  )
  expect(clocks).toEqual([old, old, later, null])
})

it('停在一条回复上能复制它的整条原文；人的话与正在写的回复没有', async () => {
  const written: string[] = []
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: { writeText: async (text: string) => void written.push(text) },
  })
  const fake = createFakeClient()
  await opened(
    fake,
    [
      userEntry('1', '1', '第一句', 'msg_a'),
      assistantEntry('2', '2', '**粗**的回答'),
      assistantEntry('3', '3', '接着说'),
    ],
    '3',
  )
  act(() => {
    fake.observations[0]!.push(stateFrame('run_1', '4'))
    fake.observations[0]!.push({
      kind: 'snapshot',
      projection: 'model-output-v1',
      value: snapshotTree('1', '1', [['0', '还在写']]),
    })
  })
  await settle()
  expect(transcript().textContent).toContain('还在写')
  const copies = within(transcript()).getAllByRole('button', { name: '复制这条回复' })
  expect(copies.map(copy => copy.closest('.omne-message-body')?.textContent)).toEqual([
    '粗的回答',
    '接着说',
  ])
  fireEvent.click(copies[0]!)
  await settle()
  expect(written).toEqual(['**粗**的回答'])
  vi.unstubAllGlobals()
})

it('气泡：说话人的名字不画，只给读屏；行标出是谁的话，换人时间距按段', async () => {
  const fake = createFakeClient()
  await opened(
    fake,
    [
      userEntry('1', '1', '第一句', 'msg_a'),
      assistantEntry('2', '2', '第一个回答'),
      assistantEntry('3', '3', '接着说'),
      userEntry('4', '4', '第二句', 'msg_b'),
    ],
    '4',
  )
  const articles = [...transcript().querySelectorAll('article')]
  expect(articles.map(article => article.querySelector('header'))).toEqual([null, null, null, null])
  expect(
    articles.map(article => article.querySelector('.omne-message-speaker')?.textContent),
  ).toEqual(['你', 'Agent', 'Agent', '你'])
  expect(articles.map(article => article.querySelector('.omne-message-body')?.textContent)).toEqual(
    ['第一句', '第一个回答', '接着说', '第二句'],
  )
  const on = (name: string) => [...document.querySelectorAll(`[data-omne-part="${name}"]`)]
  expect(on('session.transcript')).toEqual([transcript()])
  expect(on('session.transcript.user-message').map(node => node.getAttribute('data-role'))).toEqual(
    ['user', 'user'],
  )
  expect(
    on('session.transcript.agent-message').map(node => node.getAttribute('data-role')),
  ).toEqual(['assistant', 'assistant'])
  expect(on('session.composer')[0]?.classList.contains('omne-composer')).toBe(true)
  expect(on('session.composer.input')[0]).toBe(composer())
  expect(on('session.composer.send')[0]?.getAttribute('aria-label')).toBe('发送')
  const rows = [...transcript().children].filter(row => !row.matches('.omne-session-dock'))
  expect(rows.map(row => row.getAttribute('data-speaker'))).toEqual([
    'user',
    'agent',
    'agent',
    'user',
  ])
})

it('标记：一轮的开始、完成、取消与说不出结局的结束都不画；压缩、失败各一行，失败的词用失败色；不认识的种类说显示不了，不露种类名', async () => {
  const fake = createFakeClient()
  await opened(
    fake,
    [
      plainEntry('1', '1', 'run.started', { run: 'run_1' }),
      userEntry('2', '2', '帮我看看', 'msg_a'),
      assistantEntry('3', '3', '看好了'),
      plainEntry('4', '4', 'run.terminal', { terminal: { run: 'run_1', outcome: 'completed' } }),
      plainEntry('5', '5', 'message.compaction', {}),
      plainEntry('6', '6', 'run.started', { run: 'run_2' }),
      plainEntry('7', '7', 'run.terminal', { terminal: { run: 'run_2', outcome: 'cancelled' } }),
      plainEntry('8', '8', 'run.terminal', { terminal: { run: 'run_3', outcome: 'failed' } }),
      plainEntry('9', '9', 'odd.kind', {}),
      plainEntry('10', '10', 'run.terminal', { terminal: { run: 'run_4' } }),
    ],
    '10',
  )
  ;(await fake.next('read-waiting')).answer({ outcome: 'succeeded', body: { waiting: null } })
  await settle()
  expect(transcript().textContent).not.toContain('新的一轮开始')
  expect(transcript().textContent).not.toContain('这一轮已完成')
  const markers = [...transcript().querySelectorAll('.omne-marker')]
  expect(markers.map(marker => [marker.textContent, marker.getAttribute('data-tone')])).toEqual([
    ['前面的对话已压缩', null],
    ['这一轮失败了', 'danger'],
  ])
  expect(transcript().textContent).not.toContain('这一轮已取消')
  expect(transcript().textContent).not.toContain('这一轮已结束')
  expect(transcript().querySelector('.omne-placeholder')?.textContent).toBe(
    '这一条记录在这里显示不了',
  )
  expect(transcript().textContent).not.toContain('odd.kind')
})

it('接续交接：与压缩一样的一条分割线，没有钮；已移交的一轮不打回执、不写失败；两边的话接着读', async () => {
  const fake = createFakeClient()
  await opened(
    fake,
    [
      plainEntry('1', '1', 'run.started', { run: 'run_1' }),
      assistantEntry('2', '2', '先做了一半'),
      plainEntry('3', '3', 'run.terminal', { terminal: { run: 'run_1', outcome: 'handed-off' } }),
      plainEntry('4', '3', 'session.opened', {
        ordinal: 2,
        after: 'run_1',
        goesOn: { input: 'in_g', loop: 'main' },
      }),
      plainEntry('5', '4', 'run.started', { run: 'run_2' }),
      assistantEntry('6', '6', '做完了'),
      plainEntry('7', '7', 'message.compaction', {}),
    ],
    '7',
  )
  ;(await fake.next('read-waiting')).answer({ outcome: 'succeeded', body: { waiting: null } })
  await settle()
  const rows = [...transcript().querySelectorAll('.omne-marker, .omne-message')]
  expect(rows.map(row => [row.textContent, row.className, row.getAttribute('data-tone')])).toEqual([
    [expect.stringContaining('先做了一半'), 'omne-message', null],
    ['前面的内容已经交接，上下文还在，接着说就行', 'omne-marker', null],
    [expect.stringContaining('做完了'), 'omne-message', null],
    ['前面的对话已压缩', 'omne-marker', null],
  ])
  expect(transcript().querySelector('[data-entry="3"]')).toBeNull()
  expect(transcript().querySelector('.omne-marker button')).toBeNull()
  expect(transcript().querySelector('.omne-placeholder')).toBeNull()
})

it('回复进行中转写什么都不说：没有占位的气泡、没有「正在生成」；字到了才有气泡；丢了一段才说一句', async () => {
  const fake = createFakeClient()
  await opened(fake)
  const observation = fake.observations[0]!
  const live = () => transcript().querySelector('article[data-live="true"]')
  act(() => {
    observation.push(stateFrame('run_1', '1'))
    observation.push({
      kind: 'snapshot',
      projection: 'model-output-v1',
      value: snapshotTree('1', '1', []),
    })
    observation.push({ kind: 'refreshing' })
  })
  await settle()
  expect(live()).toBeNull()
  expect(transcript().textContent).toBe('')
  act(() =>
    observation.push({
      kind: 'delta',
      projection: 'model-output-v1',
      value: deltaTree({ cursor: '1', revision: '1' }, '2', '2', [['0', '开始回答']]),
    }),
  )
  await settle()
  expect(live()?.querySelector('.omne-message-body')?.textContent).toBe('开始回答')
  expect(transcript().textContent).not.toContain('正在生成')
  act(() => observation.push({ kind: 'gap', reason: 'buffer' }))
  await settle()
  expect(transcript().querySelector('.omne-live-status')?.textContent).toBe(
    '回复有一段没收到，正在重新取……',
  )
})

it('没有发出：气泡留着，下一行写原因，词用失败色，没有状态胶囊', async () => {
  const fake = createFakeClient()
  await opened(fake)
  type('在吗')
  fireEvent.keyDown(composer(), { key: 'Enter' })
  await settle()
  ;(await fake.next('send-input')).answer({ outcome: 'denied' })
  await settle()
  const bubble = transcript().querySelector('article[data-pending]')
  expect(bubble?.querySelector('.omne-message-body')?.textContent).toBe('在吗')
  const note = bubble?.querySelector('.omne-message-note')
  expect(note?.textContent).toBe('没有发出：没有权限，或登录已失效。')
  expect(note?.getAttribute('data-tone')).toBe('danger')
  expect(bubble?.querySelector('[data-slot="status-pill"], header')).toBeNull()
})

it('输入框的占位符：「发消息给」加对话头上 Agent 的名字；有在等人答的调用时说它不算回答上面的问题；一轮在做时照旧', async () => {
  const fake = createFakeClient()
  await opened(fake)
  const name = document.querySelector('.omne-session-figure-name')?.textContent
  expect(name).toBe('Agent')
  expect(composer().getAttribute('aria-placeholder')).toBe(`发消息给${name}`)
  ;(await fake.next('read-pending')).answer({
    outcome: 'succeeded',
    body: { inputs: [], next: null },
  })
  const card = { owner: 'human-intervention', record: 'card_9', revision: '3', digest: 'd' }
  ;(await fake.next('read-waiting-calls')).answer({
    outcome: 'succeeded',
    body: { calls: [{ card, action: 'deploy', passage: 'p', position: '5', run: 'run_1' }] },
  })
  await settle()
  expect(composer().getAttribute('aria-placeholder')).toBe(`发消息给${name}，不算回答上面的问题`)
  expect(composer().getAttribute('aria-label')).toBe('输入消息')
  await act(async () => fake.observations[0]!.push(stateFrame(null, '9')))
  await settle()
  ;(await fake.next('read-pending')).answer({
    outcome: 'succeeded',
    body: { inputs: [], next: null },
  })
  ;(await fake.next('read-waiting-calls')).answer({ outcome: 'succeeded', body: { calls: [] } })
  await settle()
  expect(composer().getAttribute('aria-placeholder')).toBe(`发消息给${name}`)
  await act(async () => fake.observations[0]!.push(stateFrame('run_2', '10')))
  await settle()
  expect(composer().getAttribute('aria-placeholder')).toBe(`发消息给${name}`)
})

it('从搜索跳来的那一行落定一次（不透明度 .6 到 1），不再找它时不动', () => {
  const animate = vi.fn(() => ({ cancel: () => undefined, finished: Promise.resolve() }))
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  vi.spyOn(Element.prototype, 'animate').mockImplementation(animate as never)
  const row = (found: boolean) => (
    <TranscriptRow arriving={false} entry="3" found={found}>
      结果
    </TranscriptRow>
  )
  const view = render(row(false))
  expect(animate).not.toHaveBeenCalled()
  view.rerender(row(true))
  expect(animate.mock.calls).toEqual([
    [[{ opacity: 0.6 }, { opacity: 1 }], expect.objectContaining({ duration: expect.any(Number) })],
  ])
  view.rerender(row(false))
  expect(animate).toHaveBeenCalledTimes(1)
})

const inputOf = (body: unknown): string => (body as { inputId: string }).inputId

async function sentInto(fake: FakeClient, text: string) {
  type(text)
  fireEvent.keyDown(composer(), { key: 'Enter' })
  await settle()
  const sent = await fake.next('send-input')
  return { sent, message: await userMessageId(inputOf(sent.body)) }
}

const userRows = () => [
  ...transcript().querySelectorAll('.omne-transcript-row[data-speaker="user"]'),
]

it('发出的一句话从按下回车到日志记下它都是同一行：不卸下再挂上，不再到达一次', async () => {
  const fake = createFakeClient()
  await opened(fake)
  const { sent, message } = await sentInto(fake, '在吗')
  const row = userRows()[0]
  expect(row?.querySelector('article')?.getAttribute('data-pending')).toBe('sending')
  sent.answer({ outcome: 'succeeded', body: { recovered: false } })
  await act(async () => fake.observations[0]!.push(stateFrame(null, '2')))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([userEntry('1', '1', '在吗', message)], '2'),
  })
  await settle()
  expect(userRows()).toEqual([row])
  expect(row?.querySelector('article')?.hasAttribute('data-pending')).toBe(false)
  expect(row?.textContent).toContain('在吗')
})

it('会话往前走一步，日志里没变的条目不重画', async () => {
  const drawn = vi.spyOn(sessionToolCall, 'draw')
  const fake = createFakeClient()
  const before = [
    userEntry('1', '1', '列一下', 'msg_a'),
    plainEntry('2', '2', 'run.started', { run: 'run_1' }),
    messageEntry('3', '3', 'assistant', [toolCallBlock('call_1', 'Files', { command: 'list' })]),
  ]
  await opened(fake, before, '3')
  const observation = fake.observations[0]!
  await act(async () => observation.push(stateFrame('run_1', '3')))
  await settle()
  const times = drawn.mock.calls.length
  expect(times).toBeGreaterThan(0)
  await act(async () => observation.push(stateFrame('run_1', '4')))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([...before, assistantEntry('4', '4', '再看看')], '4'),
  })
  await settle()
  expect(drawn.mock.calls.length).toBe(times)
})

it('一轮在做时发的话排着：不画进转写，正在长的回复紧跟它回答的那句；轮到它时画在取走它的地方', async () => {
  const fake = createFakeClient()
  await opened(
    fake,
    [
      userEntry('1', '1', '第一句', 'msg_a'),
      plainEntry('2', '2', 'run.started', { run: 'run_1' }),
      deliveredEntry('3', '2', '第一句', 'msg_a'),
    ],
    '2',
  )
  const observation = fake.observations[0]!
  act(() => {
    observation.push(stateFrame('run_1', '2'))
    observation.push({
      kind: 'snapshot',
      projection: 'model-output-v1',
      value: snapshotTree('1', '1', [['0', '第一句的回答']]),
    })
  })
  await settle()
  const { sent, message } = await sentInto(fake, '顺便说一下')
  const said = () => userRows().map(row => row.textContent)
  expect(said()).toEqual(['你第一句'])
  sent.answer({ outcome: 'succeeded', body: { recovered: false } })
  await settle()
  const accepted = userEntry('4', '3', '顺便说一下', message)
  await act(async () => observation.push(stateFrame('run_1', '3')))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([accepted], '3'),
  })
  await settle()
  expect(said()).toEqual(['你第一句'])
  expect([...transcript().querySelectorAll('article')].at(-1)?.textContent).toContain(
    '第一句的回答',
  )
  await act(async () => observation.push(stateFrame('run_1', '5')))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page(
      [assistantEntry('5', '4', '第一句的回答'), deliveredEntry('6', '5', '顺便说一下', message)],
      '5',
    ),
  })
  await settle()
  const order = [...transcript().querySelectorAll('.omne-message-body')].map(
    body => body.textContent,
  )
  expect(order).toEqual(['第一句', '第一句的回答', '顺便说一下'])
})

it('按停止之后，回复已经写出的那段留在原处，下面不另写一行', async () => {
  const fake = createFakeClient()
  await opened(
    fake,
    [userEntry('1', '1', '慢慢写', 'msg_a'), plainEntry('2', '2', 'run.started', { run: 'run_1' })],
    '2',
  )
  const observation = fake.observations[0]!
  act(() => {
    observation.push(stateFrame('run_1', '2'))
    observation.push({
      kind: 'snapshot',
      projection: 'model-output-v1',
      value: snapshotTree('1', '1', [['0', '迁移说明的前半段']]),
    })
  })
  await settle()
  await act(async () => observation.push(stateFrame(null, '3')))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page(
      [plainEntry('3', '3', 'run.terminal', { terminal: { run: 'run_1', outcome: 'cancelled' } })],
      '3',
    ),
  })
  await settle()
  const bodies = [...transcript().querySelectorAll('.omne-message-body')].map(
    body => body.textContent,
  )
  expect(bodies).toEqual(['慢慢写', '迁移说明的前半段'])
  expect(transcript().querySelector('article[data-live="true"]')).toBeNull()
  expect(transcript().querySelector('.omne-marker')).toBeNull()
})

it('没有发出的话下面有「重新发送」：按下带原话发一条新的输入，换下没发出的那一个', async () => {
  const fake = createFakeClient()
  await opened(fake)
  const { sent } = await sentInto(fake, '在吗')
  sent.answer({ outcome: 'unavailable' })
  await settle()
  const note = transcript().querySelector('article[data-pending="refused"] .omne-message-note')!
  expect(note.textContent).not.toContain('可以重新发送')
  fireEvent.click(within(note as HTMLElement).getByRole('button', { name: '重新发送' }))
  await settle()
  const again = await fake.next('send-input')
  expect(JSON.stringify(again.body)).toContain('在吗')
  expect(inputOf(again.body)).not.toBe(inputOf(sent.body))
  const pending = [...transcript().querySelectorAll('article[data-pending]')]
  expect(pending.map(article => article.getAttribute('data-pending'))).toEqual(['sending'])
})

it('一条人的消息只有对人不可见的块时不画气泡：读屏与对话里都没有它，后面的话照常', async () => {
  const made = judgeMessage({
    id: 'msg_hidden00000000000000000000000000000000',
    role: 'user',
    blocks: [
      {
        kind: 'text',
        id: 'blk_00000000000000000000000000000000',
        visibility: { toHuman: false, toModel: true },
        text: 'Started a call',
      },
    ],
  })
  if (!('ok' in made)) throw new Error('not a message')
  const hidden = messageEntry('1', '1', 'user', JSON.parse(JSON.stringify(made.ok.blocks)))
  const fake = createFakeClient()
  await opened(fake, [hidden, assistantEntry('2', '2', '在的')], '2')
  const bodies = [...transcript().querySelectorAll('.omne-message-body')].map(
    body => body.textContent,
  )
  expect(bodies).toEqual(['在的'])
  expect(transcript().textContent).not.toContain('Started a call')
})

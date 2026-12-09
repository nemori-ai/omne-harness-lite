// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { formatInstant } from '@omne-harness/ui-kit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_CONTENT, mergeHistory, type WireEntry } from '../src/model/content.ts'
import { conversationItems, type Item } from '../src/model/conversation.ts'
import { ItemView } from '../src/view/parts.tsx'
import { createFakeClient } from './fixtures/fake-client.ts'
import { listed, listPage, page, plainEntry, userEntry } from './fixtures/frames.ts'
import { liveEntries, type Frame } from './fixtures/live-call.ts'
import { mountModule } from './fixtures/shell.tsx'

const call = 'call-1'
const STARTED = '2026-12-08T09:30:00.000Z'
/** An hour after the call began. */
const AN_HOUR_ON = Date.parse(STARTED) + 3_600_000

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AN_HOUR_ON)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** How the head writes the start an hour on: as every moment on the page is written. */
const TIME = '1 小时前'
const said = (seq: number, who: 'caller' | 'model', text: string, startMs: number): Frame => ({
  call,
  kind: 'transcript',
  seq,
  who,
  text,
  startMs,
  endMs: startMs + 500,
})
const talk: readonly WireEntry[] = [
  ...liveEntries(10, { call, kind: 'started', seq: 1, at: STARTED }),
  ...liveEntries(12, said(2, 'caller', '你好', 1200)),
  ...liveEntries(14, said(3, 'model', '在的，你说', 3400)),
  ...liveEntries(16, { call, kind: 'gap', from: 4, to: 5 }),
  ...liveEntries(18, { call, kind: 'delegation', seq: 6 }),
  ...liveEntries(20, said(7, 'caller', '好的', 754_000)),
]

function blockOf(entries: readonly WireEntry[]): Item {
  const [item] = conversationItems(mergeHistory(EMPTY_CONTENT, entries), false)
  if (item?.kind !== 'call') throw new Error('no call block')
  return item
}

const lines = (block: HTMLElement) =>
  within(block)
    .getAllByRole('listitem')
    .map(line => [
      line.getAttribute('data-role'),
      line.querySelector('time')?.textContent ?? null,
      line.querySelector('.omne-call-words')?.textContent,
    ])

it('通话进行中：抬头写「通话转写」与开始的时刻；每句一行，人的在右、Agent 的在左，带分:秒；缺口与委托各一行', () => {
  render(<ItemView item={blockOf(talk)} />)
  const block = screen.getByRole('region', { name: '通话转写' })
  expect(block.getAttribute('data-omne-part')).toBe('session.transcript.call')
  const head = block.querySelector('.omne-call-head')
  const began = head?.querySelector('time')
  expect([
    head?.textContent,
    began?.textContent,
    began?.getAttribute('datetime'),
    began?.getAttribute('title'),
  ]).toEqual([`通话转写 · ${TIME}`, TIME, STARTED, formatInstant(STARTED)])
  expect(lines(block)).toEqual([
    ['user', '0:01', '你好'],
    ['assistant', '0:03', '在的，你说'],
    [null, null, '这里有一段没有转写出来'],
    [null, null, '交出了一件事'],
    ['user', '12:34', '好的'],
  ])
  expect([...block.querySelectorAll('.omne-call-who')].map(node => node.textContent)).toEqual([
    '你',
    'Agent',
    '你',
  ])
})

it('通话结束：缺省收起成一行摘要（开始的时刻、句数）；正常结束不多写字，被中断与失败各写一句原因，词用失败色，成因名只在提示里', () => {
  const ended = (frame: Frame) => {
    cleanup()
    render(<ItemView item={blockOf([...talk, ...liveEntries(30, frame)])} />)
    const head = screen.getByRole('region', { name: '通话转写' }).querySelector('.omne-call-head')
    const end = head?.querySelector('.omne-call-end')
    return [
      head?.textContent,
      end?.getAttribute('data-tone') ?? null,
      end?.getAttribute('title') ?? null,
    ]
  }
  const time = TIME
  expect(ended({ call, kind: 'ended', outcome: 'completed' })).toEqual([
    `通话转写 · ${time} · 3 句`,
    null,
    null,
  ])
  expect(ended({ call, kind: 'ended' })).toEqual([`通话转写 · ${time} · 3 句`, null, null])
  expect(ended({ call, kind: 'ended', outcome: 'interrupted' })).toEqual([
    `通话转写 · ${time} · 3 句通话被中断了`,
    'danger',
    null,
  ])
  expect(ended({ call, kind: 'ended', outcome: 'failed', reason: 'stream-lost' })).toEqual([
    `通话转写 · ${time} · 3 句通话失败了：连接断了`,
    'danger',
    'stream-lost',
  ])
  expect(ended({ call, kind: 'ended', outcome: 'failed', reason: 'unclassified' })).toEqual([
    `通话转写 · ${time} · 3 句通话失败了`,
    'danger',
    'unclassified',
  ])
})

it('读屏与键盘：一块是有名字的区域，行是列表项；能按的只有块头那一个收起与展开，它是原生按钮并报出开合', () => {
  render(<ItemView item={blockOf(talk)} />)
  const block = screen.getByRole('region', { name: '通话转写' })
  expect(within(block).getByRole('list').tagName).toBe('OL')
  const controls = [...block.querySelectorAll('button, a, input, [tabindex]')]
  expect(
    controls.map(node => [node.tagName, node.getAttribute('aria-expanded'), node.textContent]),
  ).toEqual([['BUTTON', 'true', `通话转写 · ${TIME}`]])
  expect(within(block).getAllByRole('listitem').length).toBe(5)
})

const shownLines = (block: HTMLElement) =>
  block.querySelector('[data-expand]')?.getAttribute('data-open') === 'true'

it('收起与展开：进行中的一通缺省展开，点块头收起、再点展开；收起时块头写句数', () => {
  render(<ItemView item={blockOf(talk)} />)
  const block = screen.getByRole('region', { name: '通话转写' })
  const head = within(block).getByRole('button')
  const time = TIME
  const seen = () => [shownLines(block), head.getAttribute('aria-expanded'), head.textContent]
  const open = seen()
  fireEvent.click(head)
  const folded = seen()
  fireEvent.click(head)
  expect([open, folded, seen()]).toEqual([
    [true, 'true', `通话转写 · ${time}`],
    [false, 'false', `通话转写 · ${time} · 3 句`],
    [true, 'true', `通话转写 · ${time}`],
  ])
})

describe('块头开始的时刻', () => {
  const headOf = (at: string, now: number) => {
    cleanup()
    vi.setSystemTime(now)
    render(
      <ItemView
        item={blockOf([
          ...liveEntries(10, { call, kind: 'started', seq: 1, at }),
          ...liveEntries(12, { call, kind: 'ended', outcome: 'completed' }),
        ])}
      />,
    )
    const head = screen.getByRole('region', { name: '通话转写' }).querySelector('.omne-call-head')
    return [
      head?.textContent,
      head?.querySelector('time')?.getAttribute('title') ?? null,
      head?.querySelector('button')?.getAttribute('aria-expanded'),
    ]
  }

  it('和页上别处的时刻一个写法：多久之前，完整的时刻在提示里；一句都没有的一通收起时不写句数', () => {
    expect([
      headOf(STARTED, Date.parse(STARTED) + 20_000),
      headOf(STARTED, Date.parse(STARTED) + 3 * 86_400_000),
    ]).toEqual([
      ['通话转写 · 刚刚', formatInstant(STARTED), 'false'],
      ['通话转写 · 3 天前', formatInstant(STARTED), 'false'],
    ])
  })

  it('读不出的时刻什么都不写', () => {
    expect(headOf('not a time', AN_HOUR_ON)).toEqual(['通话转写', null, 'false'])
  })
})

it('每行是时刻、谁、话；「你」与「Agent」是同一个位置的标记，话的墨色两边一样，人的那一行靠「你」加粗区分', () => {
  render(<ItemView item={blockOf(talk)} />)
  const block = screen.getByRole('region', { name: '通话转写' })
  expect(
    [...block.querySelectorAll('.omne-call-line')].map(line =>
      [...line.children].map(node => node.className),
    ),
  ).toEqual([
    ['omne-call-at', 'omne-call-who', 'omne-call-words'],
    ['omne-call-at', 'omne-call-who', 'omne-call-words'],
    ['omne-call-at', 'omne-call-who', 'omne-call-words'],
  ])
})

it('挂断之后缺省收起成一行摘要，可以展开看全部的话', () => {
  render(<ItemView item={blockOf([...talk, ...liveEntries(30, { call, kind: 'ended' })])} />)
  const block = screen.getByRole('region', { name: '通话转写' })
  const head = within(block).getByRole('button')
  const before = [shownLines(block), head.getAttribute('aria-expanded')]
  fireEvent.click(head)
  expect([before, [shownLines(block), head.getAttribute('aria-expanded')]]).toEqual([
    [false, 'false'],
    [true, 'true'],
  ])
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

it('在对话页里：通话的块与打的字按时间排，被隔开的另起一块、没有抬头；通话的提醒与路由都不另画', async () => {
  const fake = createFakeClient()
  const TENANT =
    '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
  await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_main', '会话')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '会话' }))
  await settle()
  const entries = [
    ...talk.slice(0, 6),
    userEntry('40', '40', '顺便记一下', 'msg_t'),
    ...liveEntries(41, said(4, 'model', '记下了', 9000)),
  ]
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page(entries, '42') })
  await settle()
  const blocks = screen.getAllByRole('region', { name: '通话转写' })
  expect(
    blocks.map(block => [block.querySelector('.omne-call-head') !== null, lines(block)]),
  ).toEqual([
    [
      true,
      [
        ['user', '0:01', '你好'],
        ['assistant', '0:03', '在的，你说'],
      ],
    ],
    [false, [['assistant', '0:09', '记下了']]],
  ])
  const transcript = document.querySelector<HTMLElement>('.omne-conversation')!
  expect(transcript.textContent).not.toContain('Live call')
  expect(transcript.querySelectorAll('.omne-placeholder').length).toBe(0)
  expect(within(transcript).getByText('顺便记一下')).toBeTruthy()
})

it('在对话页里：一轮的开始不画，也不把一通通话拆成两块', async () => {
  const fake = createFakeClient()
  const TENANT =
    '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
  await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_main', '会话')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '会话' }))
  await settle()
  const entries = [
    ...talk.slice(0, 4),
    plainEntry('30', '30', 'run.started', { run: 'run-1', entry: 'interactive' }),
    ...liveEntries(31, said(4, 'model', '记下了', 9000)),
  ]
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page(entries, '32') })
  await settle()
  const blocks = screen.getAllByRole('region', { name: '通话转写' })
  expect(blocks.map(lines)).toEqual([
    [
      ['user', '0:01', '你好'],
      ['assistant', '0:09', '记下了'],
    ],
  ])
})

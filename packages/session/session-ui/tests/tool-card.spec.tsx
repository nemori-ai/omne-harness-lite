// @vitest-environment happy-dom
import './fixtures/dom.ts'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { EMPTY_CONTENT, mergeHistory, type Live, type WireEntry } from '../src/model/content.ts'
import { conversationItems, type Item, type Part } from '../src/model/conversation.ts'
import { ItemView } from '../src/view/parts.tsx'
import {
  messageEntry,
  plainEntry,
  toolCallBlock,
  toolResultEntry,
  userEntry,
} from './fixtures/frames.ts'
import { TOOL_CALL_ENTRY } from './fixtures/tool-call-entry.ts'

afterEach(cleanup)

const visibility = { toHuman: true, toModel: true }

function toolCall(entries = [TOOL_CALL_ENTRY]): Extract<Part, { kind: 'tool-call' }> {
  const items = conversationItems(mergeHistory(EMPTY_CONTENT, entries), false)
  const part = items
    .flatMap(item => ('parts' in item ? item.parts : []))
    .find(found => found.kind === 'tool-call')
  if (part?.kind !== 'tool-call') throw new Error('no tool call')
  return part
}

function itemsOf(entries: readonly WireEntry[], runActive = false): readonly Item[] {
  return conversationItems(mergeHistory(EMPTY_CONTENT, entries), runActive)
}

function first(items: readonly Item[], kind: Item['kind']): Item {
  const item = items.find(found => found.kind === kind)
  if (item === undefined) throw new Error(`no ${kind}`)
  return item
}

function liveOf(content: string, value: string): Live {
  return {
    cursor: '1',
    revision: '1',
    phase: 'output',
    anchor: '0',
    blocks: [{ kind: 'growing', index: '0', mode: 'append', content, value }],
  }
}

/** The one line a process part draws: the fold's button. */
const line = (name: RegExp) => screen.getByRole('button', { name })
const word = (button: HTMLElement) => button.querySelector('[data-state-word], .omne-process-word')

it('keeps each delivered file version in the transcript and leaves ordinary receipts in their own calls', () => {
  const calls = messageEntry('1', '1', 'assistant', [
    toolCallBlock('c1', 'Files', { command: 'publish' }),
    toolCallBlock('c2', 'Files', { command: 'preview' }),
  ])
  const marker = (callId: string) => ({ kind: 'tool_result', id: callId, callId, visibility })
  const file = (id: string, toHuman = true) => ({
    kind: 'file',
    id,
    name: 'notes.md',
    visibility: { toHuman, toModel: true },
    ref: {
      storage: 'media',
      key: id,
      digest: 'sha256:' + id,
      bytes: '8',
      mediaType: 'text/markdown',
    },
  })
  const receipt = messageEntry(
    '2',
    '2',
    'tool',
    [
      marker('c2'),
      file('new'),
      file('private', false),
      marker('c1'),
      { kind: 'text', id: 'receipt', text: 'done', visibility },
      file('old'),
    ],
    'result-message',
  )
  const items = itemsOf([calls, receipt])
  const parts = items.flatMap(item => ('parts' in item ? item.parts : []))
  expect(parts.flatMap(part => (part.kind === 'media' ? [part.source?.block] : []))).toEqual([
    'new',
    'old',
  ])
  for (const part of parts) {
    if (part.kind === 'tool-call') {
      expect(part.result?.parts.some(detail => detail.kind === 'media')).toBe(false)
      if (part.callId === 'c1')
        expect(part.result?.parts).toMatchObject([{ kind: 'text', text: 'done' }])
    }
  }
})

it('服务端写出的参数是内部的树：界面模型把它转成普通的值', () => {
  expect(toolCall().arguments).toEqual({
    path: 'notes/todo.md',
    limit: 20,
    range: { from: 1, tags: ['a', true, null] },
  })
})

it('参数不是那棵树：原样当普通的值', () => {
  const entry = messageEntry('1', '1', 'assistant', [
    { kind: 'tool_call', id: 't', visibility, callId: 'c', name: 'X', arguments: { kind: 'odd' } },
  ])
  expect(toolCall([entry]).arguments).toEqual({ kind: 'odd' })
})

it('工具调用是一行过程行：图标、等宽的工具名；在做时不写状态词，行是活的墨；收着，不在气泡里，不是卡', () => {
  render(<ItemView item={first(itemsOf([TOOL_CALL_ENTRY], true), 'message')} />)
  const button = line(/Read/)
  expect(button.getAttribute('aria-expanded')).toBe('false')
  expect(button.querySelectorAll('svg').length).toBe(2)
  expect(button.querySelector('code.omne-process-name')?.textContent).toBe('Read')
  expect(button.querySelector('svg[data-icon="process"]')).not.toBeNull()
  expect(button.querySelector('svg[data-icon="commands"]')).toBeNull()
  expect(button.closest('.omne-process')?.getAttribute('data-omne-part')).toBe(
    'session.transcript.tool-call',
  )
  expect(word(button)).toBeNull()
  expect(button.getAttribute('data-run-state')).toBe('live')
  expect(button.textContent).not.toContain('处理中')
  const bubble = document.querySelector('.omne-message-body')
  expect(bubble?.textContent).toBe('我去读一下。')
  expect(bubble?.contains(button)).toBe(false)
  expect(document.querySelector('.omne-card, [data-slot="status-pill"]')).toBeNull()
})

it('状态词：有结果不写，行落定；这一轮结束而没有结果写共用词表的「结果不明」，是未知的语气', () => {
  const call = messageEntry('1', '1', 'assistant', [toolCallBlock('c1', 'Shell', { script: 'ls' })])
  const done = itemsOf([call, toolResultEntry('2', '2', 'c1', 'a.txt\nb.txt')])
  const view = render(<ItemView item={first(done, 'message')} />)
  expect(word(line(/Shell/))).toBeNull()
  expect(line(/Shell/).getAttribute('data-run-state')).toBe('settled')
  expect(line(/Shell/).textContent).toBe('Shellls')
  view.unmount()
  render(<ItemView item={first(itemsOf([call]), 'message')} />)
  const none = word(line(/Shell/))
  expect(none?.textContent).toBe('结果不明')
  expect(none?.getAttribute('data-state-word')).toBe('unknown')
  expect(none?.getAttribute('title')).toBe('不知道它做没做成')
})

it('展开：参数是事实表，名与值；嵌套的值写成一行摘要，空对象不写，看不到内部的树', () => {
  const call = messageEntry('1', '1', 'assistant', [
    toolCallBlock('c1', 'Read', {
      path: 'notes/todo.md',
      limit: 20,
      range: { from: 1, tags: ['a', true, null], extra: {} },
      options: {},
    }),
  ])
  render(<ItemView item={first(itemsOf([call]), 'message')} />)
  fireEvent.click(line(/Read/))
  expect(line(/Read/).getAttribute('aria-expanded')).toBe('true')
  const facts = screen.getByLabelText('参数')
  expect(facts.tagName).toBe('DL')
  const rows = [...facts.querySelectorAll('dt')].map(term => [
    term.textContent,
    term.nextElementSibling?.textContent,
  ])
  expect(rows).toEqual([
    ['path', 'notes/todo.md'],
    ['limit', '20'],
    ['range', '{"from":1,"tags":["a",true,null]}'],
  ])
  const nested = facts.querySelector('[data-nested]')
  expect(nested?.getAttribute('title')).toBe('{"from":1,"tags":["a",true,null]}')
  expect(facts.querySelector('ul, dl dl')).toBeNull()
  expect(facts.textContent).not.toContain('entries')
  expect(facts.textContent).not.toContain('lexeme')
})

it('展开：结果在代码面里；没有裸的 pre', () => {
  const call = messageEntry('1', '1', 'assistant', [toolCallBlock('c1', 'Shell', { script: 'ls' })])
  render(
    <ItemView
      item={first(itemsOf([call, toolResultEntry('2', '2', 'c1', 'a.txt\nb.txt')]), 'message')}
    />,
  )
  fireEvent.click(line(/Shell/))
  const surfaces = [...document.querySelectorAll('.code-surface')]
  expect(surfaces.map(surface => surface.querySelector('.code-surface-name')?.textContent)).toEqual(
    ['结果'],
  )
  expect(surfaces[0]?.querySelector('pre')?.textContent).toBe('a.txt\nb.txt')
  expect([...document.querySelectorAll('pre')].every(pre => pre.closest('.code-surface'))).toBe(
    true,
  )
})

it('调用的名字还没到：这一行不画，没有占位的名字；形说它在做', () => {
  const items = conversationItems(
    { ...EMPTY_CONTENT, live: liveOf('tool-arguments', '{"pa') },
    true,
  )
  const item = first(items, 'message')
  expect(item.kind === 'message' && item.parts.map(part => part.kind)).toEqual(['tool-call'])
  const { container } = render(<ItemView item={item} />)
  expect(container.querySelector('.omne-process')).toBeNull()
  expect(screen.queryAllByRole('button')).toHaveLength(0)
  expect(container.textContent).not.toMatch(/名字|生成|处理中/u)
})

it('提问的调用画法相同：一行过程行，不能作答，没有选项按钮，不建议点停止', () => {
  const ask = messageEntry('1', '1', 'assistant', [
    {
      kind: 'tool_call',
      id: 't',
      visibility,
      callId: 'q1',
      name: 'Ask',
      arguments: { command: 'ask', params: { questions: [{ title: '选哪个？', options: [] }] } },
    },
  ])
  render(<ItemView item={first(itemsOf([ask]), 'message')} />)
  expect(line(/Ask/).querySelector('code.omne-process-name')?.textContent).toBe('Ask')
  expect(word(line(/Ask/))?.textContent).toBe('结果不明')
  expect(screen.queryByRole('region', { name: '问题卡' })).toBeNull()
  expect(screen.queryByRole('radio')).toBeNull()
  expect(screen.getAllByRole('button').length).toBe(1)
  expect(document.body.textContent).not.toContain('停止')
})

it('推理是一行过程行：图标、「推理」，不写状态词；展开是弱墨的阅读字；还在写的那一段是活的墨', () => {
  const thought = messageEntry('1', '1', 'assistant', [
    { kind: 'thinking', id: 'k', visibility, text: '先看看文件。' },
    { kind: 'text', id: 'b', visibility, text: '看好了。' },
  ])
  const view = render(<ItemView item={first(itemsOf([thought]), 'message')} />)
  const button = line(/推理/)
  expect(button.closest('.omne-process')?.getAttribute('data-omne-part')).toBe(
    'session.transcript.reasoning',
  )
  expect(button.querySelectorAll('svg').length).toBe(2)
  expect(word(button)).toBeNull()
  expect(button.getAttribute('data-run-state')).toBe('settled')
  expect(button.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(button)
  const reading = document.querySelector('.omne-process-reading')
  expect(reading?.textContent).toContain('先看看文件。')
  expect(reading?.closest('.omne-message-body')).toBeNull()
  view.unmount()
  const live = conversationItems({ ...EMPTY_CONTENT, live: liveOf('thinking', '想') }, true)
  render(<ItemView item={first(live, 'message')} />)
  expect(word(line(/推理/))).toBeNull()
  expect(line(/推理/).getAttribute('data-run-state')).toBe('live')
})

const noteEntry = (entryId: string, kind: string, text: string): WireEntry =>
  plainEntry(entryId, entryId, kind, {
    kind,
    message: {
      id: `m${entryId}`,
      role: 'system',
      blocks: [{ kind: 'text', id: 'b', visibility, text }],
    },
  })

it('内部工具消息展开后是几行弱墨的「名：值」，不出给模型的原文；嵌套的值写一行摘要', () => {
  const items = itemsOf([
    noteEntry('2', 'message.tool_internal', '{"limit":20,"range":{"from":1,"to":3}}'),
  ])
  const notes = items.filter(item => item.kind === 'note')
  render(
    <>
      {notes.map(item => (
        <ItemView key={item.key} item={item} />
      ))}
    </>,
  )
  const button = line(/内部工具消息/)
  fireEvent.click(button)
  const internal = document.getElementById(button.getAttribute('aria-controls') ?? '')!
  const rows = [...internal.querySelectorAll('.omne-process-fact')].map(row => row.textContent)
  expect(internal.textContent).not.toContain('{"limit":20')
  expect(rows).toEqual(['limit：20', 'range：{"from":1,"to":3}'])
  expect(internal.querySelector('[data-nested]')?.getAttribute('title')).toBe('{"from":1,"to":3}')
})

it('系统不在流里说话：系统提醒不画进转写；内部工具消息是最轻的过程行，缺省收着，没有状态词', () => {
  const items = itemsOf([
    userEntry('1', '1', '在吗', 'msg_a'),
    plainEntry('2', '2', 'message.system_reminder', {
      kind: 'message.system_reminder',
      message: {
        id: 'm2',
        role: 'system',
        blocks: [{ kind: 'text', id: 'b', visibility, text: '提醒的正文' }],
      },
    }),
    noteEntry('3', 'message.tool_internal', '内部的正文'),
  ])
  expect(items.map(item => item.kind)).toEqual(['message', 'note'])
  render(<ItemView item={first(items, 'note')} />)
  const button = line(/内部工具消息/)
  expect(button.getAttribute('aria-expanded')).toBe('false')
  expect(word(button)).toBeNull()
  expect(button.closest('.omne-process')?.getAttribute('data-weight')).toBe('light')
  const region = document.getElementById(button.getAttribute('aria-controls') ?? '')
  expect(region?.querySelector('[data-expand-content]')?.getAttribute('aria-hidden')).toBe('true')
  expect(within(region!).getByText('内部的正文', { exact: false })).toBeTruthy()
})

const shellCall = (callId: string) =>
  messageEntry('1', '1', 'assistant', [
    toolCallBlock(callId, 'Shell', {
      command: 'execute',
      intent: '跑一遍构建',
      params: { script: 'pnpm build' },
    }),
  ])

const closedWith = (entryId: string, callId: string, id: string, text: string) =>
  messageEntry(entryId, entryId, 'tool', [
    { kind: 'tool_result', id: `${callId}/result`, visibility, callId },
    { kind: 'text', id, visibility, text },
  ])

it('调用的结局照它怎样回来说：被拒、这一轮取消了、转到后台、不知道各一个词，循环写的英文说明不出现', () => {
  const said = (entries: readonly WireEntry[]) => {
    cleanup()
    render(<ItemView item={first(itemsOf(entries), 'message')} />)
    const button = line(/Shell/)
    fireEvent.click(button)
    const region = document.getElementById(button.getAttribute('aria-controls') ?? '')!
    return { word: word(button)?.textContent, body: region.textContent }
  }
  const denied = said([
    shellCall('c1'),
    closedWith('2', 'c1', 'a/denied', 'The tool call did not run: the person did not allow it.'),
  ])
  expect(denied.word).toBe('被拒')
  expect(denied.body).not.toContain('did not run')
  const cancelled = said([
    shellCall('c1'),
    closedWith('3', 'c1', 'c1/run-ended', 'No result of this call is in the conversation.'),
    plainEntry('4', '3', 'run.terminal', { terminal: { run: 'run_1', outcome: 'cancelled' } }),
  ])
  expect(cancelled.word).toBe('已取消')
  expect(cancelled.body).not.toContain('No result')
  const ended = said([
    shellCall('c1'),
    closedWith('3', 'c1', 'c1/run-ended', 'No result of this call is in the conversation.'),
    plainEntry('4', '4', 'run.terminal', { terminal: { run: 'run_1', outcome: 'failed' } }),
  ])
  expect(ended.word).toBe('结果不明')
  const background = said([
    shellCall('c1'),
    closedWith('2', 'c1', 'a/placeholder', 'The call c1 was moved to the background.'),
  ])
  expect(background.word).toBe('在后台')
  expect(background.body).not.toContain('moved to the background')
})

it('工具答失败的调用写「失败」，展开里是工具给的原因；正常回来的不写词；循环写的英文说明不出现', () => {
  const filesCall = messageEntry('1', '1', 'assistant', [
    toolCallBlock('c1', 'Files', { command: 'publish', params: { path: '/big.mp4' } }),
  ])
  const reason = 'rejected reason=over-budget path="/big.mp4" the file is larger than 5 bytes'
  const said = (entries: readonly WireEntry[]) => {
    cleanup()
    render(<ItemView item={first(itemsOf(entries), 'message')} />)
    const button = line(/Files/)
    fireEvent.click(button)
    const region = document.getElementById(button.getAttribute('aria-controls') ?? '')!
    return { word: word(button)?.textContent, body: region.textContent }
  }
  const failed = said([
    filesCall,
    messageEntry('2', '2', 'tool', [
      { kind: 'tool_result', id: 'c1/result', visibility, callId: 'c1' },
      { kind: 'text', id: 'Files.publish.text', visibility, text: reason },
      {
        kind: 'text',
        id: 'a/failed',
        visibility,
        text: 'The tool reported that this call failed.',
      },
    ]),
  ])
  expect(failed.word).toBe('失败')
  expect(failed.body).toContain(reason)
  expect(failed.body).not.toContain('The tool reported')
  const stopped = said([filesCall, closedWith('2', 'c1', 'a/stopped', 'The call was stopped.')])
  expect(stopped.word).toBe('已取消')
  const returned = said([
    filesCall,
    closedWith('2', 'c1', 'Files.publish.text', 'done Files publish'),
  ])
  expect(returned.word).toBeUndefined()
  expect(returned.body).toContain('done Files publish')
})

it('收着的调用行说出它要做什么：工具名后接调用自带的意图，展开的事实表不再写一遍', () => {
  render(<ItemView item={first(itemsOf([shellCall('c1')], true), 'message')} />)
  const button = line(/Shell/)
  expect(button.querySelector('.omne-process-intent')?.textContent).toBe('跑一遍构建')
  fireEvent.click(button)
  const region = document.getElementById(button.getAttribute('aria-controls') ?? '')!
  expect(region.textContent).not.toContain('intent')
  expect(region.textContent).toContain('command')
})

it('经 Tools 做的事也说得出为什么：取的是同一句意图', () => {
  const params = { name: 'Shell', command: 'execute', arguments: { script: 'pnpm build' } }
  const given = { command: 'execute', intent: '跑一遍构建', params }
  const block = toolCallBlock('c1', 'Tools', given)
  render(
    <ItemView item={first(itemsOf([messageEntry('1', '1', 'assistant', [block])]), 'message')} />,
  )
  expect(line(/Tools/).querySelector('.omne-process-intent')?.textContent).toBe('跑一遍构建')
})

it('动了哪个文件：文件名单占一格，不与目录一起截；停在上面有全路径，不论正文是不是先写的', () => {
  const path = 'packages/很深/的/目录/cart.ts'
  const block = toolCallBlock('c1', 'Files', { command: 'write', params: { text: 'a', path } })
  render(
    <ItemView item={first(itemsOf([messageEntry('1', '1', 'assistant', [block])]), 'message')} />,
  )
  const preview = line(/Files/).querySelector('.omne-process-preview')
  expect([preview?.textContent, preview?.getAttribute('title')]).toEqual([`write ${path}`, path])
  expect(preview?.querySelector('.omne-process-file')?.textContent).toBe('cart.ts')
  expect(preview?.querySelector('.omne-process-place')?.textContent).toBe('packages/很深/的/目录/')
})

it('没配上调用的结果：名字是「工具结果」，调用编号不在行上', () => {
  render(
    <ItemView
      item={first(itemsOf([toolResultEntry('1', '1', 'call_orphan', '结果的字')]), 'message')}
    />,
  )
  const button = line(/工具结果/)
  expect(button.textContent).not.toContain('call_orphan')
})

it('参数没写完或格式不对：展开里是原文，旁边一句说参数怎样了', () => {
  const said = (block: Record<string, unknown>) => {
    cleanup()
    render(
      <ItemView
        item={first(itemsOf([messageEntry('1', '1', 'assistant', [block as never])]), 'message')}
      />,
    )
    fireEvent.click(line(/Write/))
    return document.querySelector('.omne-process-note')?.textContent
  }
  const base = { id: 't', visibility, callId: 'c1', name: 'Write' }
  expect(said({ ...base, kind: 'tool_call_incomplete', partial: '{"pa' })).toBe('参数不完整')
  expect(said({ ...base, kind: 'tool_call_unparsed', raw: '{pa' })).toBe('参数的格式不对')
})

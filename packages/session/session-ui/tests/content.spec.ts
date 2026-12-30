import { describe, expect, it } from 'vitest'
import {
  applyDelta,
  applySnapshot,
  EMPTY_CONTENT,
  mergeHistory,
  readThroughTo,
  settleLive,
  type Content,
} from '../src/model/content.ts'
import { conversationItems, joinFailures, type Item, type Part } from '../src/model/conversation.ts'
import { toTree } from '../src/model/plain.ts'
import {
  assistantEntry,
  deltaTree,
  messageEntry,
  plainEntry,
  snapshotTree,
  toolCallBlock,
  toolResultEntry,
  userEntry,
} from './fixtures/frames.ts'

function withLive(blocks: readonly (readonly [string, string])[], anchor = '5'): Content {
  const applied = applySnapshot(EMPTY_CONTENT, snapshotTree('1', '1', blocks), anchor)
  if (applied.kind !== 'applied') throw new Error('snapshot not applied')
  return applied.content
}

describe('内容的合并', () => {
  it('历史按日志次序合并，同一条目以新读到的为准', () => {
    const first = mergeHistory(EMPTY_CONTENT, [userEntry('2', '2', 'b'), userEntry('1', '1', 'a')])
    const second = mergeHistory(first, [userEntry('2', '2', 'b2'), userEntry('10', '10', 'c')])
    expect(second.entries.map(entry => entry.entryId)).toEqual(['1', '2', '10'])
    expect(second.readThrough).toBeNull()
  })
  it('历史读到哪个修订：取读完的那一轮固定的上界，只增不减', () => {
    const read = readThroughTo(EMPTY_CONTENT, '9')
    expect(read.readThrough).toBe('9')
    expect(readThroughTo(read, '10').readThrough).toBe('10')
    expect(readThroughTo(read, '8').readThrough).toBe('9')
  })
  it('C2 快照替换进行中的回复', () => {
    const content = withLive([['0', '旧']])
    const applied = applySnapshot(content, snapshotTree('3', '3', [['0', '新']]), '7')
    expect(applied.kind === 'applied' && applied.content.live).toMatchObject({
      cursor: '3',
      anchor: '7',
      blocks: [{ value: '新' }],
    })
  })
  it('增量按 index 替换已有块、追加新块', () => {
    const content = withLive([['0', '你']])
    const applied = applyDelta(
      content,
      deltaTree({ cursor: '1', revision: '1' }, '2', '2', [
        ['0', '你好'],
        ['1', '！'],
      ]),
    )
    expect(
      applied.kind === 'applied' &&
        applied.content.live?.blocks.map(block => block.kind === 'growing' && block.value),
    ).toEqual(['你好', '！'])
  })
  it('增量的基线对不上，或还没有快照：不应用', () => {
    expect(
      applyDelta(withLive([]), deltaTree({ cursor: '1', revision: '0' }, '2', '2', [])).kind,
    ).toBe('base-mismatch')
    expect(
      applyDelta(withLive([]), deltaTree({ cursor: '0', revision: '1' }, '2', '2', [])).kind,
    ).toBe('base-mismatch')
    expect(
      applyDelta(EMPTY_CONTENT, deltaTree({ cursor: '1', revision: '1' }, '2', '2', [])).kind,
    ).toBe('base-mismatch')
  })
  it('读不懂的值：不应用', () => {
    expect(applySnapshot(EMPTY_CONTENT, toTree({ projection: 'other' }), '1').kind).toBe(
      'unreadable',
    )
    expect(applyDelta(withLive([]), snapshotTree('1', '1', [])).kind).toBe('unreadable')
  })
  it('锚点之后提交的助手消息替换进行中的回复；之前的不替换', () => {
    const content = withLive([['0', '你好']], '5')
    expect(mergeHistory(content, [assistantEntry('1', '5', '旧的')]).live).not.toBeNull()
    expect(mergeHistory(content, [assistantEntry('2', '6', '你好')]).live).toBeNull()
  })
  it('历史里已经有锚点之后的助手消息：迟到的快照不再画成进行中的回复，哪个先到都一样', () => {
    const read = mergeHistory(EMPTY_CONTENT, [assistantEntry('2', '6', '你好')])
    const late = applySnapshot(read, snapshotTree('1', '1', [['0', '你好']]), '5')
    expect(late.kind === 'applied' && late.content.live).toBeNull()
    const next = applySnapshot(read, snapshotTree('1', '1', [['0', '下一条']]), '6')
    expect(next.kind === 'applied' && next.content.live).toMatchObject({ anchor: '6' })
  })
  it('回复已经落定之后，它那条流迟到的增量照收不画，不算对不上基', () => {
    const settled = mergeHistory(withLive([['0', '你好']], '5'), [assistantEntry('2', '6', '你好')])
    const base = { cursor: '1', revision: '1' }
    expect(applyDelta(settled, deltaTree(base, '2', '2', [['0', '！']]))).toEqual({
      kind: 'applied',
      content: settled,
    })
    expect(applyDelta(EMPTY_CONTENT, deltaTree(base, '2', '2', [])).kind).toBe('base-mismatch')
  })
  it('一轮结束时收起的回复，同一个锚点的快照再到也不再画，留住的那一份只有一份', () => {
    const stopped = mergeHistory({ ...withLive([['0', '写到一半']], '5'), readThrough: '8' }, [
      plainEntry('3', '8', 'run.terminal', { terminal: { run: 'run_1', outcome: 'cancelled' } }),
    ])
    const kept = settleLive(stopped, '8')
    expect(kept.kept).toHaveLength(1)
    const again = applySnapshot(kept, snapshotTree('1', '1', [['0', '写到一半']]), '5')
    expect(again.kind === 'applied' && again.content.live).toBeNull()
    expect(again.kind === 'applied' && settleLive(again.content, '8').kept).toHaveLength(1)
  })
  it('这一轮结束且历史读到了最后的修订：进行中的回复收起', () => {
    const content = { ...withLive([['0', 'x']]), readThrough: '8' }
    expect(settleLive(content, '9').live).not.toBeNull()
    expect(settleLive(content, '8').live).toBeNull()
  })
  it('没有进行中的一轮、也没有进行中的回复：关于回复的标记不留', () => {
    const waiting = { ...EMPTY_CONTENT, liveStatus: { kind: 'refreshing' } as const }
    expect(settleLive(waiting, '3').liveStatus).toBeNull()
    expect(settleLive(EMPTY_CONTENT, '3')).toBe(EMPTY_CONTENT)
  })
})

function parts(content: Content, runActive = false): readonly Part[] {
  return conversationItems(content, runActive).flatMap(item => ('parts' in item ? item.parts : []))
}

describe('对话的条目', () => {
  it('V1 工具调用与它的结果按调用编号配成一对，配上的工具消息不单独画', () => {
    const content = mergeHistory(EMPTY_CONTENT, [
      messageEntry('1', '1', 'assistant', [
        toolCallBlock('call_b', 'Read', {}),
        toolCallBlock('call_a', 'Shell', { command: 'ls' }),
      ]),
      toolResultEntry('2', '2', 'call_a', 'A 的结果'),
      toolResultEntry('3', '3', 'call_b', 'B 的结果'),
    ])
    const items = conversationItems(content, false)
    expect(items.map(item => item.kind === 'message' && item.role)).toEqual(['assistant'])
    const calls = parts(content).filter(part => part.kind === 'tool-call')
    expect(
      calls.map(call => call.kind === 'tool-call' && [call.callId, call.result?.parts[0]]),
    ).toEqual([
      ['call_b', expect.objectContaining({ text: 'B 的结果' })],
      ['call_a', expect.objectContaining({ text: 'A 的结果' })],
    ])
  })
  it('V8 同一个调用的第二个结果不顶替第一个，单独画出来', () => {
    const content = mergeHistory(EMPTY_CONTENT, [
      messageEntry('1', '1', 'assistant', [toolCallBlock('call_a', 'Shell', {})]),
      toolResultEntry('2', '2', 'call_a', '第一个'),
      toolResultEntry('3', '3', 'call_a', '第二个'),
    ])
    const items = conversationItems(content, false)
    expect(items[0]).toMatchObject({
      parts: [{ kind: 'tool-call', result: { parts: [{ text: '第一个' }] } }],
    })
    expect(items[1]).toMatchObject({
      role: 'tool',
      parts: [{ kind: 'tool-result', callId: 'call_a' }],
    })
  })
  it('V2 没有对应调用的结果单独画成工具消息', () => {
    const content = mergeHistory(EMPTY_CONTENT, [toolResultEntry('1', '1', 'nobody', '孤儿')])
    const items = conversationItems(content, false)
    expect(items).toMatchObject([
      { kind: 'message', role: 'tool', parts: [{ kind: 'tool-result', callId: 'nobody' }] },
    ])
  })
  it('V3 提问的调用和别的工具调用一样：名字与参数照原样，不另造一份问题卡', () => {
    const ask = {
      command: 'ask',
      params: { questions: [{ title: '选哪个？', description: '会影响部署', options: [] }] },
    }
    const content = mergeHistory(EMPTY_CONTENT, [
      messageEntry('1', '1', 'assistant', [toolCallBlock('q1', 'Ask', ask)]),
    ])
    const call = parts(content, true).find(part => part.kind === 'tool-call')
    expect(call).toMatchObject({ name: 'Ask', arguments: ask, result: null, ended: false })
    expect(Object.keys(call!).sort()).toEqual(
      ['arguments', 'callId', 'ended', 'key', 'kind', 'name', 'raw', 'result', 'state'].sort(),
    )
  })
  it('V4 没有结果：这一轮在进行是还在等；这一轮结束了是没有结果；有结果就是有结果，与工具名无关', () => {
    for (const name of ['Ask', 'Shell']) {
      const call = messageEntry('1', '1', 'assistant', [toolCallBlock('q1', name, {})])
      const answered = mergeHistory(EMPTY_CONTENT, [call, toolResultEntry('2', '2', 'q1', '好了')])
      expect(parts(answered, true).find(part => part.kind === 'tool-call')).toMatchObject({
        ended: false,
        result: { parts: [{ text: '好了' }] },
      })
      expect(
        parts(mergeHistory(EMPTY_CONTENT, [call]), true).find(part => part.kind === 'tool-call'),
      ).toMatchObject({ ended: false, result: null })
      const ended = mergeHistory(EMPTY_CONTENT, [
        call,
        plainEntry('3', '3', 'run.terminal', { terminal: { outcome: 'cancelled' } }),
      ])
      expect(parts(ended, true).find(part => part.kind === 'tool-call')).toMatchObject({
        ended: true,
      })
      expect(
        parts(mergeHistory(EMPTY_CONTENT, [call]), false).find(part => part.kind === 'tool-call'),
      ).toMatchObject({ ended: true })
      expect(parts(answered, false).find(part => part.kind === 'tool-call')).toMatchObject({
        ended: false,
      })
    }
    const said = assistantEntry('1', '1', '先查一下')
    expect(parts(mergeHistory(EMPTY_CONTENT, [said]), false)[0]).not.toHaveProperty('ended')
  })
  it('V5 不认识的条目种类与部件种类：看得见的占位，写明种类名', () => {
    const content = mergeHistory(EMPTY_CONTENT, [
      plainEntry('1', '1', 'session.something-new', {}),
      messageEntry('2', '2', 'assistant', [{ kind: 'hologram' }]),
    ])
    const items = conversationItems(content, false)
    expect(items[0]).toEqual({ kind: 'unknown', key: '1', entryKind: 'session.something-new' })
    expect(parts(content)).toEqual([{ kind: 'unknown', key: '2:0', partKind: 'hologram' }])
  })
  it('V6 一轮的边界与压缩画成标记，滤空的工具消息不画', () => {
    const content = mergeHistory(EMPTY_CONTENT, [
      plainEntry('1', '1', 'run.started', {}),
      plainEntry('2', '2', 'message.compaction', {}),
      messageEntry('3', '3', 'tool', []),
      plainEntry('4', '4', 'run.terminal', { terminal: { outcome: 'completed' } }),
    ])
    const items = conversationItems(content, false)
    expect(items.map(item => (item.kind === 'marker' ? item.label : item.kind))).toEqual([
      '新的一轮开始',
      '前面的对话已压缩',
      '',
    ])
  })
  it('V6b 冻结与在等定义画成给人看的标记；照原来的定义开始不说；缺了要写的字画成占位', () => {
    const content = mergeHistory(EMPTY_CONTENT, [
      plainEntry('1', '1', 'session.frozen', { capability: 'wordcount' }),
      plainEntry('2', '2', 'session.adoption-noted', {
        note: { kind: 'kept', reason: '新版引用了不存在的工具' },
      }),
      plainEntry('3', '3', 'session.adoption-noted', {
        note: { kind: 'waiting', reason: '定义还没有能用的版本' },
      }),
      plainEntry('4', '4', 'session.frozen', {}),
      plainEntry('5', '5', 'session.adoption-noted', { note: { kind: 'other', reason: 'x' } }),
      plainEntry('6', '6', 'session.adoption-noted', { note: { kind: 'kept' } }),
    ])
    const items = conversationItems(content, false)
    expect(items.map(item => (item.kind === 'marker' ? item.label : item.kind))).toEqual([
      '会话已冻结：常驻工具 wordcount 的新版与原来的参数不同，原来那一版已用不了。之后不再开始新的一轮',
      '还没开始这一轮，在等能用的定义：定义还没有能用的版本',
      'unknown',
      'unknown',
      'unknown',
    ])
  })
  it('V6c 交接到了上限画成给人看的一句：几次、之后怎样、哪里放开；缺了次数画成占位', () => {
    const content = mergeHistory(EMPTY_CONTENT, [
      plainEntry('1', '1', 'session.handoff-limit-reached', { handoffs: 5 }),
      plainEntry('2', '2', 'session.handoff-limit-reached', {}),
    ])
    const [told, bare] = conversationItems(content, false)
    const label = told?.kind === 'marker' ? told.label : ''
    for (const words of ['已交接 5 次', '这一段再写满', '新开一个会话', '实验功能', '不限交接次数'])
      expect(label).toContain(words)
    expect(bare?.kind).toBe('unknown')
  })
  it('V6d 人要求的压缩没做成，按结局各说一句；不是人要求的不说；缺了结局画成占位', () => {
    const said = (ended: object | undefined) => {
      const item = conversationItems(
        mergeHistory(EMPTY_CONTENT, [
          plainEntry(
            '1',
            '1',
            'session.compaction-ended',
            (ended === undefined ? {} : { ended }) as never,
          ),
        ]),
        false,
      )[0]
      return item?.kind === 'marker' ? item.label : (item?.kind ?? null)
    }
    const words = {
      'nothing-to-compact': '没有可以压缩的内容',
      'handoffs-spent': '不限交接次数',
      cancelled: '被取消了',
      failed: '前面的内容都还在',
      'adoption-refused': '前面的内容都还在',
      'cannot-fit': '前面的内容都还在',
    }
    for (const [ending, part] of Object.entries(words)) {
      expect(said({ ending, calledFor: 'requested' })).toMatch(
        new RegExp(`^没有压缩.*${part}`, 'u'),
      )
      for (const calledFor of ['budget', 'before-rewrite'])
        expect(said({ ending, calledFor })).toBeNull()
    }
    expect(said(undefined)).toBe('unknown')
  })
  it('V7 进行中的回复画在最后，标为进行中；推理状态块不画', () => {
    const content = withLive([['0', '思考']])
    const items = conversationItems(content, true)
    expect(items.at(-1)).toMatchObject({
      kind: 'message',
      role: 'assistant',
      live: true,
      parts: [{ kind: 'text', text: '思考' }],
    })
    const sealed = applySnapshot(
      EMPTY_CONTENT,
      toTree({
        projection: 'model-output-v1',
        phase: 'running',
        cursor: '1',
        revision: '1',
        blocks: [{ kind: 'sealed', index: '0', block: { kind: 'reasoning_state' } }],
      }),
      '1',
    )
    expect(
      sealed.kind === 'applied' && conversationItems(sealed.content, true).at(-1),
    ).toMatchObject({ parts: [] })
  })
})

describe('相邻的失败合成一行', () => {
  const failure = (key: string, run: string): Item => ({
    kind: 'marker',
    key,
    label: '这一轮失败了',
    failedRun: run,
    run,
  })
  const cancelled: Item = { kind: 'marker', key: 'c', label: '这一轮已取消', failedRun: null }

  it('中间没有别的条目：一行，写次数，位置与键取第一条，代表最后那一轮', () => {
    expect(
      joinFailures([failure('a', 'run_1'), failure('b', 'run_2'), failure('d', 'run_3')]),
    ).toEqual([
      {
        kind: 'marker',
        key: 'a',
        label: '失败了 3 次',
        failedRun: 'run_3',
        run: 'run_3',
        failures: 3,
      },
    ])
  })

  it('中间隔着别的条目：各是一行，不改', () => {
    const items = [failure('a', 'run_1'), cancelled, failure('b', 'run_2')]
    expect(joinFailures(items)).toEqual(items)
  })
})

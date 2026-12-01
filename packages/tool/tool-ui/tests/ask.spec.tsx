// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { askRecord, askSummary } from '../src/model/ask.ts'
import { AskCall } from '../src/view/ask-record.tsx'
import type { ToolCallSubject } from '../src/view/code-card.tsx'

afterEach(cleanup)

const question = (title: string) => ({
  title,
  description: '一句说明。',
  options: [
    { label: '8081（推荐）', description: '下一个空闲的端口。' },
    { label: '3000', description: '框架的缺省端口。' },
  ],
})
const ASKED = {
  command: 'ask',
  params: {
    questions: [
      question('开发服务器用哪个端口？'),
      question('新分支叫什么？'),
      question('留缓存吗？'),
    ],
  },
}
// The words Ask hands the model, as tool-definitions `ask-result.ts` writes them.
const RESULT = [
  'Q1 开发服务器用哪个端口？: selected "8081（推荐）"',
  'Q2 新分支叫什么？: the person wrote: "feature/assets"',
  'Q3 留缓存吗？: no answer (the person skipped this question)',
].join('\n')

const subject = (
  state: string,
  result: string | null,
  given: unknown = ASKED,
): ToolCallSubject => ({
  session: 's',
  call: null,
  name: 'Ask',
  arguments: given,
  state,
  result,
})
const own = () => <div data-testid="own-row">› Ask 处理中</div>

describe('读一次 Ask 调用', () => {
  it('问题与每题的回答：选的那一项、自己写的话、没有回答', () => {
    expect(askRecord(ASKED, RESULT)).toEqual({
      answered: true,
      questions: [
        { title: '开发服务器用哪个端口？', answer: { kind: 'picked', label: '8081（推荐）' } },
        { title: '新分支叫什么？', answer: { kind: 'wrote', text: 'feature/assets' } },
        { title: '留缓存吗？', answer: { kind: 'none' } },
      ],
    })
  })

  it('还没有结果：只有问题', () => {
    expect(askRecord(ASKED, null)?.questions.map(each => each.answer)).toEqual([null, null, null])
  })

  it('整次没有回答（拒绝、都没答、关掉了）：每题都是没有回答', () => {
    for (const result of [
      'The person declined to reply.',
      'The person did not answer any question.',
      'No selection was made: the question was closed before the person answered.',
    ])
      expect(askRecord(ASKED, result)?.questions.map(each => each.answer)).toEqual([
        { kind: 'none' },
        { kind: 'none' },
        { kind: 'none' },
      ])
  })

  it('读不懂：参数不是问题、结果的行数或题目对不上，答读不懂', () => {
    expect(askRecord({ command: 'ask', params: {} }, null)).toBeNull()
    expect(askRecord(null, null)).toBeNull()
    expect(askRecord(ASKED, 'Q1 开发服务器用哪个端口？: selected "8081（推荐）"')).toBeNull()
    expect(askRecord(ASKED, RESULT.replace('Q2 新分支叫什么？', 'Q2 别的问题'))).toBeNull()
  })

  it('摘要是第一题，几题时加「等 n 题」', () => {
    expect(askSummary(askRecord(ASKED, null)!)).toBe('开发服务器用哪个端口？等 3 题')
    const one = { command: 'ask', params: { questions: [question('留缓存吗？')] } }
    expect(askSummary(askRecord(one, null)!)).toBe('留缓存吗？')
  })
})

describe('转写里的问询记录', () => {
  it('等答时：「问」的字形、第一题，不写状态词（卡在屏幕上）；不写工具名，不能作答', () => {
    render(<AskCall subject={subject('working', null)} generic={own} />)
    const row = screen.getByRole('button', { expanded: false })
    expect(row.textContent).toBe('开发服务器用哪个端口？等 3 题')
    expect(row.querySelector('[data-icon="question"], svg')).not.toBeNull()
    expect(row.querySelector('[data-state-word]')).toBeNull()
    expect(document.body.textContent).not.toContain('Ask')
    expect(screen.queryByTestId('own-row')).toBeNull()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(document.querySelector('input, textarea')).toBeNull()
  })

  it('答完：不写状态词，展开逐题写问题与回答', () => {
    render(<AskCall subject={subject('completed', RESULT)} generic={own} />)
    const row = screen.getByRole('button', { expanded: false })
    expect(row.textContent).toBe('开发服务器用哪个端口？等 3 题')
    fireEvent.click(row)
    const list = screen.getByLabelText('问与答')
    const rows = [...list.querySelectorAll('.fact-list-row')].map(each => [
      each.querySelector('dt')?.textContent,
      each.querySelector('dd')?.textContent,
    ])
    expect(rows).toEqual([
      ['开发服务器用哪个端口？', '8081（推荐）'],
      ['新分支叫什么？', 'feature/assets'],
      ['留缓存吗？', '没有回答'],
    ])
    expect(within(list).queryByText(/selected|Q1|params/)).toBeNull()
  })

  it('失败：读得出问题时写「失败」，结果是原因时退回会话自己的那一行', () => {
    render(<AskCall subject={subject('failed', null)} generic={own} />)
    const row = screen.getByRole('button', { expanded: false })
    expect(row.querySelector('[data-state-word]')?.textContent).toBe('失败')
    cleanup()
    render(<AskCall subject={subject('failed', 'invalid-field:questions')} generic={own} />)
    expect(screen.getByTestId('own-row')).toBeTruthy()
  })

  it('结果读不懂：退回会话自己的那一行，内容不丢', () => {
    render(<AskCall subject={subject('completed', 'something else')} generic={own} />)
    expect(screen.getByTestId('own-row')).toBeTruthy()
  })
})

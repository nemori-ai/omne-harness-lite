// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import type { AssetPortraitView } from '@omne-harness/assets-protocol'
import { PortraitLead, PortraitSections } from '../src/view/portrait-view.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'

beforeAll(stubAnimation)
afterEach(cleanup)

const text = (name: string, value: string, bytes = value.length, shown = bytes) => ({
  name,
  text: value,
  bytes,
  shown,
})

const PORTRAIT: AssetPortraitView = {
  lead: { caption: '给模型的说明', text: text('description', 'Runs a command.') },
  standing: [
    { kind: 'text', text: '3 个命令' },
    { kind: 'caution', text: '其中 2 个会改动东西' },
  ],
  sections: [
    {
      id: 'overview',
      title: '概览',
      blocks: [
        {
          kind: 'facts',
          facts: [
            {
              name: '常驻在',
              value: [
                { kind: 'asset', category: 'c1', name: 'coding', state: { kind: 'held' } },
                { kind: 'asset', category: 'c1', name: 'review', state: { kind: 'disabled' } },
              ],
            },
          ],
        },
        { kind: 'gap', says: '现在读不出哪些智能体带着它。' },
      ],
    },
    {
      id: 'commands',
      title: '命令',
      blocks: [
        {
          kind: 'rows',
          columns: ['命令', '做什么', '放行'],
          rows: [
            {
              cells: [
                [{ kind: 'code', text: 'execute' }],
                [{ kind: 'text', text: 'Runs it.' }],
                [{ kind: 'setting', item: 'run', text: '运行' }],
              ],
              detail: [{ kind: 'code', text: text('调用的样子', 'Shell {"command": "execute"}') }],
            },
          ],
        },
      ],
    },
    {
      id: 'agent',
      title: '在 agent 眼里',
      blocks: [
        {
          kind: 'footprint',
          moment: 'every-round',
          what: '工具声明',
          texts: [text('description', 'abc', 4000, 2000)],
        },
        { kind: 'footprint', moment: 'error', what: '回执', texts: [text('x', 'bad')] },
        { kind: 'share', parts: [{ name: '指令', bytes: 100 }] },
        { kind: 'bars', bars: [{ label: [{ kind: 'text', text: 'Shell' }], bytes: 300 }] },
        { kind: 'document', text: text('SKILL.md', '# 标题') },
        { kind: 'tree', entries: [{ path: 'SKILL.md', bytes: 9 }] },
        { kind: 'note', text: '只是一句旁注' },
      ],
    },
  ],
}

function draw(links = {}) {
  render(
    <>
      <PortraitLead portrait={PORTRAIT} links={links} />
      <PortraitSections portrait={PORTRAIT} links={links} />
    </>,
  )
}

it('leads with the caption over the words, and stands each item in a row', () => {
  draw()
  expect(screen.getByText('给模型的说明')).toBeTruthy()
  expect(screen.getByText('Runs a command.')).toBeTruthy()
  expect(screen.getByText('3 个命令')).toBeTruthy()
  expect(screen.getByText('其中 2 个会改动东西').closest('[data-value-pill]')).not.toBeNull()
})

it('draws each section under its title, and a gap as a neutral notice', () => {
  draw()
  for (const title of ['概览', '命令', '在 agent 眼里'])
    expect(screen.getByRole('region', { name: title })).toBeTruthy()
  expect(screen.getByRole('status').textContent).toContain('现在读不出哪些智能体带着它。')
})

it('names another asset with its state when it is not plain held, and follows it when it can', () => {
  const followed: string[] = []
  draw({ asset: (category: string, name: string) => followed.push(`${category}:${name}`) })
  expect(screen.getByText('已禁用')).toBeTruthy()
  fireEvent.click(screen.getByText('coding'))
  expect(followed).toEqual(['c1:coding'])
})

it('a setting is a link that goes to its row', () => {
  const went: string[] = []
  draw({ setting: (item: string) => went.push(item) })
  fireEvent.click(screen.getByRole('button', { name: '运行' }))
  expect(went).toEqual(['run'])
})

it('a row opens to its detail from its first cell, and the cells after it stay links', () => {
  draw({ setting: () => {} })
  const commands = screen.getByRole('region', { name: '命令' })
  const trigger = within(commands).getByRole('button', { name: /execute/ })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(trigger)
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(trigger.contains(within(commands).getByRole('button', { name: '运行' }))).toBe(false)
})

it('a footprint names its moment and size, says once that it is the next round, and marks a cut text', () => {
  draw()
  const agent = screen.getByRole('region', { name: '在 agent 眼里' })
  expect(within(agent).getByText('每一轮都带')).toBeTruthy()
  expect(within(agent).getByText('出错时')).toBeTruthy()
  expect(
    within(agent).getAllByText('这是按现在的定义开始的下一轮；已有的会话留着它们开始时的那一版。'),
  ).toHaveLength(1)
  expect(agent.textContent).toContain('原文 3.9 KB，显示前 2 KB')
})

it('says once on the page that the footprints are of the next round, though two sections have them', () => {
  const twice: AssetPortraitView = {
    ...PORTRAIT,
    sections: [
      PORTRAIT.sections[2]!,
      {
        id: 'seen',
        title: '别处',
        blocks: [{ kind: 'footprint', moment: 'discovery', what: 'x', texts: [] }],
      },
    ],
  }
  render(<PortraitSections portrait={twice} links={{}} />)
  expect(
    screen.getAllByText('这是按现在的定义开始的下一轮；已有的会话留着它们开始时的那一版。'),
  ).toHaveLength(1)
})

it('draws the document, the tree and a note', () => {
  draw()
  const whole = screen.getByRole('button', { name: '全文' })
  expect(whole.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(whole)
  expect(whole.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getAllByText('SKILL.md').length).toBeGreaterThan(0)
  expect(screen.getByText('只是一句旁注')).toBeTruthy()
})

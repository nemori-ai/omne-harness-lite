// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { HumanInterventionCardItem } from '@omne-harness/human-intervention-protocol'
import { CardsHub, DecisionsPage } from '../src/index.ts'
import { page, questionItem, releaseItem } from './fixtures/cards.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient } from './fixtures/fake-client.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

beforeAll(stubAnimation)

afterEach(cleanup)

async function shown(item = releaseItem(), others: readonly HumanInterventionCardItem[] = []) {
  const fake = createFakeClient()
  render(<DecisionsPage hub={new CardsHub({ client: fake.client })} tenant={TENANT} />)
  const call = await fake.next('list-cards')
  call.answer(page([item, ...others]))
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  return within(screen.getAllByRole('article')[0]!)
}

/** A second release card on the same paper, so the paper answers in rows under one 提交. */
const inRows = (item = releaseItem()) => shown(item, [releaseItem('card-4')])

const facts = (card: Awaited<ReturnType<typeof shown>>) =>
  [...card.getByText('工具').closest('dl')!.querySelectorAll('dt')].map(term => [
    term.textContent,
    term.nextElementSibling?.textContent,
  ])

function offering(...ids: readonly string[]): HumanInterventionCardItem {
  const item = releaseItem()
  const question = item.card.question
  if (question.kind !== 'release') throw new Error('release fixture')
  const options = question.options.map(option => ({ ...option, offered: ids.includes(option.id) }))
  return { ...item, card: { ...item.card, question: { ...question, options } } }
}

const submit = () => screen.getByRole('button', { name: '提交' }) as HTMLButtonElement

describe('the release card body', () => {
  it('says 需要你授权 and draws the action as a title in the interface face, with no description and no line of who asks', async () => {
    const item = releaseItem()
    const question = item.card.question
    if (question.kind !== 'release') throw new Error('release fixture')
    const card = await shown({
      ...item,
      card: { ...item.card, question: { ...question, description: '这一段不画' } },
    })
    const kind = card.getByText('需要你授权').closest('.hitl-kind') as HTMLElement
    expect(kind.dataset['waiting']).toBe('true')
    expect(card.getByRole('heading', { name: '要执行 Shell run，放行吗？' }).dataset['face']).toBe(
      'ui',
    )
    expect(card.queryByText('这一段不画')).toBeNull()
    expect(card.queryByText(/系统要你放行/)).toBeNull()
    expect(document.querySelector('.hitl-who, .hitl-text')).toBeNull()
  })

  it('draws the call as a fact table of the tool, in mono, and the gate only: no session or agent reference', async () => {
    const card = await shown()
    expect(facts(card)).toEqual([
      ['工具', 'Shell run ls -la'],
      ['动作类别', 'Shell：执行'],
    ])
    expect(card.queryByText(/ses_0123/)).toBeNull()
    expect(card.queryByText('exe-1')).toBeNull()
    expect(card.getByText('Shell run ls -la').tagName).toBe('CODE')
    expect(card.getByText('工具').closest('dl')!.classList.contains('hitl-facts')).toBe(true)
  })

  it('a card of an action a program made has one more fact, 来源：由程序发起', async () => {
    const item = releaseItem()
    const question = item.card.question
    if (question.kind !== 'release') throw new Error('release fixture')
    const made = { ...question, origin: { ...question.origin, program: true as const } }
    const card = await shown({ ...item, card: { ...item.card, question: made } })
    expect(facts(card)).toEqual([
      ['工具', 'Shell run ls -la'],
      ['动作类别', 'Shell：执行'],
      ['来源', '由程序发起'],
    ])
  })

  it('a card of an action another looked at first says why it comes to the person all the same', async () => {
    const item = releaseItem()
    const because = '交给用户决定：风险最高，用户点明了要做这一步，后果大，要他点头。'
    const question = { ...item.card.question, because }
    const card = await shown({ ...item, card: { ...item.card, question } } as typeof item)
    expect(facts(card)).toEqual([
      ['工具', 'Shell run ls -la'],
      ['动作类别', 'Shell：执行'],
      ['为什么问你', because],
    ])
  })

  it('a call the tool gave no detail of shows what it was given as one row a parameter, in the words given; the text stays behind 详情', async () => {
    const mail = {
      to: 'zhangsan@example.com',
      subject: '日期改了',
      text: '张三，你好！\n活动改到 5 月 12 日。',
    }
    const given = (text: string, truncated = false) => {
      const item = releaseItem()
      const { question } = item.card
      if (question.kind !== 'release') throw new Error('release fixture')
      const next = { ...question, arguments: { text, truncated, digest: 'd' } }
      return { ...item, card: { ...item.card, question: next } }
    }
    const rows = async (text: string, truncated = false) => {
      cleanup()
      const card = await shown(given(text, truncated))
      const list = card.queryByLabelText('这次调用给的参数')
      return list === null
        ? null
        : [...list.querySelectorAll('dt')].map(term => [
            term.textContent,
            term.nextElementSibling?.textContent,
          ])
    }
    const wrapped = {
      command: 'send_mail',
      intent: 'tell him',
      params: { ...mail, cc: ['a', 'b'], urgent: true },
    }
    expect(await rows(JSON.stringify(wrapped))).toEqual([
      ['to', 'zhangsan@example.com'],
      ['subject', '日期改了'],
      ['text', '张三，你好！\n活动改到 5 月 12 日。'],
      ['cc', '["a","b"]'],
      ['urgent', 'true'],
    ])
    expect(screen.getByRole('button', { name: '详情' }).getAttribute('aria-expanded')).toBe('false')
    expect(await rows(JSON.stringify({ command: 'send_mail', intent: 'x', ...mail }))).toEqual([
      ['to', 'zhangsan@example.com'],
      ['subject', '日期改了'],
      ['text', '张三，你好！\n活动改到 5 月 12 日。'],
    ])
    expect(await rows('{"cmd":"pwd"}')).toEqual([['cmd', 'pwd']])
    expect(await rows(JSON.stringify(wrapped), true)).toBeNull()
    expect(await rows('{"command":"help","params":{}}')).toBeNull()
    expect(await rows('["a"]')).toBeNull()
    expect(await rows('not json')).toBeNull()
    expect(await rows('null')).toBeNull()
    // A tool with one command names its own fields: one called intent or params is a field like any other.
    expect(await rows('{"intent":"报平安","to":"a@b.c"}')).toEqual([
      ['intent', '报平安'],
      ['to', 'a@b.c'],
    ])
  })

  it('what the call will run stands first, whole, with a way to copy it; the facts and the rows do not say it again', async () => {
    const script = 'ls -la\nrm -rf build'
    const item = releaseItem()
    const { question } = item.card
    if (question.kind !== 'release') throw new Error('release fixture')
    const given = (text: string, truncated: boolean) => ({
      ...item,
      card: {
        ...item.card,
        question: { ...question, arguments: { text, truncated, digest: 'd' } },
      },
    })
    const text = JSON.stringify({ command: 'run', params: { script, cwd: '/work' } })
    const card = await shown(given(text, false))
    const whole = document.querySelector<HTMLElement>('.hitl-whole')!
    expect(whole.querySelector('pre')?.textContent).toBe(script)
    expect(within(whole).getByRole('button', { name: '复制原文' })).toBeTruthy()
    expect(whole.nextElementSibling?.classList.contains('hitl-facts')).toBe(true)
    expect(facts(card)[0]).toEqual(['工具', 'Shell run'])
    const rows = card.getByLabelText('这次调用给的参数')
    expect([...rows.querySelectorAll('dt')].map(term => term.textContent)).toEqual(['cwd'])
    cleanup()
    const cut = await shown(given(text, true))
    expect(document.querySelector('.hitl-whole')).toBeNull()
    expect(facts(cut)[0]).toEqual(['工具', 'Shell run ls -la'])
  })

  it('keeps the arguments behind a quiet 详情, and says when they are cut short', async () => {
    const card = await shown()
    const fold = card.getByRole('button', { name: '详情' })
    expect(fold.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(fold)
    expect(fold.getAttribute('aria-expanded')).toBe('true')
    expect(card.getByText('{"cmd":"ls -la"}')).toBeTruthy()
    expect(card.getByText('参数太长，只显示开头。')).toBeTruthy()
    expect(document.body.textContent).not.toContain('digest-of-all')
  })

  it('in rows, makes the one-time options the first rows, then the lasting three in 这一类动作, then the line for own words with 不回答这一题 beside it', async () => {
    const card = await inRows()
    const names = () =>
      card
        .queryAllByRole('radio')
        .map(radio => radio.querySelector('.omne-choice-label')?.textContent)
    expect(names()).toEqual(['本次不放行', '本次放行'])
    fireEvent.click(card.getByRole('button', { name: '这一类动作' }))
    expect(names()).toEqual(['本次不放行', '本次放行', '本会话放行', '始终放行', '始终禁止'])
    expect(card.queryByRole('button', { name: '自己写，或不回答' })).toBeNull()
    expect(card.getByRole('textbox', { name: '用自己的话回答' })).toBeTruthy()
    expect(card.getByRole('button', { name: '不回答这一题' })).toBeTruthy()
    for (const label of ['本次不放行', '本次放行', '本会话放行', '始终放行', '始终禁止'])
      expect(card.getByText(`${label}的作用范围`)).toBeTruthy()
  })

  it('an option it does not offer is shown and cannot be chosen', async () => {
    const card = await inRows()
    fireEvent.click(card.getByRole('button', { name: '这一类动作' }))
    const radios = card.getAllByRole('radio') as HTMLButtonElement[]
    expect(radios.map(radio => radio.disabled)).toEqual([false, true, true, true, true])
  })

  it('gives no option a default choice or focus', async () => {
    const card = await shown()
    expect(card.queryByRole('radio', { checked: true, hidden: true })).toBeNull()
    expect(card.getAllByRole('radio', { hidden: true })).not.toContain(document.activeElement)
  })

  it('arms the one submit while a lasting option is chosen: still the default ink, with the consequence said under it; keeps its fold open', async () => {
    const card = await inRows(offering('deny-once', 'allow-session'))
    expect(submit().dataset['variant']).toBe('default')
    const fold = card.getByRole('button', { name: '这一类动作' })
    fireEvent.click(fold)
    fireEvent.click(card.getByRole('radio', { name: '本会话放行' }))
    expect(submit().dataset['variant']).toBe('default')
    const arming = screen.getByText('选了有持续效果的一档：以后同一类动作照它处理。')
    expect(submit().getAttribute('aria-describedby')).toBe(arming.id)
    expect(arming.closest('.hitl-arming')).toBe(arming)
    fireEvent.click(fold)
    expect(fold.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(card.getByRole('radio', { name: '本次不放行' }))
    expect(submit().dataset['variant']).toBe('default')
    expect(screen.queryByText('选了有持续效果的一档：以后同一类动作照它处理。')).toBeNull()
  })
})

it('lets one answered release card be submitted while the others stay unanswered', async () => {
  const fake = createFakeClient()
  render(<DecisionsPage hub={new CardsHub({ client: fake.client })} tenant={TENANT} />)
  const call = await fake.next('list-cards')
  call.answer(page([releaseItem('r1'), releaseItem('r2'), releaseItem('r3')]))
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  const submit = screen.getByRole('button', { name: '提交' }) as HTMLButtonElement
  expect(submit.disabled).toBe(true)
  expect(screen.getByRole('button', { name: '还差 3 题' })).toBeTruthy()
  expect(screen.queryByText(/另有/)).toBeNull()
  await act(async () => {
    ;(screen.getAllByRole('radio')[0] as HTMLButtonElement).click()
  })
  expect(submit.disabled).toBe(false)
  expect(screen.getByText('另有 2 张放行卡没答，可以先提交已答的')).toBeTruthy()
  expect(screen.getAllByRole('article')).toHaveLength(3)
})

it('draws no link at the foot of a sheet with one section', async () => {
  const fake = createFakeClient()
  render(<DecisionsPage hub={new CardsHub({ client: fake.client })} tenant={TENANT} />)
  const call = await fake.next('list-cards')
  call.answer(page([releaseItem('r1')]))
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  expect(screen.getByRole('button', { name: '本次不放行' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /还差|另有/ })).toBeNull()
})

it('draws a kind it does not know with the common body, so the card is not lost', async () => {
  const known = questionItem('card-9')
  const item = {
    ...known,
    card: { ...known.card, question: { ...known.card.question, kind: 'survey' } },
  } as unknown as HumanInterventionCardItem
  const card = await shown(item)
  expect(card.getByText('survey')).toBeTruthy()
  expect(card.getByText('用哪个分支发布？')).toBeTruthy()
  expect(card.getByText('有两个候选分支。')).toBeTruthy()
  expect(screen.getByRole('button', { name: '主干' })).toBeTruthy()
  expect(card.queryAllByRole('radio', { hidden: true })).toHaveLength(0)
  expect(card.getByRole('textbox', { name: '用自己的话回答' })).toBeTruthy()
})

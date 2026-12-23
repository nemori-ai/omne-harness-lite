// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { CardsHub, DecisionsPage, SessionCards } from '../src/index.ts'
import { formItem, page } from './fixtures/cards.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SESSION = 'ses_0123456789abcdef'
const SECRET = 'secret-of-the-shop'
const FORM = formItem()

beforeAll(stubAnimation)
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

async function shown(item = FORM) {
  const fake = createFakeClient()
  const hub = new CardsHub({ client: fake.client })
  render(<SessionCards hub={hub} tenant={TENANT} session={SESSION} />)
  const listing = await fake.next('list-cards')
  listing.answer(page([item]))
  await settle()
  const card = within(screen.getByRole('article'))
  return { fake, card }
}

const box = (card: ReturnType<typeof within>, label: string) =>
  card.getByLabelText(label) as HTMLInputElement
const type = (card: ReturnType<typeof within>, label: string, text: string) =>
  fireEvent.change(box(card, label), { target: { value: text } })
const secretMark = (card: ReturnType<typeof within>, label: string) =>
  card.getByRole('checkbox', { name: `加密「${label}」` })
const submit = () => screen.getByRole('button', { name: /^(提交|再交一次)$/u }) as HTMLButtonElement
const pick = async (card: ReturnType<typeof within>, label: string, option: string) => {
  fireEvent.keyDown(card.getByRole('combobox', { name: label }), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('option', { name: option }))
  await settle()
}
const sent = async (fake: FakeClient) => {
  fireEvent.click(submit())
  await settle()
  return fake.next('submit-form')
}

describe('表单卡', () => {
  it('画出每个字段、必填的记号、去处，加密的字段是口令框，出卡方标了的加密不能去掉', async () => {
    const { card } = await shown()
    expect(card.getByText('Agent 请你填一张表')).toBeTruthy()
    expect(card.getByText('https://shop.example.com')).toBeTruthy()
    expect(box(card, '账号').type).toBe('text')
    expect(box(card, '密码').type).toBe('password')
    expect(card.getByText('只用在商店的登录页。')).toBeTruthy()
    expect(card.getAllByText('必填')).toHaveLength(1)
    const fixed = secretMark(card, '密码')
    expect(fixed.getAttribute('aria-checked')).toBe('true')
    expect(fixed.hasAttribute('disabled')).toBe(true)
    const free = secretMark(card, '账号')
    expect(free.getAttribute('aria-checked')).toBe('false')
    expect(free.hasAttribute('disabled')).toBe(false)
    expect(card.queryByRole('checkbox', { name: '记住这次填的值' })).toBeNull()
    expect(card.getByRole('radio', { name: /我没有账号/u })).toBeTruthy()
    expect(card.getByRole('textbox', { name: '用自己的话回答' })).toBeTruthy()
  })

  it('有另外的出路也不画成纸底的钮：一张表只按「提交」交', async () => {
    await shown()
    expect(screen.queryByRole('button', { name: '我没有账号' })).toBeNull()
    expect(submit().disabled).toBe(true)
  })

  it('必填的没填时不能提交；填了之后把每个字段照它的种类交上去，加密的名单取卡上标的', async () => {
    const { fake, card } = await shown()
    type(card, '密码', SECRET)
    expect(submit().disabled).toBe(true)
    type(card, '账号', 'ada')
    type(card, '数量', '2.50')
    fireEvent.click(card.getByRole('checkbox', { name: '贺卡' }))
    fireEvent.click(card.getByRole('switch', { name: '礼品包装' }))
    expect(submit().disabled).toBe(false)
    const call = await sent(fake)
    const body = call.body as Record<string, unknown>
    expect(body).toEqual({
      tenant: body['tenant'],
      card: FORM.card.ref,
      expectedRevision: '1',
      replyId: body['replyId'],
      fields: [
        { name: 'account', value: { kind: 'text', text: 'ada' } },
        { name: 'password', value: { kind: 'text', text: SECRET } },
        { name: 'extras', value: { kind: 'choices', ids: ['v1'] } },
        { name: 'count', value: { kind: 'number', decimal: '2.50' } },
        { name: 'gift', value: { kind: 'boolean', value: true } },
      ],
      secretFields: ['password'],
      remember: false,
    })
  })

  it('一交出去，口令框就空了，页面上再找不到那个值；结果不知道时拿不含加密值的那一份去认', async () => {
    const { fake, card } = await shown()
    type(card, '账号', 'ada')
    type(card, '密码', SECRET)
    const call = await sent(fake)
    expect(box(card, '密码').value).toBe('')
    expect(box(card, '账号').value).toBe('ada')
    expect(document.body.innerHTML).not.toContain(SECRET)
    call.answer({ outcome: 'unknown' })
    await settle()
    const asked = await fake.next('query-submit-form')
    expect(asked.body).toMatchObject({
      replyId: (call.body as { replyId: string }).replyId,
      fields: [
        { name: 'account', value: { kind: 'text', text: 'ada' } },
        { name: 'password', value: { kind: 'secret' } },
      ],
      secretFields: ['password'],
    })
    expect(JSON.stringify(asked.body)).not.toContain(SECRET)
  })

  it('人可以把一个字段勾成加密，也可以整张表都勾；取消整张表的勾，卡上标的那个留着', async () => {
    const { fake, card } = await shown()
    type(card, '账号', 'ada')
    fireEvent.click(secretMark(card, '账号'))
    expect(box(card, '账号').type).toBe('password')
    const whole = card.getByRole('checkbox', { name: '整张表都加密' })
    expect(whole.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(whole)
    expect(secretMark(card, '数量').getAttribute('aria-checked')).toBe('true')
    fireEvent.click(card.getByRole('checkbox', { name: '整张表都加密' }))
    expect(secretMark(card, '账号').getAttribute('aria-checked')).toBe('false')
    expect(secretMark(card, '密码').getAttribute('aria-checked')).toBe('true')
    fireEvent.click(secretMark(card, '账号'))
    const call = await sent(fake)
    expect((call.body as { secretFields: string[] }).secretFields).toEqual(['account', 'password'])
  })

  it('单选的字段是下拉：选了哪一项就交哪一项', async () => {
    const { fake, card } = await shown()
    type(card, '账号', 'ada')
    await pick(card, '套餐', '专业')
    const call = await sent(fake)
    expect((call.body as { fields: unknown[] }).fields).toContainEqual({
      name: 'plan',
      value: { kind: 'choice', id: 'v2' },
    })
  })

  it('不是必填的单选可以改回不选，必填的没有这一项', async () => {
    const { fake, card } = await shown()
    type(card, '账号', 'ada')
    await pick(card, '套餐', '专业')
    await pick(card, '套餐', '不选')
    const call = await sent(fake)
    expect((call.body as { fields: { name: string }[] }).fields.map(each => each.name)).toEqual([
      'account',
    ])
    cleanup()
    const required = await shown(
      formItem('card-5', {
        fields: [
          {
            name: 'plan',
            label: '套餐',
            description: '',
            kind: 'choice',
            values: [{ id: 'v1', label: '免费' }],
            required: true,
            secret: false,
          },
        ],
        destination: null,
      }),
    )
    fireEvent.keyDown(required.card.getByRole('combobox', { name: '套餐' }), { key: 'Enter' })
    await screen.findByRole('option', { name: '免费' })
    expect(screen.queryByRole('option', { name: '不选' })).toBeNull()
  })

  it('数量填的不是数：那一格标成不对，不能提交', async () => {
    const { card } = await shown()
    type(card, '账号', 'ada')
    type(card, '数量', '两个')
    expect(box(card, '数量').getAttribute('aria-invalid')).toBe('true')
    expect(submit().disabled).toBe(true)
    type(card, '数量', '2')
    expect(box(card, '数量').getAttribute('aria-invalid')).not.toBe('true')
    expect(submit().disabled).toBe(false)
  })

  it('卡给了「记住」才有那个勾，勾了就随表交上去', async () => {
    const { fake, card } = await shown(formItem('card-4', { remember: true }))
    type(card, '账号', 'ada')
    fireEvent.click(card.getByRole('checkbox', { name: '记住这次填的值' }))
    const call = await sent(fake)
    expect((call.body as { remember: boolean }).remember).toBe(true)
  })

  it('选了另外的出路就不交表：照答复交上去，填过的字还在', async () => {
    const { fake, card } = await shown()
    type(card, '账号', 'ada')
    fireEvent.click(card.getByRole('radio', { name: /我没有账号/u }))
    fireEvent.click(submit())
    await settle()
    const call = await fake.next('submit-reply')
    expect(call.body).toMatchObject({ reply: { kind: 'selection', optionId: 'guest' } })
    expect(fake.calls.some(each => each.operation === 'submit-form')).toBe(false)
  })

  it('选了另外的出路之后在表上按一下，又选回这张表', async () => {
    const { fake, card } = await shown()
    type(card, '账号', 'ada')
    const guest = card.getByRole('radio', { name: /我没有账号/u })
    fireEvent.click(guest)
    expect(guest.getAttribute('aria-checked')).toBe('true')
    fireEvent.pointerDown(box(card, '账号'))
    expect(guest.getAttribute('aria-checked')).toBe('false')
    const call = await sent(fake)
    expect((call.body as { fields: unknown[] }).fields).toEqual([
      { name: 'account', value: { kind: 'text', text: 'ada' } },
    ])
  })

  it('不答这张表再取消：回到填着的表，不用重填', async () => {
    const { card } = await shown()
    type(card, '账号', 'ada')
    const skip = card.getByRole('button', { name: '不回答这一题' })
    fireEvent.click(skip)
    expect(skip.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(skip)
    expect(skip.getAttribute('aria-pressed')).toBe('false')
    expect(box(card, '账号').value).toBe('ada')
    expect(submit().disabled).toBe(false)
  })

  it('在「待你决定」页上是同一张卡：一样能填、能交，记下之后落成回执「填了这张表」', async () => {
    document.documentElement.style.setProperty('--omne-motion-enter', '40ms')
    const fake = createFakeClient()
    render(<DecisionsPage hub={new CardsHub({ client: fake.client })} tenant={TENANT} />)
    const listing = await fake.next('list-cards')
    listing.answer(page([FORM]))
    await settle()
    const card = within(screen.getByRole('article'))
    type(card, '账号', 'ada')
    type(card, '密码', SECRET)
    const call = await sent(fake)
    expect((call.body as { secretFields: string[] }).secretFields).toEqual(['password'])
    call.answer({
      outcome: 'succeeded',
      body: {
        kind: 'decided',
        decisionRef: {
          card: FORM.card.ref,
          decisionId: 'decision-1',
          submission: { tenantRef: 'tenant-1', actorRef: 'actor-1', operationId: 'operation-1' },
        },
        revision: '2',
        delivery: 'pending',
      },
    })
    await act(async () => {
      for (let round = 0; round < 5; round += 1) await Promise.resolve()
    })
    const receipt = screen.getByRole('status')
    expect(receipt.textContent).toBe('登录商店填了这张表')
    expect(receipt.querySelector('[data-receipt-pill]')?.getAttribute('data-outcome')).toBe(
      'accepted',
    )
    expect(document.body.innerHTML).not.toContain(SECRET)
    document.documentElement.style.removeProperty('--omne-motion-enter')
  })

  it('被拒之后写明原因，明文的字还在，可以改了再交', async () => {
    const { fake, card } = await shown()
    type(card, '账号', 'ada')
    const call = await sent(fake)
    call.answer({ outcome: 'invalid', body: { reason: 'wrong-kind' } })
    await settle()
    expect(card.getByText('有字段填的不是它要的那一种值，这张表没有记上。')).toBeTruthy()
    expect(box(card, '账号').value).toBe('ada')
    expect(submit().disabled).toBe(false)
  })
})

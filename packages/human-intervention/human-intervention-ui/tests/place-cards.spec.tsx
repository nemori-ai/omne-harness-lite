// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { HumanInterventionCardItem } from '@omne-harness/human-intervention-protocol'
import { CardsHub, DecisionsPage, PlaceCards } from '../src/index.ts'
import { placeWaitingsOf } from '../src/model/place-waitings.ts'
import { page, rowedItem } from './fixtures/cards.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SESSION = 'ses_0123456789abcdef'
const OTHER_SESSION = 'ses_fedcba9876543210'

beforeAll(stubAnimation)

afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

async function answer(
  fake: FakeClient,
  operation: Parameters<FakeClient['next']>[0],
  value: unknown,
) {
  const call = await fake.next(operation)
  call.answer(value)
  await settle()
  return call
}

function inSession(item: HumanInterventionCardItem, sessionRef: string): HumanInterventionCardItem {
  return { ...item, origin: { kind: 'tool', sessionRef, toolCallRef: 'call-9' } }
}

const MINE = rowedItem('card-1')
const OTHERS = inSession(rowedItem('card-7'), OTHER_SESSION)

function setup() {
  const fake = createFakeClient()
  return { fake, hub: new CardsHub({ client: fake.client, newId: () => 'reply-1' }) }
}

const decided = {
  outcome: 'succeeded',
  body: {
    kind: 'decided',
    decisionRef: {
      card: MINE.card.ref,
      decisionId: 'd',
      submission: { tenantRef: 't', actorRef: 'a', operationId: 'o' },
    },
    revision: '4',
    delivery: 'pending',
  },
}

async function submitIn(scope: Pick<ReturnType<typeof within>, 'getByRole'>, fake: FakeClient) {
  fireEvent.click(scope.getByRole('radio', { name: '主干' }))
  fireEvent.click(scope.getByRole('button', { name: '提交' }))
  return fake.next('submit-reply')
}

const asked = (item: HumanInterventionCardItem, askedAt: string) => ({ ...item, askedAt })
const AT = '2026-12-01T08:00:00.000Z'
const LATER = '2026-12-01T09:00:00.000Z'

describe('一处一处说哪里有卡在等', () => {
  it('I1 每段对话一项：几张、最近一张什么时候问的、第一张问什么；没有会话的归处是空', async () => {
    const { fake, hub } = setup()
    const { subscribe, waiting } = placeWaitingsOf(hub)
    let told = 0
    const stop = subscribe(TENANT, () => (told += 1))
    expect(waiting(TENANT)).toEqual({ kind: 'reading' })
    const nowhere = { ...rowedItem('card-3'), origin: { kind: 'agent-extension' } } as const
    const second = inSession(rowedItem('card-8'), OTHER_SESSION)
    await answer(fake, 'list-cards', page([MINE, asked(OTHERS, AT), asked(second, LATER), nowhere]))
    const line = '用哪个分支发布？'
    expect(waiting(TENANT)).toEqual({
      kind: 'read',
      places: [
        { place: SESSION, count: 1, at: 0, line },
        { place: OTHER_SESSION, count: 2, at: Date.parse(LATER), line },
        { place: null, count: 1, at: 0, line },
      ],
    })
    expect(told).toBeGreaterThan(0)
    stop()
    expect(fake.observations[0]!.signal.aborted).toBe(true)
  })

  it('I2 再读的时候不说「还在读」；读不出说原因、能重试，原先读到的还在', async () => {
    const { fake, hub } = setup()
    const { subscribe, waiting } = placeWaitingsOf(hub)
    subscribe(TENANT, () => undefined)
    await answer(fake, 'list-cards', page([MINE]))
    fake.observations[0]!.frame()
    await settle()
    expect(waiting(TENANT).kind).toBe('read')
    await answer(fake, 'list-cards', { outcome: 'basis-unavailable' })
    const failed = waiting(TENANT)
    expect(failed).toMatchObject({
      kind: 'unreadable',
      why: '要你决定的事读不出来：服务端暂时读不出需要的依据，稍后再试。',
      places: [{ place: SESSION, count: 1 }],
    })
    if (failed.kind === 'unreadable') failed.again()
    await answer(fake, 'list-cards', page([]))
    expect(waiting(TENANT)).toEqual({ kind: 'read', places: [] })
  })

  it('I7 没人看过之前是还在读；走了的不再告诉，别的照旧', async () => {
    const { fake, hub } = setup()
    const { subscribe, waiting } = placeWaitingsOf(hub)
    expect(waiting(TENANT)).toEqual({ kind: 'reading' })
    const told = { gone: 0, here: 0 }
    const stop = subscribe(TENANT, () => (told.gone += 1))
    subscribe(TENANT, () => (told.here += 1))
    stop()
    const before = { ...told }
    await answer(fake, 'list-cards', page([MINE]))
    expect(told.gone).toBe(before.gone)
    expect(told.here).toBeGreaterThan(before.here)
  })

  it('I3 租户读不懂：没有卡，也不发请求', () => {
    const { fake, hub } = setup()
    const { subscribe, waiting } = placeWaitingsOf(hub)
    subscribe('not-a-tenant', () => undefined)()
    expect(waiting('not-a-tenant')).toEqual({ kind: 'read', places: [] })
    const bad = render(<PlaceCards hub={hub} tenant="not-a-tenant" place={null} />)
    expect(bad.container.innerHTML).toBe('')
    expect(fake.calls).toEqual([])
  })
})

describe('通知页一块里的卡', () => {
  it('I4 只画这一处的那张纸；答完了就只剩空的一格', async () => {
    const { fake, hub } = setup()
    const view = render(<PlaceCards hub={hub} tenant={TENANT} place={OTHER_SESSION} />)
    await answer(fake, 'list-cards', page([MINE, OTHERS]))
    expect(view.container.querySelectorAll('.hitl-paper')).toHaveLength(1)
    expect(view.container.querySelectorAll('article')).toHaveLength(1)
    const part = view.container.querySelector('[data-omne-part="human-intervention.inbox"]')
    expect(part?.className).toBe('hitl-inbox')
    ;(await submitIn(within(view.container), fake)).answer(decided)
    await settle()
    expect(view.container.querySelector('.hitl-paper')).toBeNull()
  })

  it('I5 在这里答：请求体与在「待你决定」页答同一张卡的整值相等', async () => {
    const inbox = setup()
    render(<PlaceCards hub={inbox.hub} tenant={TENANT} place={SESSION} />)
    await answer(inbox.fake, 'list-cards', page([MINE]))
    const fromInbox = await submitIn(screen, inbox.fake)
    cleanup()
    const decisions = setup()
    render(<DecisionsPage hub={decisions.hub} tenant={TENANT} />)
    await answer(decisions.fake, 'list-cards', page([MINE]))
    const fromPage = await submitIn(screen, decisions.fake)
    expect(fromInbox.body).toEqual(fromPage.body)
  })

  it('I6 与「待你决定」页同一份存放：这里答成，两处都没有了这张卡；一个列表一个观察', async () => {
    const { fake, hub } = setup()
    render(
      <>
        <div data-testid="inbox">
          <PlaceCards hub={hub} tenant={TENANT} place={SESSION} />
        </div>
        <div data-testid="page">
          <DecisionsPage hub={hub} tenant={TENANT} />
        </div>
      </>,
    )
    await answer(fake, 'list-cards', page([MINE, OTHERS]))
    const inInbox = within(screen.getByTestId('inbox'))
    ;(await submitIn(inInbox, fake)).answer(decided)
    await settle()
    const inPage = within(screen.getByTestId('page'))
    expect(inInbox.queryByRole('article')).toBeNull()
    expect(inPage.getAllByRole('region', { name: '一个会话' })).toHaveLength(1)
    await answer(fake, 'list-cards', page([OTHERS]))
    expect(fake.calls.map(call => call.operation)).toEqual([
      'list-cards',
      'submit-reply',
      'list-cards',
    ])
    expect(fake.observations).toHaveLength(1)
  })
})

import { expect, it } from 'vitest'
import type { StuckEvent } from '../src/host.ts'
import { createNotices, LONG_RUN_STUCK } from '../src/notices.ts'

const INPUT = { session: 's1', id: 's1/7', text: '停了，还差 2 条：\n- 首页快\n- 日志', at: 'now' }
const given = (kind: 'taken' | 'refused' | 'unavailable' | 'unknown') => {
  const events: StuckEvent[] = []
  const tell = async (_sending: unknown, event: StuckEvent) => (events.push(event), { kind })
  return {
    events,
    notices: createNotices(
      tell,
      () => undefined,
      async () => 'place',
    ),
  }
}

it('tells once by its identity what is left, in the conversation it is about', async () => {
  const { events, notices } = given('taken')
  expect(await notices.stuck('tenant', INPUT)).toBe('settled')
  expect(events).toEqual([
    expect.objectContaining({
      source: LONG_RUN_STUCK.name,
      eventId: 's1/7',
      subject: 's1',
      place: 'place',
      title: '停了，还差 2 条',
      body: '- 首页快\n- 日志',
    }),
  ])
})

it('is settled when nobody will take it, and owed while that cannot be told', async () => {
  expect(await given('refused').notices.stuck('tenant', INPUT)).toBe('settled')
  expect(await given('unavailable').notices.stuck('tenant', INPUT)).toBe('unknown')
  expect(await given('unknown').notices.stuck('tenant', INPUT)).toBe('unknown')
})

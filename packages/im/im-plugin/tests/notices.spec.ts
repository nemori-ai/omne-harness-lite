import type { Owed } from '@omne-harness/im'
import { expect, it } from 'vitest'
import type { ImEvent } from '../src/host.ts'
import { createNotices, IM_NOTICES } from '../src/notices.ts'

const owed = (kind: Owed['kind'], more: Partial<Owed> = {}): Owed => ({
  id: `${kind}/1`,
  kind,
  exchange: 'slack/private/U1',
  place: '小李',
  who: '小李',
  text: '数出来了吗',
  at: '2027-01-01T00:00:00.000Z',
  ...more,
})
const KINDS = [
  'somebody-looks-for-you',
  'left-unanswered',
  'not-passed-on',
  'not-answered',
  'not-begun',
  'unsure',
  'not-hearing',
  'late',
] as const

it('has a type for each thing the person is told of, and they are told of each unless they say otherwise', () => {
  expect(IM_NOTICES.types.map(({ name, defaults }) => [name, defaults.person])).toEqual(
    KINDS.map(kind => [kind, 'strong']),
  )
})

it('says who, where and what; and of what nobody knows, that it is not sent again', async () => {
  const told: ImEvent[] = []
  const notices = createNotices(
    async (_sending, event) => {
      told.push(event)
      return { kind: 'taken' }
    },
    () => undefined,
  )
  for (const kind of KINDS) expect(await notices.tell('t', owed(kind))).toBe('settled')
  await notices.tell('t', owed('somebody-looks-for-you', { place: '华东运营' }))
  expect(told.map(({ title }) => title)).toEqual([
    '小李 在 IM 里找你',
    '「小李」停下了，还有话没回',
    '有一句没转告给「小李」',
    '「小李」的话没答上',
    '给「小李」做的没开工',
    '发给「小李」的一句，不知道发没发出去',
    '小李 连不上，收不到同事的消息了',
    '你不在线时，小李 找过你',
    '小李 在「华东运营」里找你',
  ])
  expect(told[5]?.body).toContain('不会再发一遍')
  expect(told[0]).toMatchObject({
    eventId: 'somebody-looks-for-you/1',
    subject: 'slack/private/U1',
  })
})

it.each([
  ['no-copies', '嵌着别的仓库'],
  ['no-room', '磁盘'],
  ['too-many', '「工作区」页'],
  ['no-answer', '一直开不起来'],
  ['refused', '代答说明'],
] as const)('says what kept it from being made, and what to do: %s', async (why, part) => {
  const bodies: string[] = []
  const notices = createNotices(
    async (_sending, { body }) => {
      bodies.push(body)
      return { kind: 'taken' }
    },
    () => undefined,
  )
  await notices.tell('t', owed('not-begun', { text: '退货表', why }))
  expect(bodies[0]).toContain('退货表')
  expect(bodies[0]).toContain(part)
})

it.each([
  ['refused', 'settled'],
  ['unavailable', 'unknown'],
  ['unknown', 'unknown'],
] as const)('one that is %s is %s', async (kind, stands) => {
  const notices = createNotices(
    async () => ({ kind }),
    () => undefined,
  )
  expect(await notices.tell('t', owed('unsure'))).toBe(stands)
})

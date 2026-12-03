import { expect, it } from 'vitest'
import {
  actorText,
  availabilityText,
  entryText,
  refusalText,
  sessionById,
  sessionLines,
  sessionsNamed,
  unaskedText,
  unreadText,
} from '../src/model/words.ts'
import { refusal } from './fixtures/samples.ts'

it('says sessions by name, and counts the ones with no name known in one line', () => {
  const say = sessionsNamed(new Map([['s-1', '写海报']]))
  expect(sessionLines([], say)).toEqual([])
  expect(sessionLines(['s-1'], say)).toEqual(['会话「写海报」'])
  expect(sessionLines(['s-2'], say)).toEqual(['一个会话'])
  expect(sessionLines(['s-2', 's-3', 's-3'], sessionById)).toEqual(['2 个会话'])
  expect(sessionLines(['s-1', 's-2'], say)).toEqual(['会话「写海报」', '一个会话'])
  expect(sessionLines(['s-1', 's-2', 's-3'], say)).toEqual(['会话「写海报」', '另外 2 个会话'])
})

it('says a refusal written for an agent by its code, one written for a person as it is, and never English', () => {
  expect(refusalText(refusal('released', 'this DRB was released', 'derive makes a new one'))).toBe(
    '这份 DRB 已经释放，不能再经它做事。',
  )
  expect(refusalText(refusal('out-of-scope', '越出了成员的范围', '待在它管的目录里'))).toBe(
    '越出了成员的范围。下一步：待在它管的目录里',
  )
  expect(refusalText(refusal('refused-by-tool', '不许写', 'the gate of the tool decides'))).toBe(
    '不许写。',
  )
  expect(refusalText(refusal('request-conflict', 'this key was used', 'use a new key'))).toBe(
    '这次没有做成。',
  )
  expect(
    ['too-long', 'empty', 'out-of-range'].map(code => refusalText(refusal(code, 'x', 'y'))),
  ).toEqual([
    '有一栏写得太长了：写短一些再试。',
    '标题或角色的名字还空着。',
    '闲置多久之后睡，要在 1 分钟到一年之间。',
  ])
  expect(unreadText('the DRB storage cannot be read now')).toBe('此刻读不到，稍后再试。')
  expect(unreadText('通知暂时不在')).toBe('此刻读不到：通知暂时不在')
})

it('shows the reason a member cannot be used only when it is written for a person', () => {
  const NOT_FOUND = 'no such pile on the canvas, or you may not see it'
  expect(availabilityText({ state: 'unavailable', reason: NOT_FOUND })).toBeNull()
  expect(availabilityText({ state: 'unavailable', reason: '这个实例现在不在' })).toBe(
    '：这个实例现在不在',
  )
  expect(
    availabilityText({ state: 'basis-unavailable', reason: 'the canvas cannot be read now' }),
  ).toBe('此刻问不到，稍后再试。')
  expect(unaskedText('the canvas cannot be read now')).toBe('此刻问不到它是什么，稍后再试。')
  expect(unaskedText('画布暂时不在')).toBe('此刻问不到它是什么：画布暂时不在')
})

it('says who acted: you, an agent of a session, or the system', () => {
  const say = sessionsNamed(new Map([['s-1', '写海报']]))
  expect([
    actorText({ kind: 'person', principal: 'p' }, say),
    actorText({ kind: 'agent', principal: 'a', consumer: 's-1' }, say),
    actorText({ kind: 'system', component: 'drb.idle-check' }, say),
  ]).toEqual(['你', 'agent（会话「写海报」）', '系统'])
})

it('says a session began or stopped using it as what DRB saw when the system marked it, and who made it so otherwise', () => {
  const say = sessionsNamed(new Map([['s-1', '写海报']]))
  const entry = (by: object, kind: 'used' | 'left') =>
    entryText(
      { seq: 1, at: '2026-12-02T00:00:00.000Z', by, what: { kind, consumer: 's-1' } } as never,
      say,
    )
  const system = { kind: 'system', component: 'drb' }
  const person = { kind: 'person', principal: 'p' }
  expect([
    entry(system, 'used'),
    entry(system, 'left'),
    entry(person, 'used'),
    entry(person, 'left'),
  ]).toEqual([
    '会话「写海报」开始用它',
    '会话「写海报」不再用它',
    '你让会话「写海报」 用它',
    '你让会话「写海报」 不再用它',
  ])
})

it('says keeping a version and listing the versions by what they are, as the other operations of a member', () => {
  const said = (operation: string) =>
    entryText(
      {
        seq: 1,
        at: '2026-12-02T00:00:00.000Z',
        by: { kind: 'person', principal: 'p' },
        what: { kind: 'operation', member: ['m2'], operation, request: null, intent: 'x' },
      } as never,
      sessionById,
      () => '「成品库」',
    )
  expect([said('keep'), said('versions'), said('read')]).toEqual([
    '你经成员「成品库」发起了存一版',
    '你经成员「成品库」发起了列出各版',
    '你经成员「成品库」发起了读文件',
  ])
})

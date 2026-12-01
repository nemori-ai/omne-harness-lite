import { expect, it } from 'vitest'
import { availabilityText, readRefusal, REASONS, standingText } from '../src/model/words.ts'

it('says each refusal, standing and read failure in words, and never an unknown code as it is', () => {
  expect(
    [
      'not-a-participant',
      'owner-needs-none',
      'not-an-admin',
      'type-unknown',
      'occupied',
      'gone',
      'busy',
      'invalid-request',
      'not-a-directory',
      'not-the-real-path',
      'not-found',
      'brand-new',
    ].map(reason => REASONS[reason]),
  ).toEqual([
    '对方还不是这个工作区的参与者',
    '拥有者不需要授予',
    '对方不是管理员',
    '不认识这种工作区的类型',
    '这个目录已经属于另一个工作区',
    '这个工作区已经不在了',
    '这个工作区正忙，稍后再试',
    '请求的写法不对',
    '这不是一个目录',
    '这个路径经过了链接，写它的真实路径',
    '这个目录不存在',
    undefined,
  ])
  expect((['participant', 'admin', 'owner'] as const).map(standingText)).toEqual([
    '参与者',
    '管理员',
    '拥有者',
  ])
  expect(
    ['denied', 'basis-unavailable', 'protocol-rejected', 'not-found', 'odd'].map(readRefusal),
  ).toEqual([
    '没有权限看工作区',
    '工作区暂时读不到',
    '这一页与服务的版本对不上，更新之后再试',
    '没有这个工作区',
    '原因不明',
  ])
  expect(availabilityText({ kind: 'unavailable', reason: 'busy' })).toBe(
    '用不了：这个工作区正忙，稍后再试',
  )
  expect(availabilityText({ kind: 'unavailable', reason: 'brand-new' })).toBe('用不了')
  expect(availabilityText({ kind: 'unknown' } as never)).toBe('现在不知道能不能用')
})

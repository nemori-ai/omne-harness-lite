import { expect, it } from 'vitest'
import {
  refusalText,
  sessionById,
  sessionLines,
  sessionsNamed,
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
  expect(unreadText('the DRB storage cannot be read now')).toBe('此刻读不到，稍后再试。')
  expect(unreadText('通知暂时不在')).toBe('此刻读不到：通知暂时不在')
})

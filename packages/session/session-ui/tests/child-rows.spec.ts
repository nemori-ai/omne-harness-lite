import { describe, expect, it } from 'vitest'
import { arrangeChildren } from '../src/model/child-rows.ts'
import { listed } from './fixtures/frames.ts'

const kids = [listed('ses_a', '甲'), listed('ses_b', '乙'), listed('ses_c'), listed('ses_d', '丁')]
const none = new Map<string, never>()
const shape = (groups: ReturnType<typeof arrangeChildren>) =>
  groups.map(group => [group.station, group.rows.map(row => `${row.title}${row.open ? '+' : ''}`)])

describe('the sessions a session sent out, as rows (C407)', () => {
  it('opens the running ones while no more than two run, the rest stay closed', () => {
    const running = new Map([
      ['ses_a', true],
      ['ses_b', false],
      ['ses_c', true],
    ])
    expect(shape(arrangeChildren({ children: kids, sent: none, running, toggled: none }))).toEqual([
      [null, ['甲+']],
      [null, ['乙']],
      [null, ['新会话+']],
      [null, ['丁']],
    ])
  })

  it('keeps every row closed once more than two run', () => {
    const running = new Map([
      ['ses_a', true],
      ['ses_b', true],
      ['ses_c', true],
    ])
    expect(
      arrangeChildren({ children: kids, sent: none, running, toggled: none }).flatMap(group =>
        group.rows.map(row => row.open),
      ),
    ).toEqual([false, false, false, false])
  })

  it('follows what the person opened or closed over the default', () => {
    const running = new Map([['ses_a', true]])
    const toggled = new Map([
      ['ses_a', false],
      ['ses_d', true],
    ])
    expect(shape(arrangeChildren({ children: kids, sent: none, running, toggled }))).toEqual([
      [null, ['甲']],
      [null, ['乙']],
      [null, ['新会话']],
      [null, ['丁+']],
    ])
  })

  it('puts two or more sent from one stop together under it, at the place of the first; one alone stays a row', () => {
    const sent = new Map([
      ['ses_b', '审一遍'],
      ['ses_d', '审一遍'],
      ['ses_c', '跑测试'],
    ])
    expect(shape(arrangeChildren({ children: kids, sent, running: none, toggled: none }))).toEqual([
      [null, ['甲']],
      ['审一遍', ['乙', '丁']],
      [null, ['新会话']],
    ])
  })
})

import { describe, expect, it } from 'vitest'
import {
  authorText,
  CONTROL_WORDS,
  localText,
  nextText,
  scheduleName,
  sessionText,
  stateNote,
  unplannedText,
} from '../src/model/words.ts'
import { parseInstant } from '@omne-harness/utc-instant'
import { blockedText, jobWord, slotFact, type SlotRow } from '../src/model/jobs.ts'

describe('the words a person reads for a schedule', () => {
  it('every control has its own word', () => {
    expect(CONTROL_WORDS).toEqual({
      draft: '草稿',
      active: '生效',
      paused: '暂停',
      stopped: '已停止',
      exhausted: '已到期',
      discarded: '已丢弃',
      superseded: '已被取代',
    })
  })

  it.each([
    [{ label: '月报', author: { kind: 'human' } }, '月报'],
    [{ label: null, author: { kind: 'human' } }, '你建的日程'],
    [{ label: null, author: { kind: 'agent', session: 's-1' } }, 'agent 建的日程'],
    [{ label: null, author: { kind: 'system' } }, '系统的日程'],
  ] as const)('a schedule %o is named %s, never as unnamed', (schedule, name) => {
    expect(scheduleName(schedule)).toBe(name)
  })

  it.each([
    [{ kind: 'human' }, '你'],
    [{ kind: 'system' }, '系统'],
  ] as const)('the author %o reads as %s', (author, text) => {
    expect(authorText(author)).toBe(text)
  })

  it('a session is named by its title, or as a session; never by its reference', () => {
    expect(sessionText('帮我建一个月报日程')).toBe('会话「帮我建一个月报日程」')
    expect(sessionText('草稿箱里的海报我又改了一处。把现在这一稿也存一版')).toBe(
      '会话「草稿箱里的海报我又改了一处。把…」',
    )
    expect(sessionText(null)).toBe('一个会话')
    expect(sessionText(undefined)).toBe('一个会话')
    expect(sessionText('')).toBe('一个会话')
  })

  it.each([
    ['2026-11-30T17:00:00', '2026-11-30 17:00'],
    ['2026-11-30T09:00:30', '2026-11-30 09:00:30'],
    ['2026-11-30T09:30:00', '2026-11-30 09:30'],
  ])('the local time %s reads as %s; only whole-minute seconds are dropped', (local, text) => {
    expect(localText(local)).toBe(text)
  })

  it('the next time of a schedule in effect reads as its local time, or says there is none; a blocked one says none', () => {
    const at = undefined as never
    const next = { at, local: '2026-11-30T17:00:00', calendar: null, version: null }
    expect(nextText({ control: 'active', standing: 'ready', next })).toBe('2026-11-30 17:00')
    expect(nextText({ control: 'active', standing: 'ready', next: null })).toBe('没有下一次')
    expect(nextText({ control: 'active', standing: 'blocked', next })).toBeUndefined()
    expect(nextText({ control: 'active', standing: 'terminallyInvalidated', next })).toBeUndefined()
  })

  it.each([
    ['draft', '草稿还没生效，不会到点。'],
    ['paused', '暂停中，恢复之前不会到点。'],
    ['stopped', '已停止，不会再到点。'],
    ['exhausted', '已到期，不会再到点。'],
    ['discarded', '已丢弃，不会再到点。'],
    ['superseded', '已被取代，不会再到点。'],
  ] as const)(
    'a %s schedule writes no next time, its state says it, and says once why nothing is planned',
    (control, unplanned) => {
      const at = undefined as never
      const stale = { at, local: '2026-11-30T17:00:00', calendar: null, version: null }
      expect(nextText({ control, standing: 'blocked', next: stale })).toBeUndefined()
      expect(nextText({ control, standing: 'ready', next: null })).toBeUndefined()
      expect(unplannedText(control)).toBe(unplanned)
    },
  )

  it('a schedule in effect has planned times', () => {
    expect(unplannedText('active')).toBeUndefined()
  })

  it.each([
    ['succeeded', null, '用时 12 分钟'],
    ['failed', 'exit-1', '用时 12 分钟'],
    ['cancelled', null, '用时 12 分钟'],
    ['failed', 'interrupted', '服务停了，被中断'],
  ] as const)('a run that ended %s for %s says %s', (outcome, reason, fact) => {
    const moment = (text: string) => {
      const parsed = parseInstant(text)
      if (!parsed.ok) throw new Error(text)
      return parsed.value
    }
    const row = {
      reason: 'accepted',
      job: {
        state: 'concluded',
        outcome,
        reason,
        origin: 'due',
        startedAt: moment('2026-11-27T09:00:00Z'),
        endedAt: moment(reason === 'interrupted' ? '2026-11-30T09:00:00Z' : '2026-11-27T09:12:00Z'),
      },
    } as unknown as SlotRow
    expect(slotFact(row, 0)).toBe(fact)
  })

  it('a Job that waits says what it waits for: an earlier run, or its session to be quiet', () => {
    const waiting = { state: 'waiting', outcome: null, stop: 'none' } as const
    expect([
      jobWord({ ...waiting, reason: null }),
      jobWord({ ...waiting, reason: 'session-busy' }),
    ]).toEqual([
      { word: '等前一次', tone: 'neutral' },
      { word: '等会话空', tone: 'neutral' },
    ])
  })

  it('a run not started says nothing of its time; one still running says how long it has run', () => {
    const moment = (text: string) => {
      const parsed = parseInstant(text)
      if (!parsed.ok) throw new Error(text)
      return parsed.value
    }
    const job = { state: 'accepted', outcome: null, reason: null, origin: 'due' }
    const waiting = { reason: 'accepted', job: { ...job, startedAt: null, endedAt: null } }
    expect(slotFact(waiting as unknown as SlotRow, 0)).toBe('')
    const started = moment('2026-11-27T09:00:00Z')
    const running = {
      reason: 'accepted',
      job: { ...job, state: 'running', origin: 'catchUp', startedAt: started, endedAt: null },
    }
    const now = Date.parse('2026-11-27T09:25:00Z')
    expect(slotFact(running as unknown as SlotRow, now)).toBe('补跑 · 已跑 25 分钟')
  })

  it.each([
    [{ control: 'active', standing: 'ready' }, undefined],
    [
      { control: 'active', standing: 'blocked' },
      { word: '暂时受阻', tone: 'caution' },
    ],
    [
      { control: 'active', standing: 'terminallyInvalidated' },
      { word: '永久失效', tone: 'danger' },
    ],
    [
      { control: 'draft', standing: 'ready' },
      { word: '草稿', tone: 'neutral' },
    ],
    [
      { control: 'paused', standing: 'blocked' },
      { word: '暂停', tone: 'neutral' },
    ],
    [
      { control: 'stopped', standing: 'terminallyInvalidated' },
      { word: '已停止', tone: 'neutral' },
    ],
  ] as const)('a schedule %o is noted as %o', (state, note) => {
    expect(stateNote(state)).toEqual(note)
  })
})

describe('why a schedule cannot run now', () => {
  it.each([
    [['carrier-missing:notification'], '它要发通知，通知现在用不了'],
    [['carrier-missing:aims'], '现在没有能给它设目的的能力'],
    [['carrier-missing:program:backup'], '它要跑的程序「backup」现在不在'],
    [['carrier-missing:agent'], '现在没有能做这件事的地方'],
    [['something-else'], '它暂时不能运行'],
    [
      ['carrier-missing:aims', 'carrier-missing:notification', 'carrier-missing:aims'],
      '现在没有能给它设目的的能力；它要发通知，通知现在用不了',
    ],
  ])(
    '%j is told as what is missing, once each, and what becomes of the times that pass',
    (reasons, said) => {
      expect(blockedText(reasons)).toBe(`${said}。恢复之后，受阻期间的几次算作错过。`)
    },
  )
})

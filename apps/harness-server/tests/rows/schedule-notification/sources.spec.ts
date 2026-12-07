import { sourceProblem } from '@omne-harness/notification-contract'
import { describe, expect, it } from 'vitest'
import { SCHEDULE_SOURCES } from '../../../src/rows/schedule-notification/sources.ts'

describe('the sources of the schedule', () => {
  it('each holds as a source Notification takes', () => {
    expect(SCHEDULE_SOURCES.map(source => sourceProblem(source))).toEqual([null, null, null])
  })

  it('names, types, who may subscribe and be named, and the defaults', () => {
    const table = SCHEDULE_SOURCES.map(source => ({
      source: source.name,
      label: source.label,
      types: source.types.map(type => [
        type.name,
        type.label,
        type.kind.kind,
        type.subject.presence,
        type.subscribable,
        type.nameable,
        type.defaults,
        type.external,
      ]),
    }))
    const both = ['person', 'agent']
    const job = (name: string, label: string, person: string) => [
      name,
      label,
      'event',
      'required',
      both,
      [],
      { person, agent: 'off' },
      false,
    ]
    expect(table).toEqual([
      {
        source: 'schedule.jobs',
        label: '作业',
        types: [
          job('started', '作业开始', 'off'),
          job('succeeded', '作业成功', 'weak'),
          job('failed', '作业失败', 'strong'),
          job('cancelled', '作业取消', 'weak'),
          job('blocked', '作业受阻', 'strong'),
          [
            'result.notify',
            '成果到了，提醒我',
            'event',
            'required',
            both,
            ['person'],
            { person: 'strong', agent: 'off' },
            false,
          ],
          [
            'result.inbox',
            '成果到了',
            'event',
            'required',
            both,
            ['person'],
            { person: 'weak', agent: 'off' },
            false,
          ],
          [
            'archive.awaiting',
            '归档等确认',
            'standing',
            'required',
            ['person'],
            [],
            { person: 'strong', agent: 'off' },
            false,
          ],
        ],
      },
      {
        source: 'schedule.reminders',
        label: '提醒',
        types: [
          [
            'due',
            '到点提醒',
            'event',
            'required',
            ['person'],
            ['person'],
            { person: 'strong', agent: 'off' },
            false,
          ],
        ],
      },
      {
        source: 'schedule.handoffs',
        label: '定时交接',
        types: [
          [
            'report',
            '交接的报告',
            'event',
            'required',
            ['agent'],
            ['agent'],
            { person: 'off', agent: 'off' },
            false,
          ],
        ],
      },
    ])
  })
})

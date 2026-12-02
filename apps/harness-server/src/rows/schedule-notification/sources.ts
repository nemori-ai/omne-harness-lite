import {
  eventTypeNameSchema,
  sourceNameSchema,
  type EventTypeDeclaration,
  type Level,
  type SourceDeclaration,
} from '@omne-harness/notification-contract'

const SCHEDULE = '哪一份安排'

const event = (
  name: string,
  label: string,
  description: string,
  over: Pick<EventTypeDeclaration, 'subject' | 'subscribable' | 'nameable'> &
    Readonly<{ person: Level; agent: Level }>,
): EventTypeDeclaration => ({
  name: eventTypeNameSchema.parse(name),
  label,
  description,
  kind: { kind: 'event' },
  subject: over.subject,
  subscribable: over.subscribable,
  nameable: over.nameable,
  defaults: { person: over.person, agent: over.agent },
  external: false,
})

const job = (name: string, label: string, description: string, person: Level) =>
  event(name, label, description, {
    subject: { presence: 'required', hint: '哪一份安排；不属于安排的作业写作业自己' },
    subscribable: ['person', 'agent'],
    nameable: [],
    person,
    agent: 'off',
  })

/** What happens to a Job of the schedule, told once each time it really happens. */
export const SCHEDULE_JOBS: SourceDeclaration = {
  name: sourceNameSchema.parse('schedule.jobs'),
  label: '作业',
  types: [
    job(
      'started',
      '作业开始',
      '一份作业开始执行了。对象是它所属的安排，不属于安排时是作业自己。',
      'off',
    ),
    job('succeeded', '作业成功', '一份作业执行完并成功了。对象是它所属的安排或作业自己。', 'weak'),
    job(
      'failed',
      '作业失败',
      '一份作业执行失败了，内容写原因。对象是它所属的安排或作业自己。',
      'strong',
    ),
    job(
      'cancelled',
      '作业取消',
      '一份作业被取消了，不再执行。对象是它所属的安排或作业自己。',
      'weak',
    ),
    job(
      'blocked',
      '作业受阻',
      '一份作业到点却缺它要的东西，开不了工；只在第一次受阻时说。对象是它所属的安排或作业自己。',
      'strong',
    ),
  ],
}

/** A reminder of the schedule coming due, named to its owner. */
export const SCHEDULE_REMINDERS: SourceDeclaration = {
  name: sourceNameSchema.parse('schedule.reminders'),
  label: '提醒',
  types: [
    event('due', '到点提醒', '所有者定的一条提醒到点了，内容是所有者给的内容。对象是这份安排。', {
      subject: { presence: 'required', hint: SCHEDULE },
      subscribable: ['person'],
      nameable: ['person'],
      person: 'strong',
      agent: 'off',
    }),
  ],
}

/** What a timed handoff reports to the agent of the master session it returns to: only the named one gets it, so no agent has it by default. */
export const SCHEDULE_HANDOFFS: SourceDeclaration = {
  name: sourceNameSchema.parse('schedule.handoffs'),
  label: '定时交接',
  types: [
    event('report', '交接的报告', '一次定时交接做完后交给点名的 agent 的报告。对象是这份安排。', {
      subject: { presence: 'required', hint: SCHEDULE },
      subscribable: ['agent'],
      nameable: ['agent'],
      person: 'off',
      agent: 'off',
    }),
  ],
}

export const SCHEDULE_SOURCES: readonly SourceDeclaration[] = [
  SCHEDULE_JOBS,
  SCHEDULE_REMINDERS,
  SCHEDULE_HANDOFFS,
]

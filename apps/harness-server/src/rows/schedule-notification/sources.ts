import {
  eventTypeNameSchema,
  sourceNameSchema,
  type EventTypeDeclaration,
  type Level,
  type SourceDeclaration,
} from '@omne-harness/notification-contract'

const SCHEDULE = '哪一份安排'
const JOB_SUBJECT = '哪一份安排；不属于安排的作业写作业自己'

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
    subject: { presence: 'required', hint: JOB_SUBJECT },
    subscribable: ['person', 'agent'],
    nameable: [],
    person,
    agent: 'off',
  })

/** A Job's published result, named to the audience of its result policy: only people can be named, and no agent gets it by default. */
const result = (name: string, label: string, description: string, person: Level) =>
  event(name, label, description, {
    subject: { presence: 'required', hint: JOB_SUBJECT },
    subscribable: ['person', 'agent'],
    nameable: ['person'],
    person,
    agent: 'off',
  })

export const ARCHIVE_AWAITING = eventTypeNameSchema.parse('archive.awaiting')
export const ARCHIVE_AWAITING_KEY = 'schedule.archive-awaiting'

/** What happens to a Job of the schedule, told once each time it really happens; and the archive of a schedule an agent made, open while it waits for its owner. */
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
    result(
      'result.notify',
      '成果到了，提醒我',
      '一份作业的成果发布了，成果政策要求提醒；点名给成果的受众。对象是它所属的安排或作业自己。',
      'strong',
    ),
    result(
      'result.inbox',
      '成果到了',
      '一份作业的成果发布了，成果政策要求放进收件箱；点名给成果的受众。对象是它所属的安排或作业自己。',
      'weak',
    ),
    {
      name: ARCHIVE_AWAITING,
      label: '归档等确认',
      description:
        'agent 建的一份安排要把每期的成果归档，等所有者在这份安排上确认一次；确认之前各期的归档等着，确认之后补上。对象是这份安排。',
      kind: { kind: 'standing', binding: ARCHIVE_AWAITING_KEY },
      subject: { presence: 'required', hint: SCHEDULE },
      subscribable: ['person'],
      nameable: [],
      defaults: { person: 'strong', agent: 'off' },
      external: false,
    },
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

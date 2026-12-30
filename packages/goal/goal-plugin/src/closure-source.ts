import {
  eventTypeNameSchema,
  sourceNameSchema,
  type SourceDeclaration,
} from '@omne-harness/notification-contract'

/** That a goal of a session settled, or that it waits for its person: told once each time. */
export const GOAL_CLOSURES: SourceDeclaration = {
  name: sourceNameSchema.parse('goal.closures'),
  label: '目标',
  types: [
    {
      name: eventTypeNameSchema.parse('closed'),
      label: '收场了',
      description: '一个会话的目标收场了，内容写收场的结局与目标的目的。对象是那个会话。',
      kind: { kind: 'event' },
      subject: { presence: 'required', hint: '哪个会话的目标', agent: true },
      subscribable: ['person', 'agent'],
      nameable: [],
      defaults: { person: 'weak', agent: 'off' },
      external: false,
    },
    {
      name: eventTypeNameSchema.parse('waits'),
      label: '等你定',
      description: '一个会话的目标停下来等人，或只差人确认，内容写为什么。对象是那个会话。',
      kind: { kind: 'event' },
      subject: { presence: 'required', hint: '哪个会话的目标', agent: true },
      subscribable: ['person', 'agent'],
      nameable: [],
      defaults: { person: 'weak', agent: 'off' },
      external: false,
    },
  ],
}

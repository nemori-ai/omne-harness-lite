import {
  eventTypeNameSchema,
  sourceNameSchema,
  type EventTypeDeclaration,
  type SourceDeclaration,
} from '@omne-harness/notification-contract'

const event = (name: string, label: string, description: string): EventTypeDeclaration => ({
  name: eventTypeNameSchema.parse(name),
  label,
  description,
  kind: { kind: 'event' },
  subject: { presence: 'required', hint: '被派出的是哪一份 Agent 定义' },
  subscribable: ['person', 'agent'],
  nameable: [],
  defaults: { person: 'weak', agent: 'off' },
  external: false,
})

/** What a dispatch ends with, told once when it really ends. */
export const DISPATCH_REPORTS: SourceDeclaration = {
  name: sourceNameSchema.parse('dispatch.reports'),
  label: '派发',
  types: [
    event(
      'delivered',
      '交付了',
      '一次派发交回了报告，内容是报告的正文。对象是被派出的那份 Agent 定义，位置是被派出的会话。',
    ),
    event(
      'failed',
      '失败了',
      '一次派发失败了，没有报告，内容写原因。对象是被派出的那份 Agent 定义，位置是被派出的会话。',
    ),
  ],
}

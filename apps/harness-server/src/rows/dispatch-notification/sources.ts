import {
  eventTypeNameSchema,
  sourceNameSchema,
  type EventTypeDeclaration,
  type SourceDeclaration,
} from '@omne-harness/notification-contract'

const event = (
  name: string,
  label: string,
  description: string,
  defaults: EventTypeDeclaration['defaults'] = { person: 'weak', agent: 'off' },
): EventTypeDeclaration => ({
  name: eventTypeNameSchema.parse(name),
  label,
  description,
  kind: { kind: 'event' },
  subject: { presence: 'required', hint: '被派出的是哪一份 Agent 定义' },
  subscribable: ['person', 'agent'],
  nameable: [],
  defaults,
  external: false,
})

const UNHEARD = { person: 'off', agent: 'off' } as const

/** What a dispatch ends with, told once when it really ends. An inner step of a workflow has types of its own, which nobody hears without asking. */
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
    event(
      'step-delivered',
      '内部步骤交付了',
      '一次动态工作流内部的派发交回了报告，不论第几层；工作流自己做完另有「交付了」。内容、对象与位置同「交付了」。',
      UNHEARD,
    ),
    event(
      'step-failed',
      '内部步骤失败了',
      '一次动态工作流内部的派发失败了，不论第几层；工作流自己失败另有「失败了」。内容、对象与位置同「失败了」。',
      UNHEARD,
    ),
  ],
}

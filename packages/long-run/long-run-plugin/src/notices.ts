import type { LongRunNotices } from '@omne-harness/long-run'
import {
  eventTypeNameSchema,
  sourceNameSchema,
  type NotificationSending,
  type SourceDeclaration,
} from '@omne-harness/notification-contract'
import type { LongRunHost } from './host.ts'

/** That the work of a conversation stopped with something asked still open. What a person has to answer goes on a card, never here. */
export const LONG_RUN_STUCK: SourceDeclaration = {
  name: sourceNameSchema.parse('long-run.stuck'),
  label: '长程',
  types: [
    {
      name: eventTypeNameSchema.parse('stopped'),
      label: '停了，还没做完',
      description: '一段开了长程的对话停下来了，还有几条没办到，内容写是哪几条。对象是那段对话。',
      kind: { kind: 'event' },
      subject: { presence: 'required', hint: '哪段对话', agent: true },
      subscribable: ['person', 'agent'],
      nameable: [],
      defaults: { person: 'weak', agent: 'off' },
      external: false,
    },
  ],
}

/** Sent again, a notice is recalled by its identity instead of coming twice. One nobody will take is settled. */
export function createNotices(
  tell: LongRunHost['tell'],
  sending: () => NotificationSending | undefined,
  conversation: (tenant: string, session: string) => Promise<string>,
): LongRunNotices {
  return {
    async stuck(tenant, { session, id, text, at }) {
      const [title = '停了，还没做完', ...rest] = text.split('\n')
      const answer = await tell(sending(), {
        tenant,
        source: LONG_RUN_STUCK.name,
        eventId: id,
        type: 'stopped',
        subject: session,
        place: await conversation(tenant, session),
        at,
        title: title.replace(/：$/u, ''),
        body: rest.join('\n'),
        locator: { kind: 'session', ref: session },
        named: [],
      })
      return answer.kind === 'taken' || answer.kind === 'refused' ? 'settled' : 'unknown'
    },
  }
}

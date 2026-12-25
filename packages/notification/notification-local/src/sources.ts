import {
  eventTypeNameSchema,
  recipientKey,
  sourceNameSchema,
  type Destination,
  type RecipientRef,
  type StrategyFailure,
  type SourceDeclaration,
  type StandingItem,
} from '@omne-harness/notification-contract'

const postType = (name: string, label: string, use: string, person: 'weak' | 'strong') => ({
  name: eventTypeNameSchema.parse(name),
  label,
  description: `一个 agent 写给人或别的 agent 看的一条${use}。对象是写它的那个 agent。`,
  kind: { kind: 'event' as const },
  subject: { presence: 'required' as const, hint: '写这一条的 agent 的引用', agent: true as const },
  subscribable: ['person' as const, 'agent' as const],
  nameable: ['person' as const, 'agent' as const],
  defaults: { person, agent: 'off' as const },
  external: false,
})

export const AGENT_POST_TYPES = { urgent: 'urgent', routine: 'routine' } as const

/** What an agent writes for people, or for other agents that subscribed to it: an urgent one, strong for people by default, and a routine one, weak. */
export const AGENT_POSTS: SourceDeclaration = {
  name: sourceNameSchema.parse('agent.posts'),
  label: 'Agent 写的',
  types: [
    postType(AGENT_POST_TYPES.urgent, '要紧的一条', '要人尽快知道的事', 'strong'),
    postType(AGENT_POST_TYPES.routine, '例行的一条', '例行的内容，例如定期的报告', 'weak'),
  ],
}

const SYSTEM = sourceNameSchema.parse('notification.system')
const DELIVERY_BLOCKED = eventTypeNameSchema.parse('delivery-blocked')
const STRATEGY_UNAVAILABLE = eventTypeNameSchema.parse('strategy-unavailable')

/** The standing items of this group itself. */
export const NOTIFICATION_SYSTEM: SourceDeclaration = {
  name: SYSTEM,
  label: '通知',
  types: [
    {
      name: DELIVERY_BLOCKED,
      label: '投递受阻',
      description: '通知推不到某个投递去处。通知仍在收件箱里。',
      kind: { kind: 'standing', binding: 'notification.delivery-blocked' },
      subject: { presence: 'required', hint: '受阻的投递去处' },
      subscribable: ['person'],
      nameable: [],
      defaults: { person: 'weak', agent: 'off' },
      external: false,
    },
    {
      name: STRATEGY_UNAVAILABLE,
      label: '策略不可用',
      description: '某个收件人选的注意力策略这一次答不出，通知照缺省策略提醒。',
      kind: { kind: 'standing', binding: 'notification.strategy-unavailable' },
      subject: { presence: 'required', hint: '策略不可用的收件人' },
      subscribable: ['person'],
      nameable: [],
      defaults: { person: 'weak', agent: 'off' },
      external: false,
    },
  ],
}

type Failed = Readonly<{ recipient: RecipientRef; failure: StrategyFailure }>

type NameOf = (name: string) => string | undefined
const NO_NAME: NameOf = () => undefined
const HAN = /[一-鿿]/u

/** One standing item for each recipient whose kind failed; it leaves when the failure is cleared. The kind is said
 * by its title, a reason only when it is written for a person. */
export function unavailableItems(
  failures: readonly Failed[],
  titleOf: NameOf = NO_NAME,
): StandingItem[] {
  return failures.map(({ recipient, failure }) => {
    const subject = recipientKey(recipient)
    const who = recipient.kind === 'person' ? '你' : `agent「${recipient.ref}」`
    const title = titleOf(failure.kind)
    const which = title === undefined ? '提醒方式' : `提醒方式「${title}」`
    const why = HAN.test(failure.reason) ? `：${failure.reason}` : ''
    return {
      id: `strategy-unavailable:${subject}`,
      source: SYSTEM,
      type: STRATEGY_UNAVAILABLE,
      subject,
      title: `${who}选的${which}用不了${why}，现在照默认的方式提醒`,
      locator: null,
      since: failure.at,
    }
  })
}

/** The standing items for the destinations that are blocked now: what this group publishes about itself. A
 * destination is said by its channel's label; one whose channel is gone, as a destination. */
export function blockedItems(
  destinations: readonly Destination[],
  labelOf: NameOf = NO_NAME,
): StandingItem[] {
  return destinations.flatMap(destination => {
    if (destination.blockedSince === null) return []
    const subject = JSON.stringify([recipientKey(destination.recipient), destination.id])
    const label = labelOf(destination.channel)
    return [
      {
        id: `delivery-blocked:${subject}`,
        source: SYSTEM,
        type: DELIVERY_BLOCKED,
        subject,
        title: label === undefined ? '通知推不到一个去处' : `通知推不到「${label}」`,
        locator: null,
        since: destination.blockedSince,
      },
    ]
  })
}

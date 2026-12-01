import type {
  NotificationDestinationBody,
  NotificationSourceBody,
  NotificationStrategyBody,
  NotificationSubscriptionBody,
  TieredParamsBody,
} from '@omne-harness/notification-protocol'
import { treeOf } from '../../src/model/json-tree.ts'
import { instant } from './entries.ts'

export const AT = instant('2026-11-30T00:00:00.000Z')

export const eventType = (
  name: string,
  more: Partial<NotificationSourceBody['types'][number]> = {},
): NotificationSourceBody['types'][number] => ({
  name,
  label: `类型 ${name}`,
  description: '',
  kind: 'event',
  subject: { presence: 'optional', hint: '' },
  subscribable: ['person', 'agent'],
  nameable: ['person'],
  defaults: { person: 'weak', agent: 'off' },
  external: false,
  ...more,
})

export const SOURCES: readonly NotificationSourceBody[] = [
  {
    name: 'demo.things',
    label: '演示的来源',
    types: [
      eventType('done'),
      eventType('agents-only', { subscribable: ['agent'] }),
      eventType('waiting', { kind: 'standing', defaults: { person: 'strong', agent: 'off' } }),
    ],
  },
]

export const subscription = (
  type: string,
  scope: NotificationSubscriptionBody['scope'],
  level: NotificationSubscriptionBody['level'],
  more: Partial<NotificationSubscriptionBody> = {},
): NotificationSubscriptionBody => ({
  recipient: { kind: 'person' },
  source: 'demo.things',
  type,
  scope,
  level,
  note: null,
  term: { kind: 'standing' },
  creator: { kind: 'human' },
  expired: false,
  ...more,
})

export const TIERED: TieredParamsBody = {
  strong: { kind: 'now' },
  batches: [{ name: 'daily', schedule: { kind: 'every', minutes: 60 }, boundMs: 0 }],
  assign: [],
  quiet: [],
  holdWhenBusy: false,
  rate: null,
  remind: null,
  debounceMs: 0,
}

export const strategyBody = (
  params: unknown = TIERED,
  more: Partial<NotificationStrategyBody> = {},
  kind = 'notification.tiered',
): NotificationStrategyBody => ({
  chosen: null,
  effective: { kind, params: treeOf(params), revision: 1, since: AT },
  focus: false,
  ceiling: null,
  failure: null,
  ...more,
})

export const destination = (
  id: string,
  more: Partial<NotificationDestinationBody> = {},
): NotificationDestinationBody => ({
  recipient: { kind: 'person' },
  id,
  channel: 'mail',
  address: 'a@example.com',
  minLevel: 'strong',
  builtin: false,
  blockedSince: null,
  state: 'enabled',
  ...more,
})

export const CHANNELS = [{ name: 'mail', label: '邮件', leavesSystem: true, addressHint: '' }]

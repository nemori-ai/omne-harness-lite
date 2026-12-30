import type { NotificationSummaryBody } from '@omne-harness/notification-protocol'
import {
  defineChoicePoint,
  defineRenderPoint,
  type RenderPoint,
} from '@omne-harness/shell-contract'

/** What waits for the person in one place: how many, when the newest came, and what the block says of it while it is closed. */
export type PlaceWaiting = Readonly<{
  place: string | null
  count: number
  at: number
  line: string
}>

/** `unreadable`: what waits cannot be read now, said in `why`; it is never taken for nothing waiting. */
export type PlaceWaitings =
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'read'; places: readonly PlaceWaiting[] }>
  | Readonly<{
      kind: 'unreadable'
      why: string
      again: () => void
      /** What was read before, still there to answer. */
      places?: readonly PlaceWaiting[]
    }>

export type PlaceItemsSays = Readonly<{
  subscribe: (tenant: string, listener: () => void) => () => void
  waiting: (tenant: string) => PlaceWaitings
}>

/** The place a drawing draws what waits in; null: what belongs to no conversation. */
export type PlaceItemsSubject = Readonly<{ place: string | null }>

export const PLACE_ITEMS = 'notification.place-items'
/** The one key of the point: the inbox of the person the tenant is. */
export const PLACE_ITEMS_OF_PERSON = 'person'

/** Where another domain puts what waits for the person into the blocks of the notification page. */
export const placeItems = defineChoicePoint<PlaceItemsSubject, PlaceItemsSays>({
  name: PLACE_ITEMS,
  title: '通知页里等着人的事',
  summary:
    'What waits for the person, put into the blocks of the notification page: one block for each conversation, and what waits comes first in its block.',
  key: 'person: the inbox of the person the tenant is',
  subject:
    'place: the conversation whose block is drawn, or null for what belongs to none; draw all that waits there, and nothing when nothing does',
  example: [
    '{"point":"notification.place-items","key":"person","id":"checks","title":"检查结果","module":"checks.js","export":"checks"}',
    'checks.js:',
    "export const checks = ({ React }) => ({ id: 'checks', title: '检查结果',",
    '  subscribe: () => () => undefined,',
    "  waiting: () => ({ kind: 'read', places: [{ place: null, count: 1, at: 0, line: '有一项检查没过' }] }),",
    "  render: ({ subject }) => subject.place === null ? React.createElement('p', null, '有一项检查没过') : null })",
  ].join('\n'),
  carries: {
    subscribe: {
      shape: {
        kind: 'function',
        takes: [
          { name: 'tenant', shape: { kind: 'text' } },
          { name: 'listener', shape: { kind: 'function', takes: [], gives: { kind: 'null' } } },
        ],
        gives: { kind: 'function', takes: [], gives: { kind: 'null' } },
      },
      says: 'calls the listener whenever what waits may have changed, and answers what stops it',
    },
    waiting: {
      shape: {
        kind: 'function',
        takes: [{ name: 'tenant', shape: { kind: 'text' } }],
        gives: { kind: 'json' },
      },
      says: '{ kind: "read", places: [{ place, count, at, line }] }: for each place how many wait, when the newest came in milliseconds, and the line its block shows while closed; { kind: "reading" }; or { kind: "unreadable", why, again(), places: what was read before }',
    },
  },
})

/** One notification of the inbox, as the protocol gives it. */
export type NotificationEntrySubject = NotificationSummaryBody

export const NOTIFICATION_ENTRY = 'notification.entry'

/** The point on the server's tree whose keys are the names of the registered sources. */
export const NOTIFICATION_SOURCES = 'notification.sources'

/** Where the domain of a source draws the rows of its own notifications. */
export const notificationEntry: RenderPoint<NotificationEntrySubject> = defineRenderPoint({
  name: NOTIFICATION_ENTRY,
  title: '一条通知的画法',
  key: 'the name of the source, as the server registers it on notification.sources: OmneExtensionPoints show notification.sources lists the names',
  summary: 'How a row of the notification inbox is drawn, by the source of the notification.',
  keysFrom: NOTIFICATION_SOURCES,
  subject:
    'one notification of the inbox: source and event; recipient; sequence; type; title; level, which is weak or strong; cause; acceptedAt; marks, with seenAt, resolved and supersededBy',
  example: [
    '{"point":"notification.entry","key":"agent.posts","module":"post-row.js","export":"row"}',
    'post-row.js:',
    'export const row = ({ React }) => ({ subject }) =>',
    "  React.createElement('div', null, React.createElement('strong', null, subject.title), ' ' + subject.level)",
  ].join('\n'),
})

export type ObjectPickerSubject = Readonly<{
  tenant: string
  type: string
  picked: string | null
  pick: (subject: string) => void
}>

export const NOTIFICATION_OBJECT_PICKER = 'notification.object-picker'

/** Where the domain of a source draws how a person picks one object of it to subscribe to. */
export const notificationObjectPicker: RenderPoint<ObjectPickerSubject> = defineRenderPoint({
  name: NOTIFICATION_OBJECT_PICKER,
  title: '挑一个对象来订',
  key: 'the name of the source, as the server registers it on notification.sources: OmneExtensionPoints show notification.sources lists the names',
  summary:
    'How a person picks one object of a source, to subscribe to the events about that object alone, and how an object picked before is named. A source with no picker can only be subscribed to as a whole.',
  keysFrom: NOTIFICATION_SOURCES,
  subject:
    'tenant, the tenant the person is, as text; type, the name of the event type being subscribed to; picked, null where the person is to pick, or the subject of an object picked before, which the drawing then names for a person; and pick(subject), which hands back the subject of the object the person chose, as the source writes it on its events',
  example: [
    '{"point":"notification.object-picker","key":"agent.posts","module":"pick-session.js","export":"pick"}',
    'pick-session.js:',
    'export const pick = ({ React }) => ({ subject }) =>',
    "  React.createElement('button', { onClick: () => subject.pick('ses_1') }, subject.picked ?? '挑一个')",
  ].join('\n'),
})

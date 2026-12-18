import type { NotificationSummaryBody } from '@omne-harness/notification-protocol'
import {
  definePoint,
  defineRenderPoint,
  type Point,
  type RenderPoint,
} from '@omne-harness/shell-contract'

/** What a section in the panel is about: the inbox of the person the tenant is. */
export type InboxSubject = Readonly<{ recipient: 'person' }>

export const INBOX_SECTIONS = 'notification.inbox-sections'

/** Where another domain puts a section into the notification panel, under the notifications. */
export const inboxSections: Point<InboxSubject> = definePoint({
  name: INBOX_SECTIONS,
  title: '通知面板的栏',
  summary: 'The sections other domains put into the notification page, under the notifications.',
  subject: {
    encode: subject => subject.recipient,
    decode: text => (text === 'person' ? { recipient: text } : undefined),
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
    '{"point":"notification.entry","key":"owner.posts","module":"post-row.js","export":"row"}',
    'post-row.js:',
    '// Render real text and elements directly (e.g. <em> for italic title) rather than CSS ::before pseudo-elements:',
    'export const row = ({ React }) => ({ subject }) =>',
    "  React.createElement('div', null, '✎ ', React.createElement('em', null, subject.title))",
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

import {
  notificationProtocol,
  type NotificationProtocol,
} from '@omne-harness/notification-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { needPoint, needProtocol, type Reader, type ServiceKey } from '@omne-harness/shell-contract'
import { defineUiModule, type ShellService } from '@omne-harness/shell-contract/cordis'
import { InboxHub } from './model/inbox-hub.ts'
import {
  AGENT_POSTS_SOURCE,
  type NotificationSessionPicker,
  type SessionTitles,
} from './model/sessions.ts'
import { watchStrongArrivals } from './model/strong-arrivals.ts'
import { notificationEntry, notificationObjectPicker, placeItems } from './points.ts'
import { InboxPage } from './view/inbox-page.tsx'
import { waitingOffer } from './view/use-waitings.ts'
import { PostRow } from './view/post-row.tsx'
import { SessionObjectPicker } from './view/session-object-picker.tsx'
import { UnresolvedBadge } from './view/unresolved-badge.tsx'
import { notificationParts } from './parts.ts'

export const PAGE_ID = 'notifications'
export const PAGE_ORDER = 11

function contribute(
  shell: ShellService,
  hub: InboxHub,
  options: NotificationUiOptions,
  titles: Reader<SessionTitles> | undefined,
  openSession: ((session: string) => void) | undefined,
): void {
  const targets = options.targets ?? {}
  const offer = waitingOffer(shell)
  shell.contribute('pages', {
    id: PAGE_ID,
    title: '通知',
    order: PAGE_ORDER,
    icon: 'mail',
    badge: ({ scope }) =>
      scope === undefined ? null : <UnresolvedBadge hub={hub} tenant={scope} />,
    render: ({ scope, subject }) =>
      scope === undefined ? null : (
        <InboxPage
          hub={hub}
          tenant={scope}
          offer={offer}
          openPlace={openSession}
          row={(entry, generic) => notificationEntry.draw(shell, entry.source, entry, generic)}
          picker={(source, picked, none) =>
            notificationObjectPicker.draw(shell, source, picked, none)
          }
          titles={titles}
          locate={locator => {
            const target = Object.hasOwn(targets, locator.kind)
              ? targets[locator.kind]?.(locator.ref)
              : undefined
            return (
              target && {
                name: target.name ?? '到那里去看',
                go: () => shell.navigate(target.page, target.subject),
              }
            )
          }}
          {...(subject !== undefined && { focus: subject })}
        />
      ),
  })
}

/** What the assembly hands in: where the sessions of a tenant are listed, as the session interface provides it. Without it the posts of agents can only be subscribed to as a whole. */
export type NotificationUiOptions = Readonly<{
  sessions?: ServiceKey<NotificationSessionPicker>
  /** Where the titles of a tenant's sessions are read, to name a block and the session an agent posted from. */
  sessionTitles?: ServiceKey<SessionTitles>
  /** By the kind of a locator: the page, the subject on it, and what going there is called. */
  targets?: Readonly<
    Record<string, (ref: string) => Readonly<{ page: string; subject?: string; name?: string }>>
  >
}>

/** The notification page with its count, its page is there always, its count only while `notification/v2` is served. */
export function createNotificationUiModule(options: NotificationUiOptions = {}) {
  return defineUiModule({
    name: 'notification-ui',
    needs: {
      notification: needProtocol<ClientOf<NotificationProtocol>>(notificationProtocol),
      sessions: needPoint(options.sessions, { optional: true }),
      sessionTitles: needPoint(options.sessionTitles, { optional: true }),
    },
    apply(shell, { notification: client, sessions, sessionTitles }) {
      const hub = new InboxHub({ client })
      for (const part of notificationParts) part.declare(shell)
      notificationEntry.declare(shell)
      notificationObjectPicker.declare(shell)
      placeItems.declare(shell)
      if (sessions !== undefined)
        notificationObjectPicker.put(shell, AGENT_POSTS_SOURCE, ({ subject }) => (
          <SessionObjectPicker sessions={sessions} subject={subject} />
        ))
      const toSession = options.targets?.['session']
      const open =
        toSession &&
        ((session: string) => {
          const target = toSession(session)
          shell.navigate(target.page, target.subject)
        })
      notificationEntry.put(shell, AGENT_POSTS_SOURCE, ({ scope, subject, generic }) =>
        scope === undefined ? (
          generic()
        ) : (
          <PostRow
            entry={subject}
            tenant={scope}
            generic={generic}
            titles={sessionTitles}
            open={open}
          />
        ),
      )
      contribute(shell, hub, options, sessionTitles, open)
      const stopArrivals = watchStrongArrivals({
        hub,
        scope: shell.scope,
        page: PAGE_ID,
        toast: toast => shell.toast(toast),
      })
      return () => {
        stopArrivals()
        hub.dispose()
      }
    },
  })
}

export const notificationUiModule = createNotificationUiModule()

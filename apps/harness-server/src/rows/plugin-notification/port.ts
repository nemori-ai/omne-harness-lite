import type { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import { ask } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  sourceNameSchema,
  tenantIdSchema,
  type Actor,
  type NotificationSending,
  type SendRequestInput,
} from '@omne-harness/notification-contract'
import {
  NOTIFICATION_SOURCES_POINT,
  notificationSendingKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { PORTS_POINT, type PortCaller, type PortItem } from '@omne-harness/plugin-host-local'
import { pluginOfFiber, type PortFactory } from '@omne-harness/plugin-protocol'

export const NOTIFICATIONS_PORT = 'notifications'

export type NotificationsPortDeps = Readonly<{
  sending(): NotificationSending | undefined
  /** Whether the one item of this source the tenant reads now was put by this plugin. */
  declaredBy(tenant: string, source: string, plugin: string): boolean
}>

const OWNER: Actor = { kind: 'owner' }

/** A source the plugin declared is sent as itself; any other is sent as the owner, so only the owner's own source passes. */
function actorOf(deps: NotificationsPortDeps, caller: PortCaller, input: unknown): Actor {
  const identity = (input as { identity?: { source?: unknown } } | null)?.identity
  const source = sourceNameSchema.safeParse(identity?.source)
  if (!source.success || !deps.declaredBy(caller.tenant, source.data, caller.plugin)) return OWNER
  return { kind: 'system', source: source.data }
}

function withDefaultTenant(input: unknown, tenant: string): unknown {
  if (typeof input !== 'object' || input === null) return input
  const identity = (input as { identity?: unknown }).identity
  if (typeof identity !== 'object' || identity === null) return input
  const record = identity as Record<string, unknown>
  if (record['tenant'] !== undefined) return input
  return { ...(input as Record<string, unknown>), identity: { ...record, tenant } }
}

/** Notification's own entry lent to plugins: one call sends one event as the caller, and Notification judges it as it judges any. */
export function notificationsPort(deps: NotificationsPortDeps): PortFactory<PortCaller> {
  return caller => ({
    async send(input) {
      const sending = deps.sending()
      const tenantId = tenantIdSchema.safeParse(caller.tenant)
      if (sending === undefined || !tenantId.success)
        return { outcome: 'unavailable', reason: 'notification is not there now' }
      const actor = actorOf(deps, caller, input)
      const context = { tenant: tenantId.data, subject: caller.principal, actor }
      const normalized = withDefaultTenant(input, tenantId.data)
      const answer = await sending.send(context, normalized as SendRequestInput)
      if (answer.kind === 'done') return { outcome: 'done', value: { recalled: answer.recalled } }
      if (answer.kind === 'refused') return { outcome: 'refused', reason: answer.reason }
      if (answer.kind === 'unknown') return { outcome: 'unknown' }
      return { outcome: 'unavailable', reason: 'notification cannot answer now' }
    },
  })
}

/** The deps as this release has them: the sending of now, and the registry of now read in the scope of the tenant. */
export const notificationsPortDeps = (ctx: Context): NotificationsPortDeps => ({
  sending: () => ctx.get(notificationSendingKey),
  declaredBy(tenant, source, plugin) {
    const registry = (ctx.get(dynamisKey) as DynamisService | undefined)?.registry()
    const scope = scopeOfLayer('tenant', tenant)
    const answer = registry && ask(registry, NOTIFICATION_SOURCES_POINT, source, scope)
    return answer?.kind === 'one' && pluginOfFiber(answer.entry.instance.fiber) === plugin
  },
})

export const notificationsPortEntry = (ctx: Context) => ({
  point: PORTS_POINT,
  key: NOTIFICATIONS_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${NOTIFICATIONS_PORT}@plugin-notification`,
  item: {
    make: notificationsPort(notificationsPortDeps(ctx)),
    methods: {
      send: {
        takes: {
          kind: 'object',
          fields: {
            identity: {
              shape: {
                kind: 'object',
                fields: {
                  tenant: {
                    shape: { kind: 'text' },
                    optional: true,
                    says: 'optional; defaults to this plugin tenant',
                  },
                  source: {
                    shape: { kind: 'text' },
                    says: 'a source this plugin declares on notification.sources, or owner.posts',
                  },
                  eventId: { shape: { kind: 'text' } },
                },
              },
            },
            event: {
              shape: {
                kind: 'object',
                fields: {
                  type: {
                    shape: { kind: 'text' },
                    says: 'an event type name declared on the source (or "post" for owner.posts)',
                  },
                  subject: {
                    shape: {
                      kind: 'one-of',
                      shapes: [{ kind: 'text' }, { kind: 'null' }],
                    },
                  },
                  alsoAbout: {
                    shape: { kind: 'array', item: { kind: 'text' } },
                    optional: true,
                  },
                  place: {
                    shape: { kind: 'one-of', shapes: [{ kind: 'text' }, { kind: 'null' }] },
                    optional: true,
                    says: 'what the notification panel puts it under: a session, or any name of your own; the ones with the same place are shown together',
                  },
                  attributes: { shape: { kind: 'json' }, optional: true },
                  at: { shape: { kind: 'text' }, says: 'ISO 8601 UTC instant ending in Z' },
                  content: {
                    shape: {
                      kind: 'object',
                      fields: {
                        title: { shape: { kind: 'text' } },
                        body: { shape: { kind: 'text' }, says: 'required string (use "" if none)' },
                        locator: {
                          shape: {
                            kind: 'one-of',
                            shapes: [{ kind: 'null' }, { kind: 'json' }],
                          },
                        },
                      },
                    },
                  },
                  replaceKey: {
                    shape: {
                      kind: 'one-of',
                      shapes: [{ kind: 'text' }, { kind: 'null' }],
                    },
                  },
                  renotify: { shape: { kind: 'boolean' } },
                  named: { shape: { kind: 'array', item: { kind: 'json' } } },
                  origin: {
                    shape: {
                      kind: 'one-of',
                      shapes: [{ kind: 'null' }, { kind: 'json' }],
                    },
                  },
                },
              },
              says: 'EventFacts delivered immediately to subscribers (including default person: "strong" / "weak")',
            },
          },
        },
        answers:
          'done with { recalled } (true when the same eventId was sent before); refused with the reason Notification gives; unavailable; unknown',
      },
    },
    example:
      'await ports.notifications.send({ identity: { source: "my-plugin.alerts", eventId: "evt-1" }, event: { type: "posted", subject: null, at: new Date().toISOString(), content: { title: "A build finished", body: "", locator: null }, replaceKey: null, renotify: false, named: [], origin: null } })',
  } satisfies PortItem,
})

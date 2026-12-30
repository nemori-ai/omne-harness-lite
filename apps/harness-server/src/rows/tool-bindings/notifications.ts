import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import {
  notificationCatalogKey,
  notificationInboxKey,
  notificationSendingKey,
  notificationSubscriptionsKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { AGENT_POST_TYPES, AGENT_POSTS } from '@omne-harness/notification-local'
import {
  attachNotifications,
  bindNotifications,
  type NotificationToolFaces,
} from '@omne-harness/notification-tools'
import type { SessionId } from '@omne-harness/session-contract'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { instantTextOf } from '../../entry/time.ts'
import { conversationOf } from '../notification/conversation.ts'
import { turnDepthOf } from '../notification-session/depth.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { domainCallerOf } from './domain-caller.ts'
import { holdLiveCall } from './live-calls.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>

const POSTS = { source: AGENT_POSTS.name, types: AGENT_POST_TYPES }

function facesOf(ctx: Context): NotificationToolFaces | undefined {
  const sending = ctx.get(notificationSendingKey)
  const inbox = ctx.get(notificationInboxKey)
  const subscriptions = ctx.get(notificationSubscriptionsKey)
  const catalog = ctx.get(notificationCatalogKey)
  return sending === undefined ||
    inbox === undefined ||
    subscriptions === undefined ||
    catalog === undefined
    ? undefined
    : { sending, inbox, subscriptions, catalog }
}

/** The agent is the verified session of the call. How deep its turn stands is read from that session's history at each post. */
export function bindReleaseNotifications(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const tenant = tenantCodec.encode(parent.tenant)
  const verifier = () => toolRuntimeHolder(ctx).verifier()
  const depthOf = turnDepthOf(ctx, {
    workPrincipals: () => toolRuntimeHolder(ctx).workPrincipals(),
  })
  const conversation = conversationOf(ctx)
  const notifications = bindNotifications({
    tenant: tenant.ok ? tenant.value : '',
    call: parent.call,
    posts: POSTS,
    faces: () => facesOf(ctx),
    async context() {
      const caller = await domainCallerOf(verifier(), parent.principal, parent.tenant)
      if (caller === undefined) return undefined
      return {
        tenant: tenantIdSchema.parse(caller.tenantId),
        subject: parent.principal,
        actor: { kind: 'agent', recipient: { kind: 'agent', ref: caller.session } },
      }
    },
    async causalDepth() {
      const caller = await domainCallerOf(verifier(), parent.principal, parent.tenant)
      return caller && depthOf(parent.tenant, caller.session as SessionId)
    },
    async place() {
      const caller = await domainCallerOf(verifier(), parent.principal, parent.tenant)
      return caller === undefined ? null : conversation(caller.tenantId, caller.session)
    },
    now: () => instantTextOf(ctx, 'Notifications'),
  })
  return holdLiveCall(ctx, parent, attachNotifications(scope, notifications))
}

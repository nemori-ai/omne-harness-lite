import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import {
  notificationChannelsKey,
  putChannel,
} from '@omne-harness/notification-cordis-contract/cordis'
import {
  notificationInputSource,
  sessionInputChannel,
  type SessionIntake,
} from '@omne-harness/notification-session'
import {
  sessionInputSourcesKey,
  sessionKey,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'
import { NOTIFICATION_PRINCIPAL_KEY } from '../../entry/notification-principal.ts'
import { defineRow } from '../../row.ts'
import { NOTIFICATION_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'

export const notificationSessionConfig = z.strictObject({
  /** The least time between two strong units into one session. */
  minIntervalMs: z.number().int().min(0).max(86_400_000),
})

/** Session's intake as the system principal of notifications, read at each delivery; `unknown` when it throws. */
function intakeOf(ctx: Context, system: unknown): SessionIntake {
  const scope = ctx.intercept(sessionKey, { caller: 'intake' })
  return {
    async accept({ tenant, session, operation, value }) {
      const service = scope.get(sessionKey, false) as SessionService | undefined
      if (service === undefined)
        return {
          failure: {
            kind: 'unavailable',
            owner: 'harness-server/notification-session',
            diagnostic: 'the Session service is not available',
          },
        }
      try {
        return await service.work.accept({ principal: system, tenant, session, operation, value })
      } catch {
        return 'unknown'
      }
    },
  }
}

/** The side of notifications that knows Session: the input source of deliveries and the channel that puts a delivery unit into the session of an entrusted agent.
 * It requires no row: it registers while Session's and Notification's points are there, and stays idle without them. */
export const notificationSessionRow = defineRow({
  row: 'notification-session',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [NOTIFICATION_PRINCIPAL_KEY],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: notificationSessionConfig,
  async body(ctx, raw) {
    const { minIntervalMs } = notificationSessionConfig.parse(raw)
    installRowGrant(ctx, NOTIFICATION_COMPONENT)
    const system = ctx.get(NOTIFICATION_PRINCIPAL_KEY) as unknown
    ctx.inject([sessionInputSourcesKey], child => {
      child[sessionInputSourcesKey].register(notificationInputSource(NOTIFICATION_COMPONENT))
    })
    const channel = sessionInputChannel({ intake: intakeOf(ctx, system), minIntervalMs })
    ctx.inject([notificationChannelsKey, dynamisKey], child => putChannel(child, channel))
    return {
      async stop() {
        return { kind: 'settled' }
      },
    }
  },
})

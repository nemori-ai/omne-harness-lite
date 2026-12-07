import type { Context } from '@deepseek-ai/cordis'

/** What the row that knows Session mounts for the authority of notifications: read at each call, absent while that row is not started. */
export type NotificationSessionSide = {
  sessionOfTenant: ((tenant: string, session: string) => Promise<boolean | undefined>) | null
}

const sides = new WeakMap<Context, NotificationSessionSide>()

export function notificationSessionSide(ctx: Context): NotificationSessionSide {
  const found = sides.get(ctx.root)
  if (found !== undefined) return found
  const created: NotificationSessionSide = { sessionOfTenant: null }
  sides.set(ctx.root, created)
  return created
}

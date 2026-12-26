import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { ScheduleSessionReach } from '@omne-harness/schedule'
import type { ScheduleSessionDefaults } from '@omne-harness/schedule-contract'

type ForNew = NonNullable<ScheduleSessionDefaults['forNew']>

/** What the row that knows Session mounts for the entrances of schedules: read at each call, absent while that row is not started. */
export type ScheduleSessionSide = {
  /** What a new session takes from the session a tool call is in. */
  ofSession: ((tenant: TenantId, session: string | null) => Promise<ForNew | undefined>) | null
  /** What a new session takes from a definition the release defaults to, for a person. */
  ofDefinition: ((tenant: string, definition: string) => Promise<ForNew | undefined>) | null
  reach: ((tenant: string, session: string) => Promise<ScheduleSessionReach>) | null
  /** The marks for reading only the work of a session carries now, each as text. */
  marks:
    | ((
        tenant: string,
        session: string,
        kept: readonly string[],
      ) => Promise<readonly string[] | 'unknown'>)
    | null
}

const sides = new WeakMap<Context, ScheduleSessionSide>()

export function scheduleSessionSide(ctx: Context): ScheduleSessionSide {
  const found = sides.get(ctx.root)
  if (found !== undefined) return found
  const created: ScheduleSessionSide = {
    ofSession: null,
    ofDefinition: null,
    reach: null,
    marks: null,
  }
  sides.set(ctx.root, created)
  return created
}

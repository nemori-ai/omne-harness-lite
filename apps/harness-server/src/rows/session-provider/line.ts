import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  lineOf,
  segmentsTo,
  type SessionId,
  type SessionLine,
  type SessionLineRead,
  type SessionLineSource,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  SessionLineService,
  sessionWorkPrincipalsKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'

type At = Readonly<{ tenant: TenantId; session: SessionId }>
export type Segment = Pick<WorkSnapshot, 'session' | 'line' | 'relation' | 'continuedBy'>
export type SegmentRead = Segment | 'none' | 'unavailable'

const NONE: SessionLineRead = Object.freeze({ kind: 'none' })
const UNAVAILABLE: SessionLineRead = Object.freeze({ kind: 'unavailable' })

/** The record of a session as its coordinator reads it, wherever the session is held. */
export async function segmentOf(ctx: Context, at: At): Promise<SegmentRead> {
  try {
    if (ctx.get(sessionWorkPrincipalsKey, false) === undefined) return 'unavailable'
    const issued = await coordinatorPrincipalsOf(ctx)(at)
    if ('failure' in issued) return issued.failure.kind === 'denied' ? 'none' : 'unavailable'
    const work = await sessionWorkReaderOf(ctx)({ principal: issued.ok, ...at })
    return work === undefined || 'failure' in work ? 'unavailable' : work.ok
  } catch {
    return 'unavailable'
  }
}

function lineUpTo(last: Segment, waiting: readonly SessionId[]): SessionLine {
  return {
    kind: 'line',
    line: lineOf(last),
    segments: [...segmentsTo(last), ...waiting],
    created: waiting.length === 0,
  }
}

/** Reads a line from any of its sessions: its head names the ones before it. */
export function createSessionLine(read: (at: At) => Promise<SegmentRead>): SessionLineSource {
  return {
    async read({ tenant, session }) {
      let before: Segment | null = null
      for (let at = session; ;) {
        const segment = await read({ tenant, session: at })
        if (segment === 'unavailable') return UNAVAILABLE
        if (segment === 'none') return before === null ? NONE : lineUpTo(before, [at])
        if (segment.continuedBy === undefined) return lineUpTo(segment, [])
        before = segment
        at = segment.continuedBy
      }
    },
  }
}

/** The provider of `sessionLine`. */
export class SessionLineProvider extends SessionLineService {
  readonly read = createSessionLine(at => segmentOf(this.ctx, at)).read
}

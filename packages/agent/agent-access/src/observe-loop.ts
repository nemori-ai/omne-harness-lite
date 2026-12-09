import type { EndOf, FrameOf, FrameSource } from '@omne-harness/access-cordis-contract'
import type { AgentProtocol } from '@omne-harness/agent-protocol'
import type { Acting } from './acting.ts'
import type { LoopStandingFrame, SessionLoops } from './ports.ts'

type Observe = AgentProtocol['observations']['observe-session-loop']

export type LoopObservationInput = Readonly<{
  acting: Acting
  loops: () => SessionLoops | undefined
}>

const CHANGED: FrameOf<Observe> = Object.freeze({ kind: 'changed' })
const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const DENIED = Object.freeze({ outcome: 'denied' as const })

/** Whether a standing is news after the one shown: of another execution, or at a later revision of the same one (AG-56). */
export function laterStanding(shown: LoopStandingFrame | null, frame: LoopStandingFrame): boolean {
  if (shown === null || shown.execution !== frame.execution) return true
  return BigInt(frame.revision) > BigInt(shown.revision)
}

/** Says the basis changed on opening and at each change, and shows the last standing pushed since, each after the login holds again. */
export function createLoopObservation(input: LoopObservationInput): FrameSource<Observe> {
  return async (context, open) => {
    const acting = await input.acting(context.principal, open.tenant)
    if ('outcome' in acting) return acting
    const loops = input.loops()
    if (loops === undefined) return UNAVAILABLE

    const state = { changed: true, closed: false, released: false }
    let pushed: LoopStandingFrame | null = null
    let shown: LoopStandingFrame | null = null
    let wake: (() => void) | undefined
    const rouse = (): void => {
      const resolve = wake
      wake = undefined
      resolve?.()
    }
    let stop: Awaited<ReturnType<SessionLoops['watch']>>
    try {
      stop = await loops.watch(
        { principal: acting.principal, tenant: open.tenant, session: open.session },
        {
          changed() {
            state.changed = true
            rouse()
          },
          stands(frame) {
            pushed = frame
            rouse()
          },
          closed() {
            state.closed = true
            rouse()
          },
        },
      )
    } catch {
      return UNAVAILABLE
    }
    if (typeof stop === 'string') return stop === 'absent' ? DENIED : UNAVAILABLE
    const unwatch = stop

    const { signal } = context
    const release = (): void => {
      if (state.released) return
      state.released = true
      signal.removeEventListener('abort', onAbort)
      unwatch()
    }
    const onAbort = (): void => {
      release()
      rouse()
    }
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()

    const next = (): FrameOf<Observe> | null => {
      if (state.changed) {
        state.changed = false
        return CHANGED
      }
      const frame = pushed
      pushed = null
      if (frame === null || !laterStanding(shown, frame)) return null
      shown = frame
      return frame
    }

    async function* frames(): AsyncGenerator<FrameOf<Observe>, EndOf<Observe>> {
      try {
        for (;;) {
          if (signal.aborted || state.closed) return 'unavailable'
          const frame = next()
          if (frame === null) {
            await new Promise<void>(resolve => {
              wake = resolve
            })
            continue
          }
          const still = await input.acting(context.principal, open.tenant)
          if ('outcome' in still) return still.outcome === 'denied' ? 'denied' : 'unavailable'
          yield frame
        }
      } finally {
        release()
      }
    }

    return { outcome: 'succeeded', frames: frames() }
  }
}

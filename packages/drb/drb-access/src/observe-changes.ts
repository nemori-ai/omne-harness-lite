import type { EndOf, FrameOf, FrameSource } from '@omne-harness/access-cordis-contract'
import type { DrbProtocol } from '@omne-harness/drb-protocol'
import type { DrbChangeFeed, DrbPrincipals } from './ports.ts'
import { tenantTextOf } from './projection.ts'

type Changed = DrbProtocol['observations']['changed']

export type ChangeObservationInput = Readonly<{
  principals: DrbPrincipals
  changes: () => DrbChangeFeed | undefined
}>

const FRAME: FrameOf<Changed> = Object.freeze({ kind: 'changed' })
const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const DENIED = Object.freeze({ outcome: 'denied' as const })

type Admission = 'admitted' | 'denied' | 'unavailable'

/** The first frame comes at once: nothing is missed between the observer's last read and its subscription. */
export function createChangeObservation(input: ChangeObservationInput): FrameSource<Changed> {
  return async (context, open) => {
    const tenantText = tenantTextOf(open.tenant)

    /** Asked again before every frame: an observer that lost the tenant hears nothing more. */
    async function admission(): Promise<Admission> {
      try {
        const issued = await input.principals.actingFor(context.principal, tenantText)
        if ('ok' in issued) return 'admitted'
        return issued.refused === 'denied' ? 'denied' : 'unavailable'
      } catch {
        return 'unavailable'
      }
    }

    const admitted = await admission()
    if (admitted !== 'admitted') return admitted === 'denied' ? DENIED : UNAVAILABLE
    const changes = input.changes()
    if (changes === undefined) return UNAVAILABLE

    let pending = true
    let wake: (() => void) | undefined
    const rouse = (): void => {
      const resolve = wake
      wake = undefined
      resolve?.()
    }
    let unsubscribe: () => void
    try {
      unsubscribe = changes.subscribe(tenant => {
        if (tenant !== tenantText) return
        pending = true
        rouse()
      })
    } catch {
      return UNAVAILABLE
    }

    const { signal } = context
    const release = (): void => {
      signal.removeEventListener('abort', onAbort)
      unsubscribe()
    }
    const onAbort = (): void => {
      release()
      rouse()
    }
    signal.addEventListener('abort', onAbort)
    if (signal.aborted) onAbort()

    async function* frames(): AsyncGenerator<FrameOf<Changed>, EndOf<Changed>> {
      try {
        for (;;) {
          if (signal.aborted) return 'unavailable'
          if (!pending) {
            await new Promise<void>(resolve => {
              wake = resolve
            })
            continue
          }
          const current = await admission()
          if (current !== 'admitted') return current
          pending = false
          yield FRAME
        }
      } finally {
        release()
      }
    }

    return { outcome: 'succeeded', frames: frames() }
  }
}

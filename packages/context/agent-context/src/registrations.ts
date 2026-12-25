import type { ContextRegistration, SourceSettlement } from '@omne-harness/request-context-contract'
import { unavailable, type Answer } from './translate.ts'

/** Twice the sessions a process is meant to have under way: one that works does not lose its place to one at rest. */
export const HELD_TARGETS = 32

type Held = {
  readonly registered: Promise<Answer<ContextRegistration>>
  handle: ContextRegistration | null
  users: number
}

const settledAll = (settlements: readonly SourceSettlement[]): SourceSettlement => {
  const outstanding = settlements.flatMap(item =>
    item.kind === 'unavailable' ? item.outstanding : [],
  )
  return outstanding.length === 0 ? { kind: 'settled' } : { kind: 'unavailable', outstanding }
}

const closedNow = () => ({ failure: unavailable('agent-context-closed') })

export type Registrations = Readonly<{
  using<T>(
    name: string,
    register: () => Promise<Answer<ContextRegistration>>,
    run: () => Promise<Answer<T>>,
  ): Promise<Answer<T>>
  close(): Promise<SourceSettlement>
}>

/** The source set of each target, held from one request to the next; past the bound, the one not used for longest is withdrawn. */
export function createRegistrations(most = HELD_TARGETS): Registrations {
  const held = new Map<string, Held>()
  let closed = false

  const letGo = (): void => {
    for (const [name, item] of held) {
      if (held.size <= most) return
      if (item.users > 0) continue
      held.delete(name)
      item.handle?.withdraw()
    }
  }

  return {
    async using(name, register, run) {
      if (closed) return closedNow()
      const item = held.get(name) ?? { registered: register(), handle: null, users: 0 }
      held.delete(name)
      held.set(name, item)
      item.users += 1
      try {
        const result = await item.registered
        if ('failure' in result) {
          if (held.get(name) === item) held.delete(name)
          return result
        }
        item.handle = result.ok
        if (!closed) return await run()
        await result.ok.withdraw().settled
        return closedNow()
      } finally {
        item.users -= 1
        letGo()
      }
    },
    async close() {
      closed = true
      const items = [...held.values()]
      held.clear()
      const handles = (await Promise.all(items.map(item => item.registered))).flatMap(result =>
        'ok' in result ? [result.ok] : [],
      )
      return settledAll(await Promise.all(handles.map(handle => handle.withdraw().settled)))
    },
  }
}

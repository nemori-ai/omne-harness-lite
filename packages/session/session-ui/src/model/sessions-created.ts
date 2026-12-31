/** Tells of each new session a person made here, once it is there and before anything is said in it by others. */
export type SessionsCreated = Readonly<{
  subscribe: (listener: (tenant: string, session: string) => void) => () => void
}>

export function createSessionsCreated() {
  const listeners = new Set<(tenant: string, session: string) => void>()
  return {
    tell(tenant: string, session: string): void {
      for (const listener of listeners) listener(tenant, session)
    },
    told: {
      subscribe(listener) {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    } satisfies SessionsCreated,
  }
}

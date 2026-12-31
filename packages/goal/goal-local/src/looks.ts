/** The looks at how rounds ended that a process owes: one of a session, or of every goal in progress of a tenant. */
export function createLooks(look: (tenant: string, session?: string) => Promise<boolean>) {
  const owed = new Map<string, Set<string | undefined>>()

  /** Looks now; what could not be read or written stays owed. */
  async function now(tenant: string, session?: string): Promise<void> {
    if (await look(tenant, session).catch(() => false)) return
    owed.set(tenant, (owed.get(tenant) ?? new Set()).add(session))
  }
  return {
    now,
    /** Does again what a tenant is owed. Nothing owed: nothing is read. */
    async again(tenant: string): Promise<void> {
      const sessions = owed.get(tenant)
      owed.delete(tenant)
      for (const session of sessions ?? []) await now(tenant, session)
    },
  }
}

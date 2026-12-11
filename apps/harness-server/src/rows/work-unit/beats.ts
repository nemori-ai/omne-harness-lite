/** The beats of the tenant jobs: one at a time, each carrying the tenants claimed since the last one. */
export function beatsOf(
  run: (claimed: readonly string[]) => Promise<unknown>,
): Readonly<{ beat(claimed?: string): void }> {
  let beating = false
  let again = false
  const claimed = new Set<string>()
  const beat = (tenant?: string): void => {
    if (tenant !== undefined) claimed.add(tenant)
    if (beating) return void (again = true)
    beating = true
    again = false
    const carried = [...claimed]
    claimed.clear()
    void run(carried)
      .catch(() => undefined)
      .finally(() => {
        beating = false
        if (again) beat()
      })
  }
  return { beat }
}

/** Holding a tenant unit is being its writer: each time this process comes to hold one, one beat at once. */
export function claiming(
  owns: (tenant: string) => Promise<boolean>,
  running: (tenant: string) => boolean,
  beat: (claimed: string) => void,
): (tenant: string) => Promise<boolean> {
  const beaten = new Set<string>()
  return async tenant => {
    const mine = await owns(tenant)
    if (!mine) beaten.delete(tenant)
    else if (!running(tenant) && !beaten.has(tenant)) {
      beaten.add(tenant)
      beat(tenant)
    }
    return mine
  }
}

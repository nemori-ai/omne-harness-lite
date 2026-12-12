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

export type Claims = (tenant: string, mine: boolean) => boolean

/** Holding a tenant unit is being its writer: each time this process comes to hold one, it is told, and one beat at once. */
export function claiming(
  running: (tenant: string) => boolean,
  came: (tenant: string) => void,
  beat: (claimed: string) => void,
): Claims {
  const beaten = new Set<string>()
  return (tenant, mine) => {
    if (!mine) beaten.delete(tenant)
    else if (!running(tenant) && !beaten.has(tenant)) {
      beaten.add(tenant)
      came(tenant)
      beat(tenant)
    }
    return mine
  }
}

type Stood = Readonly<{ kind: 'opened' | 'held' | 'unavailable' }>

export const standClaiming =
  <A extends Stood>(stand: (tenant: string, ownerGone: boolean) => Promise<A>, claims: Claims) =>
  async (tenant: string, ownerGone: boolean): Promise<A> => {
    const answer = await stand(tenant, ownerGone)
    if (answer.kind !== 'unavailable') claims(tenant, answer.kind === 'opened')
    return answer
  }

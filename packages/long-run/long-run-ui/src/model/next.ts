/** Whether the next new session of a tenant is a long run. It is for one session: it is taken once. */
export class NextSession {
  readonly #chosen = new Set<string>()
  readonly #listeners = new Set<() => void>()

  isOn = (tenant: string): boolean => this.#chosen.has(tenant)
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }
  set(tenant: string, on: boolean): void {
    if (on) this.#chosen.add(tenant)
    else this.#chosen.delete(tenant)
    for (const listener of this.#listeners) listener()
  }
  take(tenant: string): boolean {
    const was = this.#chosen.has(tenant)
    if (was) this.set(tenant, false)
    return was
  }
}

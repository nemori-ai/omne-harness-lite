import type { StorageScope } from '@omne-harness/sql-contract'

/** Who may write a transaction domain: one holder at a time, an epoch that moves with each claim. */
export type Lease = Readonly<{ epoch: number; owner: string }>

export type OpenAnswer =
  | Readonly<{ kind: 'opened'; epoch: number }>
  | Readonly<{ kind: 'held'; epoch: number; owner: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** The domain key two processes contend over: the scope, then the transaction domain. The service keys leases by it. */
export function leaseKeyOf(scope: StorageScope, transactionDomain: string): string {
  return `${scope.kind === 'tenant' ? scope.tenant : 'system'}/${transactionDomain}`
}

type Held = Readonly<{ epoch: number; owner: string; holder: object }>

const keyOf = (domain: string): string => domain

/** The leases of one storage service: a domain is held by one holder, and its epoch is the write generation of that hold. */
export class Leases {
  readonly #held = new Map<string, Held>()
  readonly #epochs = new Map<string, number>()

  open(domain: string, owner: string, holder: object): OpenAnswer {
    const held = this.#held.get(keyOf(domain))
    if (held !== undefined)
      return held.holder === holder
        ? { kind: 'held', epoch: held.epoch, owner: held.owner }
        : { kind: 'held', epoch: held.epoch, owner: held.owner }
    const epoch = (this.#epochs.get(keyOf(domain)) ?? 0) + 1
    this.#epochs.set(keyOf(domain), epoch)
    this.#held.set(keyOf(domain), { epoch, owner, holder })
    return { kind: 'opened', epoch }
  }

  /** The holder lets go: true when it was its own to let go. */
  close(domain: string, holder: object): boolean {
    const held = this.#held.get(keyOf(domain))
    if (held === undefined || held.holder !== holder) return false
    this.#held.delete(keyOf(domain))
    return true
  }

  /** The holder's connection went away: every domain it held is free again. */
  drop(holder: object): void {
    for (const [domain, held] of this.#held) if (held.holder === holder) this.#held.delete(domain)
  }

  held(domain: string): Lease | undefined {
    const held = this.#held.get(keyOf(domain))
    return held === undefined ? undefined : { epoch: held.epoch, owner: held.owner }
  }

  /** Whether a commit may land: under a lease only from its holder at its epoch, with no lease only when it names no epoch. */
  admits(domain: string, holder: object, epoch: number | undefined): boolean {
    const held = this.#held.get(keyOf(domain))
    if (held === undefined) return epoch === undefined
    return held.holder === holder && (epoch === undefined || epoch === held.epoch)
  }
}

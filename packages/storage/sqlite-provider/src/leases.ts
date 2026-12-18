import type { StorageScope } from '@omne-harness/sql-contract'

/** Who may write a transaction domain: one holder at a time, an epoch that moves with each claim. */
export type Lease = Readonly<{ epoch: number; owner: string }>

export type OpenAnswer =
  | Readonly<{ kind: 'opened'; epoch: number; took?: string }>
  | Readonly<{ kind: 'held'; epoch: number; owner: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export function leaseKeyOf(scope: StorageScope, transactionDomain: string): string {
  return `${scope.kind === 'tenant' ? scope.tenant : 'system'}/${transactionDomain}`
}

type Held = Readonly<{ epoch: number; owner: string; holder: object }>

/** What stays of a lease when nobody holds it: the last epoch, and the owner that never let it go. */
export type KeptLease = Readonly<{ epoch: number; owner: string | null }>

/** Where the owners are written down, so that a new service knows whose each domain is. */
export type LeaseBook = Readonly<{
  read(): ReadonlyMap<string, KeptLease>
  write(domain: string, kept: KeptLease): void
  holders?(): ReadonlyMap<string, readonly string[]>
}>

export type LeaseRules = Readonly<{
  book?: LeaseBook
  serves?: (owner: string) => boolean
  lock?: (domain: string) => boolean
}>

/** The leases of one storage service: a domain is held by one holder, and its epoch is that hold's write
 *  generation. A holder that leaves without letting go leaves the domain to its owner alone. */
export class Leases {
  readonly #held = new Map<string, Held>()
  readonly #kept: Map<string, KeptLease>
  readonly #rules: LeaseRules

  readonly #names = new Map<string, Set<string>>()
  readonly #came = new Set<string>()

  constructor(rules: LeaseRules = {}) {
    this.#rules = rules
    this.#kept = new Map(rules.book?.read() ?? [])
    for (const [domain, names] of rules.book?.holders?.() ?? [])
      for (const name of names) this.#named(domain, name)
    for (const [domain, kept] of this.#kept) this.#named(domain, kept.owner)
  }

  #named(domain: string, name: string | null): void {
    if (name === null) return
    const names = this.#names.get(domain) ?? new Set<string>()
    names.add(name)
    this.#names.set(domain, names)
  }

  open(domain: string, owner: string, holder: object, moving = false): OpenAnswer {
    this.#came.add(owner)
    const held = this.#held.get(domain)
    if (held !== undefined) return { kind: 'held', epoch: held.epoch, owner: held.owner }
    const kept = this.#kept.get(domain)
    const theirs = this.#keptByAnother(domain, kept, owner)
    if (theirs !== undefined && (!moving || !this.#came.has(theirs.owner)))
      return { kind: 'held', ...theirs }
    const next = { epoch: (kept?.epoch ?? 0) + 1, owner }
    const failed = this.#write(domain, next)
    if (failed !== undefined) return { kind: 'unavailable', diagnostic: failed }
    this.#held.set(domain, { ...next, holder })
    const opened = { kind: 'opened', epoch: next.epoch } as const
    return theirs === undefined ? opened : { ...opened, took: theirs.owner }
  }

  stand(domain: string, owner: string, holder: object, moving = false): OpenAnswer {
    const held = this.#held.get(domain)
    if (held?.holder === holder) return { kind: 'opened', epoch: held.epoch }
    return this.open(domain, owner, holder, moving)
  }

  holders(domain: string): string[] {
    return [...(this.#names.get(domain) ?? [])].sort()
  }

  #keptByAnother(
    domain: string,
    kept: KeptLease | undefined,
    owner: string,
  ): Readonly<{ epoch: number; owner: string }> | undefined {
    const theirs = kept?.owner ?? null
    if (kept === undefined || theirs === null || theirs === owner) return undefined
    if (this.#rules.serves?.(theirs) === false) return undefined
    if (this.#rules.lock?.(domain) === true && !this.#came.has(theirs)) return undefined
    return { epoch: kept.epoch, owner: theirs }
  }

  #write(domain: string, kept: KeptLease): string | undefined {
    try {
      this.#rules.book?.write(domain, kept)
    } catch (error) {
      return `the owner of the domain could not be written down: ${error instanceof Error ? error.message : String(error)}`
    }
    this.#kept.set(domain, kept)
    this.#named(domain, kept.owner)
    return undefined
  }

  close(domain: string, holder: object, to: string | null = null): boolean {
    const held = this.#held.get(domain)
    if (held === undefined || held.holder !== holder) return false
    this.#held.delete(domain)
    this.#write(domain, { epoch: held.epoch, owner: to })
    return true
  }

  drop(holder: object): void {
    for (const [domain, held] of this.#held) if (held.holder === holder) this.#held.delete(domain)
  }

  ownerOf(domain: string): Readonly<{ owner: string; live: boolean }> | undefined {
    const held = this.#held.get(domain)
    if (held !== undefined) return { owner: held.owner, live: true }
    const owner = this.#kept.get(domain)?.owner ?? null
    return owner === null ? undefined : { owner, live: false }
  }

  leftBy(owner: string): string[] {
    const left: string[] = []
    for (const [domain, kept] of this.#kept)
      if (kept.owner === owner && !this.#held.has(domain)) left.push(domain)
    return left
  }

  held(domain: string): Lease | undefined {
    const held = this.#held.get(domain)
    return held === undefined ? undefined : { epoch: held.epoch, owner: held.owner }
  }

  /** Whether a commit may land: under a lease only from its holder at its epoch, with no lease only when it names no epoch. */
  admits(domain: string, holder: object, epoch: number | undefined): boolean {
    const held = this.#held.get(domain)
    if (held === undefined) return epoch === undefined
    return held.holder === holder && (epoch === undefined || epoch === held.epoch)
  }
}

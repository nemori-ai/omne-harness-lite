import { keyOf, type Fit, type Flow } from './waiting.ts'

export type PlaceLimits = Readonly<{ perShare: number; perDomain: number; global: number }>

const add = (counts: Map<string, number>, key: string): void => {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}

const drop = (counts: Map<string, number>, key: string): void => {
  const left = (counts.get(key) ?? 1) - 1
  if (left <= 0) counts.delete(key)
  else counts.set(key, left)
}

const named = (flow: Flow): string | null => (flow.share === '' ? null : keyOf(flow))

/** The places of one admission point: a named share has its own, the share of the domain has the domain's. */
export class Places {
  readonly limits: PlaceLimits
  private readonly byShare = new Map<string, number>()
  private readonly byDomain = new Map<string, number>()
  private total = 0

  constructor(limits: PlaceLimits) {
    this.limits = limits
  }

  fit(flow: Flow): Fit {
    const share = named(flow)
    if (share !== null && (this.byShare.get(share) ?? 0) >= this.limits.perShare) return 'share'
    if ((this.byDomain.get(flow.domain) ?? 0) >= this.limits.perDomain) return 'domain'
    return this.total < this.limits.global ? 'fits' : 'global'
  }

  holds(domain: string): boolean {
    return this.byDomain.has(domain)
  }

  take(flow: Flow): () => void {
    const share = named(flow)
    if (share !== null) add(this.byShare, share)
    add(this.byDomain, flow.domain)
    this.total += 1
    return () => {
      if (share !== null) drop(this.byShare, share)
      drop(this.byDomain, flow.domain)
      this.total -= 1
    }
  }
}

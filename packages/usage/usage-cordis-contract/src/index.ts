import type { UsageSource } from '@omne-harness/usage-contract'

/** The sources there now, or what cannot be read and why: a name two sources share, or where they are put. */
export type SourcesNow<P> =
  | Readonly<{ kind: 'read'; sources: readonly UsageSource<P>[] }>
  | Readonly<{ kind: 'unreadable'; what: string; why: string }>

export interface UsageSources<P> {
  current(): SourcesNow<P>
}

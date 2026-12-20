import type { IntakeSourceBody, LiveProtocol } from '@omne-harness/live-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'

/** One input source of a call as `live/v1` lists it; a key with two different contents does not start. */
export type Source = IntakeSourceBody

export type Switchable = Extract<Source, { label: string }>

/** The two operations the call's sources use; a server of an older revision answers them `unavailable`. */
export type SourceClient = Pick<ClientOf<LiveProtocol>, 'sources' | 'switch'>

export const switchable = (source: Source): source is Switchable => !('conflict' in source)

/** What the call's sources look like on this device: not read yet, read, or not readable now. */
export type SourcesView =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{
      kind: 'listed'
      sources: readonly Source[]
      chosen: ReadonlySet<string>
      failed: Readonly<{ source: string; text: string }> | null
    }>
  | Readonly<{ kind: 'unreadable' }>

export const runningOf = (sources: readonly Source[]): ReadonlySet<string> =>
  new Set(sources.filter(switchable).flatMap(source => (source.on ? [source.source] : [])))

/** The sources to name in an offer: none unless the person saw a list, so each keeps its own default. */
export function offeredSources(view: SourcesView): readonly string[] | undefined {
  return view.kind === 'listed' && view.sources.length > 0 ? [...view.chosen].sort() : undefined
}

const SWITCH_FAILED: Readonly<Record<string, string>> = {
  'not-found': '这一项现在不在这通通话里。',
  unknown: '不知道开关到了没有，再点一次看看。',
}

/** The sources of one session's calls on this device; the server stays the authority, this keeps a projection. */
export class SourceBoard {
  readonly #client: SourceClient
  readonly #tenant: TenantId
  readonly #session: string
  readonly #listeners = new Set<() => void>()
  #view: SourcesView = { kind: 'unread' }

  constructor(client: SourceClient, tenant: TenantId, session: string) {
    this.#client = client
    this.#tenant = tenant
    this.#session = session
  }

  read = (): SourcesView => this.#view

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  async refresh(): Promise<void> {
    const answer = await this.#client
      .sources({ tenant: this.#tenant, session: this.#session })
      .catch(() => ({ outcome: 'uncertain' }) as const)
    this.#set(
      answer.outcome === 'succeeded'
        ? {
            kind: 'listed',
            sources: answer.body.sources,
            chosen: runningOf(answer.body.sources),
            failed: null,
          }
        : { kind: 'unreadable' },
    )
  }

  choose(source: string, on: boolean): void {
    const view = this.#view
    if (view.kind !== 'listed') return
    this.#set({ ...view, chosen: toggled(view.chosen, source, on), failed: null })
  }

  #switchSeq = new Map<string, number>()

  /** In a call: turns one source on or off at once; a switch that did not land goes back, and says why. */
  async switch(leg: string, source: string, on: boolean): Promise<void> {
    const before = this.#view
    if (before.kind !== 'listed') return
    const seq = (this.#switchSeq.get(source) ?? 0) + 1
    this.#switchSeq.set(source, seq)
    this.#set({ ...before, chosen: toggled(before.chosen, source, on), failed: null })
    const answer = await this.#client
      .switch({ tenant: this.#tenant, session: this.#session, leg, source, on })
      .catch(() => ({ outcome: 'unknown' }) as const)
    if (this.#switchSeq.get(source) !== seq) return
    const now = this.#view
    if (now.kind !== 'listed') return
    if (answer.outcome === 'succeeded') {
      const landed = answer.body
      this.#set({
        ...now,
        sources: now.sources.map(each => (each.source === landed.source ? landed : each)),
        chosen: toggled(now.chosen, source, switchable(landed) && landed.on),
      })
    } else
      this.#set({
        ...now,
        chosen: toggled(now.chosen, source, !on),
        failed: { source, text: SWITCH_FAILED[answer.outcome] ?? '这一项没有开关成。' },
      })
  }

  #set(view: SourcesView): void {
    this.#view = view
    for (const listener of this.#listeners) listener()
  }
}

function toggled(set: ReadonlySet<string>, source: string, on: boolean): ReadonlySet<string> {
  const next = new Set(set)
  if (on) next.add(source)
  else next.delete(source)
  return next
}

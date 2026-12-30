import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { MeaningStanding } from '@omne-harness/session-search'
import type { SqliteHistoryMeaning } from '@omne-harness/session-search-sqlite'

export type MeaningLaneOptions = Readonly<{
  /** Whether the person turned it on for the tenant. */
  isOn(tenant: TenantId): Promise<boolean>
  /** Whether this process is the one that writes for the tenant. */
  isHere(tenant: TenantId): Promise<boolean>
  /** Brings the model to this machine and opens what finds with it. */
  open(signal: AbortSignal): Promise<SqliteHistoryMeaning>
  /** Removes what an earlier start left on the disk for a tenant that has it turned off. */
  giveUp(tenant: TenantId): void
  settleMs: number
  /** How long after the model could not be had it is tried again. */
  retryMs: number
  now(): number
  report(what: string, cause: unknown): void
}>

type Opened =
  | Readonly<{ kind: 'opening' }>
  | Readonly<{ kind: 'open'; finds: SqliteHistoryMeaning }>
  | Readonly<{ kind: 'failed'; at: number }>

/** Finding by meaning for the tenants that turned it on. Nothing is brought, held or run before the first of them does. */
export function createMeaningLane(options: MeaningLaneOptions) {
  const { isOn, isHere, open, giveUp, settleMs, retryMs, now, report } = options
  const stopping = new AbortController()
  /** How it went, for a tenant whose messages were gone through since the model is open. */
  const gone = new Map<string, 'through' | 'stuck'>()
  /** Tenants nothing is held of. */
  const empty = new Set<string>()
  const waiting = new Map<string, NodeJS.Timeout>()
  let opened: Opened | null = null

  function opening(tenant: TenantId): void {
    if (opened !== null && !(opened.kind === 'failed' && now() - opened.at >= retryMs)) return
    opened = { kind: 'opening' }
    void open(stopping.signal).then(
      finds => {
        opened = { kind: 'open', finds }
        if (stopping.signal.aborted) void finds.close()
        else follow(tenant)
      },
      (cause: unknown) => {
        opened = { kind: 'failed', at: now() }
        if (!stopping.signal.aborted) report('the model cannot be had', cause)
      },
    )
  }

  const keyOf = (tenant: TenantId): string => {
    const text = tenantCodec.encode(tenant)
    return text.ok ? text.value : ''
  }

  function follow(tenant: TenantId): void {
    if (opened?.kind !== 'open') return
    void opened.finds.follow(tenant).then(
      () => gone.set(keyOf(tenant), 'through'),
      (cause: unknown) => {
        gone.set(keyOf(tenant), 'stuck')
        if (!stopping.signal.aborted) report('messages are not taken in', cause)
      },
    )
  }

  /** Takes in what is new, brings the model first if it is not there, or gives all up: as the person has it now. */
  async function look(tenant: TenantId): Promise<void> {
    if (stopping.signal.aborted || !(await isHere(tenant))) return
    const key = keyOf(tenant)
    if (await isOn(tenant)) {
      empty.delete(key)
      return opened?.kind === 'open' ? follow(tenant) : opening(tenant)
    }
    if (empty.has(key)) return
    empty.add(key)
    gone.delete(key)
    if (opened?.kind === 'open') await opened.finds.drop(tenant)
    else giveUp(tenant)
  }

  const looked = (tenant: TenantId): void =>
    void look(tenant).catch((cause: unknown) => report('its setting cannot be read', cause))

  return {
    /** Something was said: it is looked at once nothing more comes for a while. */
    nudge(tenant: TenantId): void {
      const key = keyOf(tenant)
      if (stopping.signal.aborted || waiting.has(key)) return
      const timer = setTimeout(() => {
        waiting.delete(key)
        looked(tenant)
      }, settleMs)
      timer.unref()
      waiting.set(key, timer)
    },
    async standing(tenant: TenantId): Promise<MeaningStanding> {
      const on = await isOn(tenant)
      looked(tenant)
      if (!on) return { kind: 'off' }
      const went = gone.get(keyOf(tenant))
      if (opened?.kind === 'failed' || went === 'stuck') return { kind: 'failed' }
      if (opened?.kind !== 'open') return { kind: 'preparing' }
      const { finds } = opened
      return { kind: went === 'through' ? 'ready' : 'preparing', finds }
    },
    async close(): Promise<void> {
      stopping.abort()
      for (const timer of waiting.values()) clearTimeout(timer)
      waiting.clear()
      if (opened?.kind === 'open') await opened.finds.close()
    },
  }
}

export type MeaningLane = ReturnType<typeof createMeaningLane>

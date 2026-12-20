import { EMPTY_LEDGER, stepLedger, type Ledger, type LedgerEvent } from '../src/ledger.ts'

const POLICY = { maxPendingPerTenant: 2, timeoutMs: 1000 }
let ledger: Ledger = EMPTY_LEDGER
let phase: 'init' | 'arrived1' | 'asked' | 'reconnected' = 'init'
let pendingOrphanedAfterReconnect = false

const apply = (ev: LedgerEvent) => {
  const res = stepLedger(ledger, ev, POLICY)
  ledger = res.ledger
  return res.effects
}

export const step1Arrive = () => {
  if (phase !== 'init') return
  apply({ kind: 'arrive', tenant: 't1', client: 'c1', channel: 'look', revision: 3 })
  phase = 'arrived1'
}

export const step2Ask = () => {
  if (phase !== 'arrived1') return
  apply({
    kind: 'ask',
    tenant: 't1',
    now: 0,
    asked: { kind: 'look', request: 'r1' } as never,
  })
  phase = 'asked'
}

export const step3ReconnectArrive = () => {
  if (phase !== 'asked') return
  const effs = apply({ kind: 'arrive', tenant: 't1', client: 'c1', channel: 'look', revision: 3 })
  const settledOrResent = effs.some(
    e => (e.kind === 'settle' || e.kind === 'send') && e.request === 'r1',
  )
  if (ledger.pending.has('r1') && !settledOrResent) pendingOrphanedAfterReconnect = true
  phase = 'reconnected'
}

export const invReconnectSettlesOrResendsPending = () => !pendingOrphanedAfterReconnect

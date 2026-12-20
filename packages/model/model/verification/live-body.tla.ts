import { connecting, step, type LiveBody, type LiveInput } from '../src/live/body.ts'

let body: LiveBody = connecting(4)
let settleEffectsCount = 0
let regressedFromDraining = false
let steps = 0

const apply = (input: LiveInput) => {
  if (steps >= 5) return
  steps += 1
  const prevPhase = body.phase
  const res = step(body, input)
  body = res.body
  for (const eff of res.effects) {
    if (eff.kind === 'settle') settleEffectsCount += 1
  }
  if (prevPhase === 'draining' && body.phase === 'settling') regressedFromDraining = true
}

export const doOpened = () =>
  apply({ kind: 'opened', at: '2026-12-20T00:00:00Z' as never, expiresAt: null })
export const doClosed = () => apply({ kind: 'closed' })
export const doSettled = () => apply({ kind: 'settled' })
export const doEvent = () =>
  apply({
    kind: 'event',
    at: '2026-12-20T00:00:01Z' as never,
    event: { t: 'output-text', text: 'hi' } as never,
  })

export const invAtMostOneSettleAndNoDrainingRegression = () =>
  settleEffectsCount <= 1 && !regressedFromDraining

export type HandoffSensorVerdict = 'compact-continue' | 'handoff-advised'
export type HandoffSensorReason =
  | 'within-lossless-envelope'
  | 'hot-state-saturation'
  | 'cold-version-collision'
  | 'lookup-retrieval-churn'
  | 'hot-capacity-zero-or-guard-overflow'

export type OnlineHandoffSensorInput = Readonly<{
  epoch: number
  requiredHotTokens: number
  hotCapacityTokens: number
  evictedHighPriorityTokens: number
  totalHighPriorityTokens: number
  duplicateSymbolVersionsMax: number
  recentFailedOrEmptyLookups: number
  recentTotalLookups: number
  epsilon?: number
}>

export type OnlineHandoffSensorReading = Readonly<{
  epoch: number
  saturationRatio: number
  evictedSpineLossRatio: number
  coldSymbolCollisionEntropy: number
  lookupChurnRate: number
  estimatedDistortion: number
  epsilon: number
  verdict: HandoffSensorVerdict
  dominantReason: HandoffSensorReason
}>

const round4 = (value: number): number => Math.round(value * 10000) / 10000

function dominantReasonOf(
  hot: number,
  cold: number,
  churn: number,
): readonly [HandoffSensorReason, number] {
  let dominant: readonly [HandoffSensorReason, number] = ['hot-state-saturation', hot]
  if (cold > dominant[1]) dominant = ['cold-version-collision', cold]
  if (churn > dominant[1]) dominant = ['lookup-retrieval-churn', churn]
  return dominant
}

export function evaluateOnlineHandoffSensor(
  input: OnlineHandoffSensorInput,
): OnlineHandoffSensorReading {
  const epsilon = input.epsilon ?? 0.05
  if (input.hotCapacityTokens <= 0)
    return {
      epoch: input.epoch,
      saturationRatio: Number.POSITIVE_INFINITY,
      evictedSpineLossRatio: 1,
      coldSymbolCollisionEntropy: 0,
      lookupChurnRate: 0,
      estimatedDistortion: 1,
      epsilon,
      verdict: 'handoff-advised',
      dominantReason: 'hot-capacity-zero-or-guard-overflow',
    }
  const saturation = input.requiredHotTokens / input.hotCapacityTokens
  const dSat =
    saturation > 1
      ? Math.max(0, 1 - input.hotCapacityTokens / Math.max(1, input.requiredHotTokens))
      : 0
  const spineLoss = input.evictedHighPriorityTokens / Math.max(1, input.totalHighPriorityTokens)
  const collisionBits = Math.log2(Math.max(1, input.duplicateSymbolVersionsMax))
  const dCol = Math.max(0, (collisionBits - 3.6) * 0.03)
  const churn =
    input.recentTotalLookups >= 2 ? input.recentFailedOrEmptyLookups / input.recentTotalLookups : 0
  const dChurn = Math.max(0, (churn - 0.35) * 0.25)
  const dEst = 1 - (1 - Math.max(dSat, spineLoss)) * (1 - dCol) * (1 - dChurn)
  const dominant = dominantReasonOf(Math.max(dSat, spineLoss), dCol, dChurn)
  return {
    epoch: input.epoch,
    saturationRatio: round4(saturation),
    evictedSpineLossRatio: round4(spineLoss),
    coldSymbolCollisionEntropy: round4(collisionBits),
    lookupChurnRate: round4(churn),
    estimatedDistortion: round4(dEst),
    epsilon,
    verdict: dEst > epsilon ? 'handoff-advised' : 'compact-continue',
    dominantReason: dominant[1] > 1e-6 ? dominant[0] : 'within-lossless-envelope',
  }
}

export type HandoffSensorVerdict = 'compact-continue' | 'handoff-advised'
export type HandoffSensorReason =
  | 'within-lossless-envelope'
  | 'hot-state-saturation'
  | 'cold-version-collision'
  | 'hot-capacity-zero-or-guard-overflow'
  | 'steps-reached'

export type OnlineHandoffSensorInput = Readonly<{
  epoch: number
  requiredHotTokens: number
  hotCapacityTokens: number
  evictedHighPriorityTokens: number
  totalHighPriorityTokens: number
  duplicateSymbolVersionsMax: number
  epsilon: number
  versionFreeBits: number
  versionBitCost: number
  steps: number
  handoffSteps: number
}>

export type OnlineHandoffSensorReading = Readonly<{
  epoch: number
  saturationRatio: number
  evictedSpineLossRatio: number
  coldSymbolCollisionEntropy: number
  estimatedDistortion: number
  epsilon: number
  steps: number
  handoffSteps: number
  verdict: HandoffSensorVerdict
  dominantReason: HandoffSensorReason
}>

const round4 = (value: number): number => Math.round(value * 10000) / 10000

const dominantReasonOf = (hot: number, cold: number): readonly [HandoffSensorReason, number] =>
  cold > hot ? ['cold-version-collision', cold] : ['hot-state-saturation', hot]

export function evaluateOnlineHandoffSensor(
  input: OnlineHandoffSensorInput,
): OnlineHandoffSensorReading {
  const { epsilon, steps, handoffSteps } = input
  if (input.hotCapacityTokens <= 0)
    return {
      epoch: input.epoch,
      saturationRatio: Number.POSITIVE_INFINITY,
      evictedSpineLossRatio: 1,
      coldSymbolCollisionEntropy: 0,
      estimatedDistortion: 1,
      epsilon,
      steps,
      handoffSteps,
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
  const dCol = Math.max(0, (collisionBits - input.versionFreeBits) * input.versionBitCost)
  // The wall that is passed the furthest decides: nothing says that the two fail independently.
  const dHot = Math.max(dSat, spineLoss)
  const dEst = Math.max(dHot, dCol)
  const distorted = dEst > epsilon
  const dominant = dominantReasonOf(dHot, dCol)
  const reason = dominant[1] > 1e-6 ? dominant[0] : 'within-lossless-envelope'
  const walked = steps >= handoffSteps
  return {
    epoch: input.epoch,
    saturationRatio: round4(saturation),
    evictedSpineLossRatio: round4(spineLoss),
    coldSymbolCollisionEntropy: round4(collisionBits),
    estimatedDistortion: round4(dEst),
    epsilon,
    steps,
    handoffSteps,
    verdict: distorted || walked ? 'handoff-advised' : 'compact-continue',
    dominantReason: walked && !distorted ? 'steps-reached' : reason,
  }
}

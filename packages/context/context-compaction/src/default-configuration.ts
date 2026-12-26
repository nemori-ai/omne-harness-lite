export type StateFoldedWzConfiguration = Readonly<{
  trajectoryRetainPercent: number
  dialogueRetainPercent: number
  postCompactionMaxPercent: number
  mapMaxPercent: number
  receiptMaxShare: number
  handoffDistortionThreshold: number
  /** The steps of the model a session folds in before it hands its work on, whatever the distortion. */
  handoffSteps: number
}>
export type DefaultCompactionConfiguration = StateFoldedWzConfiguration

export const DEFAULT_COMPACTION_CONFIGURATION: StateFoldedWzConfiguration = Object.freeze({
  trajectoryRetainPercent: 8.5,
  dialogueRetainPercent: 3.0,
  postCompactionMaxPercent: 13.8,
  mapMaxPercent: 2.0,
  receiptMaxShare: 0.14,
  handoffDistortionThreshold: 0.05,
  handoffSteps: 2000,
})

/** The part of the window that messages kept as they were may take. */
export const retainPercentOf = (
  configuration: StateFoldedWzConfiguration,
  genre: 'dialogue' | 'trajectory',
): number =>
  genre === 'dialogue' ? configuration.dialogueRetainPercent : configuration.trajectoryRetainPercent

const KEYS = [
  'trajectoryRetainPercent',
  'dialogueRetainPercent',
  'postCompactionMaxPercent',
  'mapMaxPercent',
  'receiptMaxShare',
  'handoffDistortionThreshold',
  'handoffSteps',
] as const

function bounded(value: unknown, low: number, high: number, openHigh = true): boolean {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= low &&
    (openHigh ? value < high : value <= high)
  )
}

export function isDefaultCompactionConfiguration(
  value: unknown,
): value is StateFoldedWzConfiguration {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const fields = Object.getOwnPropertyDescriptors(value)
  if (Object.keys(fields).length !== KEYS.length) return false
  const read = (key: (typeof KEYS)[number]) => fields[key]?.value as unknown
  return (
    bounded(read('trajectoryRetainPercent'), 0, 15) &&
    bounded(read('dialogueRetainPercent'), 0, 15) &&
    bounded(read('postCompactionMaxPercent'), Number.MIN_VALUE, 15) &&
    bounded(read('mapMaxPercent'), 0, 15) &&
    bounded(read('receiptMaxShare'), Number.MIN_VALUE, 1, false) &&
    bounded(read('handoffDistortionThreshold'), Number.MIN_VALUE, 1) &&
    Number.isSafeInteger(read('handoffSteps')) &&
    (read('handoffSteps') as number) > 0
  )
}

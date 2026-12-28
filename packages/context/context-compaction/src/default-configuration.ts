type Bound = Readonly<{ value: number; from: number; below: number; whole?: true }>
const percent = (value: number): Bound => ({ value, from: 0, below: 15 })
const share = (value: number): Bound => ({ value, from: 0, below: 1 + Number.EPSILON })
const whole = (value: number, from = 1): Bound => ({
  value,
  from,
  below: Number.MAX_SAFE_INTEGER,
  whole: true,
})
const above0 = (bound: Bound): Bound => ({ ...bound, from: Number.MIN_VALUE })

/** What a stronger model or a new reading of the benchmark would set anew. A deployment sets each by its name. */
const PARAMETERS = {
  trajectoryRetainPercent: percent(8.5),
  dialogueRetainPercent: percent(3.0),
  postCompactionMaxPercent: above0(percent(13.8)),
  mapMaxPercent: percent(2.0),
  receiptMaxShare: above0(share(0.14)),
  handoffDistortionThreshold: { ...above0(share(0.05)), below: 1 },
  /** The steps of the model a session folds in before it hands its work on, whatever the distortion. */
  handoffSteps: whole(2000),
  statementsShare: share(0.5),
  mapShare: share(0.33),
  dialogueLedgerShare: share(0.62),
  trajectoryLedgerShare: share(0.36),
  batonLedgerShare: share(0.8),
  batonChangesShare: share(0.4),
  batonMapShare: share(0.25),
  statementsKept: whole(3),
  answeredLeastTokens: whole(60),
  answeredMostTokens: whole(750),
  /** The tokens a baton shows of one text. A result can be read again; what was said is the thread to go on by. */
  shownToolTokens: whole(1500),
  shownCallTokens: whole(750),
  shownUserTokens: whole(300),
  shownSaidTokens: whole(4000),
} as const satisfies Readonly<Record<string, Bound>>

export type CompactionParameter = keyof typeof PARAMETERS
export type StateFoldedWzConfiguration = Readonly<Record<CompactionParameter, number>>
export type DefaultCompactionConfiguration = StateFoldedWzConfiguration

export const COMPACTION_PARAMETERS = Object.keys(PARAMETERS) as readonly CompactionParameter[]

export const DEFAULT_COMPACTION_CONFIGURATION: StateFoldedWzConfiguration = Object.freeze(
  Object.fromEntries(COMPACTION_PARAMETERS.map(name => [name, PARAMETERS[name].value])),
) as StateFoldedWzConfiguration

/** The part of the window that messages kept as they were may take. */
export const retainPercentOf = (
  configuration: StateFoldedWzConfiguration,
  genre: 'dialogue' | 'trajectory',
): number =>
  genre === 'dialogue' ? configuration.dialogueRetainPercent : configuration.trajectoryRetainPercent

function within(value: unknown, bound: Bound): boolean {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false
  if (bound.whole === true && !Number.isSafeInteger(value)) return false
  return value >= bound.from && value < bound.below
}

export function isDefaultCompactionConfiguration(
  value: unknown,
): value is StateFoldedWzConfiguration {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const fields = Object.getOwnPropertyDescriptors(value) as Record<string, PropertyDescriptor>
  if (Object.keys(fields).length !== COMPACTION_PARAMETERS.length) return false
  const read = (name: CompactionParameter) => fields[name]?.value as unknown
  return (
    COMPACTION_PARAMETERS.every(name => within(read(name), PARAMETERS[name])) &&
    (read('answeredLeastTokens') as number) <= (read('answeredMostTokens') as number)
  )
}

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

const factor = (value: number): Bound => ({ value, from: 0, below: Number.MAX_SAFE_INTEGER })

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
  callStatementsShare: share(0.3),
  callLedgerShare: share(0.7),
  filledShare: share(0.85),

  statementsKept: whole(3),
  answeredLeastTokens: whole(60),
  answeredMostTokens: whole(750),
  shownToolTokens: whole(1500),
  shownCallTokens: whole(750),
  shownUserTokens: whole(300),
  shownSaidTokens: whole(4000),
  callActionsShown: whole(5),

  dialogueToolShare: share(0.25),
  retainProtectedShare: share(0.85),
  retainShortHistoryShare: share(0.9),
  retainDialogueTailShare: share(0.9),
  retainTrajectoryTailShare: share(0.56),
  retainLastTokens: whole(14_000),
  retainFirstUserShare: share(0.25),
  retainUserShare: share(0.82),
  retainUserTokens: whole(6500),
  retainReplyLeastTokens: whole(35),
  retainReplyMostTokens: whole(2400),
  retainRecencyShare: share(0.35),
  retainStructuredFactor: factor(1.25),

  loadUserTokens: whole(450),
  loadMilestoneTokens: whole(180),
  loadUserMostTokens: whole(2600),
  loadMilestoneMostTokens: whole(13_500),
  loadMilestoneFactor: factor(2.15),
  loadMilestoneCarried: share(0.16),
  loadIndexTokens: whole(1450),
  loadWideIndexTokens: whole(2400),
  loadWideWindowTokens: whole(800_000),
  loadVersionFactor: factor(0.25),
  loadVersionFreeBits: factor(3.6),
  loadVersionBitCost: factor(0.03),

  ledgerDialogueChars: whole(360),
  ledgerDialogueHeadChars: whole(265),
  ledgerDialogueTailChars: whole(85),
  ledgerTrajectoryChars: whole(1200),
  ledgerTrajectoryHeadChars: whole(860),
  ledgerTrajectoryTailChars: whole(300),
  ledgerOpeningShare: share(0.5),
  pointingLeastTokens: whole(64),
  pointingMostTokens: whole(400),

  mapUserFactor: factor(3.4),
  mapAssistantFactor: factor(1.5),
  mapToolFactor: factor(0.85),
  mapScriptFactor: factor(1.15),
  mapHanFactor: factor(0.85),
  mapPathBonus: factor(0.85),
  mapMixedBonus: factor(0.85),
  mapCapitalsBonus: factor(0.75),
  mapCommonShare: share(0.45),
  mapCommonStretches: whole(10),
  mapWords: whole(9),
  mapWordLeastChars: whole(3),
  mapWordMostChars: whole(38),
  mapPathChars: whole(34),
  mapSnippetChars: whole(78),
  mapStretchEntries: whole(20),
  mapLeastStretches: whole(16),
  mapMostStretches: whole(90),
  mapUserChars: whole(8000),
  mapAssistantHeadChars: whole(3500),
  mapAssistantTailChars: whole(1500),
  mapToolHeadChars: whole(1600),
  mapToolTailChars: whole(800),
  mapCallHeadChars: whole(1200),
  mapCallMiddleChars: whole(1200),
  mapCallTailChars: whole(1000),
  mapScriptChars: whole(4000),
  mapHanChars: whole(2500),

  receiptTargetChars: whole(72),
  receiptExitChars: whole(600),
  receiptScanChars: whole(800),
  receiptUrlChars: whole(120),
  receiptUrls: whole(2),
  receiptErrors: whole(2),
  receiptFacts: whole(3),
  receiptDetails: whole(3),
  receiptLineChars: whole(54),

  spineRecentFrom: share(0.82),
  spineRecentShare: share(0.56),
  spineReceiptReserveShare: share(0.65),
  spineReceiptReserveMost: share(0.08),
  spineReplyMostChars: whole(2200),
  spineReplyLeastChars: whole(920),
  spineReplyCharsPerFold: whole(90),
  spineReplyHeadShare: share(0.68),
  spineReplyTailLeastChars: whole(180),
  spineReceiptsAlone: whole(4),
  spineReceiptsBesideWords: whole(2),
  spineCallsNamed: whole(4),
  signalReply: factor(0.65),
  signalCall: factor(0.55),
  signalFact: factor(0.35),
  signalFactsMost: factor(1.8),
  signalFactChars: whole(2400),
  signalMilestone: factor(1.15),
  signalStructured: factor(0.35),
  signalTellingReceipt: factor(2.15),
  signalReceipt: factor(0.95),
  signalSuperseded: factor(0.85),
  signalReads: factor(0.65),
} as const satisfies Readonly<Record<string, Bound>>

/** The first of each pair is at most the second. */
const ORDERED: readonly (readonly [CompactionParameter, CompactionParameter])[] = [
  ['answeredLeastTokens', 'answeredMostTokens'],
  ['pointingLeastTokens', 'pointingMostTokens'],
  ['retainReplyLeastTokens', 'retainReplyMostTokens'],
  ['mapWordLeastChars', 'mapWordMostChars'],
  ['mapLeastStretches', 'mapMostStretches'],
  ['spineReplyLeastChars', 'spineReplyMostChars'],
  ['ledgerDialogueHeadChars', 'ledgerDialogueChars'],
  ['ledgerTrajectoryHeadChars', 'ledgerTrajectoryChars'],
]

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
    ORDERED.every(([least, most]) => (read(least) as number) <= (read(most) as number))
  )
}

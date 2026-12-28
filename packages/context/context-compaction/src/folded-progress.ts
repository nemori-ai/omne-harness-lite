import { MILESTONE_WORDS } from './folded-receipts.ts'
import { flattenText } from './folded-text.ts'
import { retainPercentOf, type StateFoldedWzConfiguration } from './default-configuration.ts'
import { isPriorFolded, type FoldEntry, type FoldGenre } from './folded-entries.ts'
import { evaluateOnlineHandoffSensor, type OnlineHandoffSensorReading } from './handoff-sensor.ts'

export type FoldMeta = Readonly<{
  epoch: number
  inv: number
  mut: number
  dup: number
  steps: number
}>

const META_RE =
  /^\[OMNE_FOLD_META epoch=(\d+) inv=(\d+) mut=(\d+(?:\.\d+)?) dup=(\d+) steps=(\d+)\]$/

export const metaLineOf = ({ epoch, inv, mut, dup, steps }: FoldMeta): string =>
  `[OMNE_FOLD_META epoch=${epoch} inv=${inv} mut=${mut} dup=${dup} steps=${steps}]`

export function readMetaLine(line: string): FoldMeta | null {
  const matched = META_RE.exec(line)
  if (matched === null) return null
  const [epoch, inv, mut, dup, steps] = matched.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ]
  return { epoch, inv, mut, dup, steps }
}

export function sensorReadingOf(args: {
  genre: FoldGenre
  progress: FoldMeta
  windowTokens: number
  configuration: StateFoldedWzConfiguration
}): OnlineHandoffSensorReading {
  const { genre, progress, windowTokens, configuration } = args
  const retainPercent = retainPercentOf(configuration, genre)
  const estimatedRetain = Math.floor((windowTokens * retainPercent) / 100)
  const hotCapacity = Math.max(
    1,
    Math.floor((windowTokens * configuration.postCompactionMaxPercent) / 100) - estimatedRetain,
  )
  const invariantTokens = Math.floor(progress.inv)
  return evaluateOnlineHandoffSensor({
    epoch: progress.epoch,
    requiredHotTokens: Math.floor(progress.inv + progress.mut),
    hotCapacityTokens: hotCapacity,
    evictedHighPriorityTokens: Math.max(0, invariantTokens - hotCapacity),
    totalHighPriorityTokens: Math.max(1, invariantTokens),
    duplicateSymbolVersionsMax: Math.max(
      1,
      Math.round(progress.dup * configuration.loadVersionFactor),
    ),
    epsilon: configuration.handoffDistortionThreshold,
    versionFreeBits: configuration.loadVersionFreeBits,
    versionBitCost: configuration.loadVersionBitCost,
    steps: progress.steps,
    handoffSteps: configuration.handoffSteps,
  })
}

const SYMBOL_RE = /[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+/g

function isMilestone(entry: FoldEntry): boolean {
  if (entry.calls.length === 0) return true
  const low = entry.text.slice(0, 1600).toLowerCase()
  return MILESTONE_WORDS.some(keyword => low.includes(keyword))
}

export function readPriorFoldState(entries: readonly FoldEntry[]): {
  meta: FoldMeta | null
  blocks: number
} {
  let meta: FoldMeta | null = null
  let blocks = 0
  for (const entry of entries) {
    if (!isPriorFolded(entry)) continue
    blocks += 1
    for (const line of entry.text.split(/\r?\n/u)) {
      meta = readMetaLine(line.trim()) ?? meta
    }
  }
  return { meta, blocks }
}

/** Whether a user entry is the person speaking, not a notification the harness put in the user's place. */
function isSpoken(raw: string): boolean {
  return (
    raw.length > 0 &&
    !raw.startsWith('<task-notification>') &&
    !raw.startsWith('<command-message>loop') &&
    !raw.startsWith('[SYSTEM NOTIFICATION')
  )
}

/** The hot tokens one entry adds: what a person said, and an assistant's milestone. */
function hotTokensOf(
  entry: FoldEntry,
  by: StateFoldedWzConfiguration,
): Readonly<{ user: number; mut: number }> {
  if (entry.role === 'user')
    return {
      user: isSpoken(flattenText(entry.text)) ? Math.min(by.loadUserTokens, entry.tokens) : 0,
      mut: 0,
    }
  if (entry.role === 'assistant' && entry.text.trim().length > 0 && isMilestone(entry))
    return { user: 0, mut: Math.min(by.loadMilestoneTokens, entry.tokens) }
  return { user: 0, mut: 0 }
}

/** The most versions any symbol of this epoch has across the folds before it. */
function duplicatesOf(
  previous: number,
  symbols: ReadonlySet<string>,
  priorTexts: readonly string[],
) {
  let dup = previous
  for (const symbol of symbols) {
    const recurred = priorTexts.some(text => text.includes(symbol))
    dup = Math.max(dup, recurred ? previous + 1 : 1)
  }
  return dup
}

export function advanceFoldProgress(
  previous: FoldMeta,
  summarized: readonly FoldEntry[],
  windowTokens: number,
  by: StateFoldedWzConfiguration,
): FoldMeta {
  let userTokens = 0
  let mutTokens = 0
  let steps = 0
  const symbols = new Set<string>()
  const priorTexts: string[] = []
  for (const entry of summarized) {
    if (isPriorFolded(entry)) {
      priorTexts.push(entry.text)
      continue
    }
    if (entry.role === 'assistant') steps += 1
    const hot = hotTokensOf(entry, by)
    userTokens += hot.user
    mutTokens += hot.mut
    for (const symbol of entry.text.slice(0, 2000).matchAll(SYMBOL_RE)) symbols.add(symbol[0])
  }
  const epochUserCapped = Math.min(by.loadUserMostTokens, userTokens)
  const epochMutCapped = Math.min(
    by.loadMilestoneMostTokens,
    Math.floor(mutTokens * by.loadMilestoneFactor),
  )
  const idxStep =
    windowTokens >= by.loadWideWindowTokens ? by.loadWideIndexTokens : by.loadIndexTokens
  return {
    epoch: previous.epoch + 1,
    inv: previous.inv + epochUserCapped + idxStep,
    mut: previous.mut * by.loadMilestoneCarried + epochMutCapped,
    dup: duplicatesOf(previous.dup, symbols, priorTexts),
    steps: previous.steps + steps,
  }
}

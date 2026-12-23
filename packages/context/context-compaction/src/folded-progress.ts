import { flattenText } from './folded-text.ts'
import type { StateFoldedWzConfiguration } from './default-configuration.ts'
import type { FoldEntry, FoldGenre } from './folded-entries.ts'
import { evaluateOnlineHandoffSensor, type OnlineHandoffSensorReading } from './handoff-sensor.ts'

export type FoldMeta = Readonly<{ epoch: number; inv: number; mut: number; dup: number }>

export function sensorReadingOf(args: {
  genre: FoldGenre
  progress: FoldMeta
  windowTokens: number
  configuration: StateFoldedWzConfiguration
}): OnlineHandoffSensorReading {
  const { genre, progress, windowTokens, configuration } = args
  const retainPercent =
    genre === 'dialogue'
      ? configuration.dialogueRetainPercent
      : configuration.trajectoryRetainPercent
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
    duplicateSymbolVersionsMax: Math.max(1, Math.round(progress.dup * 0.25)),
    epsilon: configuration.handoffDistortionThreshold,
  })
}

const MILESTONE_KEYWORDS = [
  'root cause',
  'decided',
  'fixed',
  'merged',
  'rejected',
  'refused',
  'failed',
  'passed',
  'concluded',
  '根因',
  '结论',
  '决定',
  '采纳',
  '放弃',
  '回滚',
  '通过',
  '失败',
  '上限',
  '红线',
]

const SYMBOL_RE = /[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+/g
const META_RE = /^\[OMNE_FOLD_META epoch=(\d+) inv=(\d+) mut=(\d+(?:\.\d+)?) dup=(\d+)\]$/

function isMilestone(entry: FoldEntry): boolean {
  if (entry.calls.length === 0) return true
  const low = entry.text.slice(0, 1600).toLowerCase()
  return MILESTONE_KEYWORDS.some(keyword => low.includes(keyword))
}

export function readPriorFoldState(entries: readonly FoldEntry[]): {
  meta: FoldMeta | null
  blocks: number
} {
  let meta: FoldMeta | null = null
  let blocks = 0
  for (const entry of entries) {
    if (!isPriorFoldEntry(entry)) continue
    blocks += 1
    for (const line of entry.text.split(/\r?\n/u)) {
      const matched = META_RE.exec(line.trim())
      if (matched === null) continue
      meta = {
        epoch: Number(matched[1]),
        inv: Number(matched[2]),
        mut: Number(matched[3]),
        dup: Number(matched[4]),
      }
    }
  }
  return { meta, blocks }
}

export function isPriorFoldEntry(entry: FoldEntry): boolean {
  return (
    entry.role === 'compaction' ||
    entry.text.includes('[OMNE_CONTINUITY_BATON_V1]') ||
    entry.text.includes('[OMNE_WZ_SPINE_V3]')
  )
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
function hotTokensOf(entry: FoldEntry): Readonly<{ user: number; mut: number }> {
  const raw = flattenText(entry.text)
  if (entry.role === 'user')
    return { user: isSpoken(raw) ? Math.min(450, entry.tokens) : 0, mut: 0 }
  if (entry.role === 'assistant' && raw.length > 0 && isMilestone(entry))
    return { user: 0, mut: Math.min(180, entry.tokens) }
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
): FoldMeta {
  let userTokens = 0
  let mutTokens = 0
  const symbols = new Set<string>()
  const priorTexts: string[] = []
  for (const entry of summarized) {
    if (isPriorFoldEntry(entry)) {
      priorTexts.push(entry.text)
      continue
    }
    const hot = hotTokensOf(entry)
    userTokens += hot.user
    mutTokens += hot.mut
    for (const symbol of entry.text.slice(0, 2000).matchAll(SYMBOL_RE)) symbols.add(symbol[0])
  }
  const epochUserCapped = Math.min(2600, userTokens)
  const epochMutCapped = Math.min(13500, Math.floor(mutTokens * 2.15))
  const idxStep = windowTokens >= 800_000 ? 2400 : 1450
  return {
    epoch: previous.epoch + 1,
    inv: previous.inv + epochUserCapped + idxStep,
    mut: previous.mut * 0.16 + epochMutCapped,
    dup: duplicatesOf(previous.dup, symbols, priorTexts),
  }
}

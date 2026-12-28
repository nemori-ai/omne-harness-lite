import type { VisibleHistoryEntry } from '@omne-harness/agent-contract'
import type { RecordEntryRef } from '@omne-harness/message'
import { foldEntriesOf, genreOf, isPriorFolded, type FoldEntry } from './folded-entries.ts'
import { freshOrdinals, parsePriorArtifacts } from './folded-encoder.ts'
import { buildUserLedger, collectLedger, LEDGER_LINE_RE, SENT_MARK } from './folded-ledger.ts'
import {
  DEFAULT_COMPACTION_CONFIGURATION,
  type StateFoldedWzConfiguration,
} from './default-configuration.ts'
import { latestStatements } from './folded-recent.ts'
import { buildSpine, changesOf, collectSpine, type SpineItem } from './folded-spine.ts'
import { estimateTokens } from './folded-text.ts'
import { atOnce } from './stretches.ts'

const LEAD =
  'What was said and done in this conversation before the words that follow, told short. Later lines supersede earlier ones.'
const STATED = 'What the person asked last:'
const SAID = 'What the person said, oldest first:'
const DONE = 'What was changed, or tried and failed:'
const DOING = 'The agent is in the middle of work now. Its latest actions, oldest first:'
const CHANGE_RE = /^\[e\d+ ACT[^\]]*\]:? /u
/** A reference is for a reader that can open what it names; one that only listens and speaks cannot. */
const REFERENCE_RE = /\[(image|voice|file) \{[^}]*\}\]/gu

const bare = (line: string): string => line.replaceAll(REFERENCE_RE, '[$1]')
const part = (title: string, lines: readonly string[]): readonly string[] =>
  lines.length === 0 ? [] : [[title, ...lines.map(line => `- ${bare(line)}`)].join('\n')]

function saidOf(text: string): readonly string[] {
  return text.split('\n').flatMap(line => {
    const said = LEDGER_LINE_RE.exec(line)?.[2]
    return said === undefined ? [] : [said.replace(SENT_MARK, '(sent by the system)')]
  })
}

function changedOf(
  spine: readonly SpineItem[],
  tokens: number,
  by: StateFoldedWzConfiguration,
): readonly string[] {
  const text = buildSpine(changesOf(spine), tokens, 1, by)
  return text.split('\n').flatMap(line => {
    const change = CHANGE_RE.exec(line)
    return change === null ? [] : [line.slice(change[0].length)]
  })
}

function doingOf(entries: readonly FoldEntry[], most: number): string | null {
  const answered = entries.findLastIndex(
    ({ role, calls }) => role === 'user' || (role === 'assistant' && calls.length === 0),
  )
  const calls = entries.slice(answered + 1).flatMap(entry => entry.calls)
  if (calls.length === 0) return null
  const shown = calls.slice(-most).map(({ said: { tool, target } }) => {
    return target === null ? tool : `${tool}: ${target}`
  })
  return part(DOING, shown).join('')
}

/** What a live call is told of a history it cannot take as it was: plain words, with nothing to look anything up by. */
export function callHandover(
  history: readonly VisibleHistoryEntry[],
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): Readonly<{
  folds: ReadonlySet<RecordEntryRef>
  doing: string | null
  earlier(tokens: number): string
}> {
  const logOrder = history.map(entry => entry.ref)
  const entries = foldEntriesOf(history, logOrder)
  const earlier = (tokens: number): string => {
    const prior = parsePriorArtifacts(entries, by)
    const fresh = entries.filter(entry => !isPriorFolded(entry))
    const ordinals = freshOrdinals(fresh, prior.carriedMax, prior.base)
    const read = { history: { entries: history, logOrder } }
    const epoch = prior.meta?.epoch ?? 0
    const spine = atOnce(collectSpine(read, prior.spine, entries, ordinals, epoch, by))
    const genre = genreOf(entries, by)
    const ledger = collectLedger(prior.ledger, entries, null, genre, ordinals, by).map(
      ({ pointing: _pointing, ...item }) => ({ ...item, archive: null }),
    )
    const stated = latestStatements(prior.statements, fresh, ordinals, by.statementsKept)
    const most = tokens * by.callStatementsShare
    let left = most
    const last = stated.findLastIndex(({ text }) => (left -= estimateTokens(text)) < 0)
    const asked = stated.slice(last + 1).map(({ text }) => text.replaceAll('\n', '\n  '))
    const room = tokens - estimateTokens(LEAD) - (most - Math.max(0, left))
    const ledgerRoom = Math.floor(room * by.callLedgerShare)
    const said = saidOf(buildUserLedger(ledger, prior.leftOut, ledgerRoom, by))
    const used = said.reduce((sum, line) => sum + estimateTokens(line), 0)
    const parts = [
      ...part(SAID, said),
      ...part(DONE, changedOf(spine, Math.floor(room - used), by)),
      ...part(STATED, asked),
    ]
    return parts.length === 0 ? '' : [LEAD, ...parts].join('\n\n')
  }
  return {
    folds: new Set(entries.filter(isPriorFolded).map(entry => entry.ref)),
    doing: doingOf(entries, by.callActionsShown),
    earlier,
  }
}

import type { FoldEntry } from './folded-entries.ts'

export type FoldCall = FoldEntry['calls'][number]

/** A line that opens by telling how a process ended; the same words further in a line are what it printed. */
const RECEIPT_EXIT_RE =
  /^(?:\w+ )?(?:exit\s+code[:\s]+|exited\s+with\s+code\s+|failed\s+exit=|completed exit=\{"kind":"code","code":)(-?\d+)/im
const RECEIPT_SIGNAL_RE = /^completed exit=\{"kind":"signal","signal":"(\w+)"/m
/** How a tool that keeps no fact of it opens the text of a call it did not do. */
const REFUSED_RE =
  /^(?:\[error\]|error\b|rejected\b|unknown\b|unavailable\b|(?:not )?[a-z-]+ reason=|\w+ \w+: (?:no call\b|denied\b|unavailable\b))/iu
const OUTCOMES: Readonly<Record<NonNullable<FoldEntry['outcome']>, string>> = {
  failed: 'err',
  stopped: 'stopped',
  denied: 'denied',
  background: 'background',
}
const RECEIPT_ERR_CODE_RE =
  /\b(?:TS\d{4}|E[A-Z0-9_]{3,20}|ERR_[A-Z0-9_]{3,28}|HTTP\s*[45]\d{2}|[A-Za-z0-9_]+Error|FAILED|FAIL|PASS|ok)\b/g
const QUANT_FACT_RE =
  /\b\d+(?:\.\d+)?\s*(?:ms|s|sec|kB|KB|MB|GB|tok|tokens|%|pp|rows|items|files|tests|passed|failed)\b|#[1-9]\d{2,5}\b|\b[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+\.(?:ts|tsx|js|mjs|py|md|json|tla|rs|go|sh|gz|mp4|svg)\b/g
export const READ_ONLY_TOOLS = new Set([
  'read',
  'read_file',
  'grep',
  'glob',
  'ls',
  'find',
  'search',
  'list',
  'show',
  'sessions',
  'toolsearch',
])
/** What these bring back is what a person answered: no later call brings it back. */
export const ANSWERED_TOOLS = new Set(['ask'])
const MILESTONE_SIGNAL_WORDS = [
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
export function hasNonAscii(text: string): boolean {
  for (const char of text) if ((char.codePointAt(0) ?? 0) >= 0x80) return true
  return false
}

export function matches(pattern: RegExp, text: string): string[] {
  const fresh = new RegExp(
    pattern.source,
    pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
  )
  return [...text.matchAll(fresh)].map(item => item[0])
}

const TARGET_CHARS = 72

function compactTargetText(value: string): string {
  const text = value.trim().split(/\s+/u).join(' ')
  if (/^[\w@.~-]*(?:\/[\w@.~-]+)+$/u.test(text)) {
    const parts = text.split('/')
    return parts.length > 3 ? parts.slice(-3).join('/') : text
  }
  const points = Array.from(text)
  return points.length > TARGET_CHARS ? `${points.slice(0, TARGET_CHARS - 3).join('')}...` : text
}

export function callText({ said }: FoldCall): string {
  return said.target === null ? said.tool : `${said.tool}(${compactTargetText(said.target)})`
}

function nonEmptyLines(text: string): string[] {
  return text
    .split(/\r?\n/u)
    .map(line => line.trim())
    .filter(line => line.length > 0)
}

function exitOf(toolText: string): string | null {
  const parts = [toolText.slice(0, 600), toolText.slice(-600)]
  for (const part of parts) {
    const exit = RECEIPT_EXIT_RE.exec(part) ?? RECEIPT_SIGNAL_RE.exec(part)
    if (exit !== null) return `exit=${exit[1] ?? ''}`
  }
  return null
}

function outcomeStatus(toolText: string, outcome: FoldEntry['outcome']): string {
  if (outcome !== undefined && outcome !== 'failed') return OUTCOMES[outcome]
  const failed = outcome === 'failed'
  const exit = exitOf(toolText)
  if (exit !== null && !(failed && exit === 'exit=0')) return exit
  return failed || REFUSED_RE.test(toolText) ? 'err' : 'ok'
}

export function wentWell(
  result: Readonly<{ text: string; outcome?: FoldEntry['outcome'] }>,
): boolean {
  return /^(?:ok|exit=0)$/u.test(outcomeStatus(result.text, result.outcome))
}

function quantSegmentsOf(lines: readonly string[]): string[] {
  return [lines[0] ?? '', lines.at(-1) ?? '', lines.length >= 2 ? (lines.at(-2) ?? '') : '']
}

function addSegmentQuants(quants: string[], segment: string): boolean {
  for (const fact of matches(QUANT_FACT_RE, segment)) {
    if (quants.includes(fact)) continue
    quants.push(fact)
    if (quants.length >= 3) return true
  }
  return false
}

function collectQuants(lines: readonly string[]): string[] {
  const quants: string[] = []
  for (const segment of quantSegmentsOf(lines)) {
    if (addSegmentQuants(quants, segment)) return quants
  }
  return quants
}

function collectErrors(toolText: string): string[] {
  const errs: string[] = []
  for (const candidate of matches(
    RECEIPT_ERR_CODE_RE,
    `${toolText.slice(0, 800)} ${toolText.slice(-800)}`,
  )) {
    if (candidate !== 'ok' && candidate !== 'PASS' && !errs.includes(candidate))
      errs.push(candidate)
    if (errs.length >= 2) return errs
  }
  return errs
}

const URL_ANCHOR_RE = /https?:\/\/[^\s"'<>`)\]}]+/gu
const URL_ANCHOR_CHARS = 120

function collectUrls(toolText: string): string[] {
  const urls: string[] = []
  const span = `${toolText.slice(0, 800)} ${toolText.slice(-800)}`
  for (const found of matches(URL_ANCHOR_RE, span)) {
    const points = Array.from(found)
    const url =
      points.length <= URL_ANCHOR_CHARS ? found : points.slice(0, URL_ANCHOR_CHARS).join('')
    if (!urls.includes(url)) urls.push(url)
    if (urls.length >= 2) return urls
  }
  return urls
}

export function extractToolOutcomeMicro(
  toolText: string,
  options: Readonly<{ urlAnchors?: boolean; outcome?: FoldEntry['outcome'] }> = {},
): string {
  const status = outcomeStatus(toolText, options.outcome)
  const lines = nonEmptyLines(toolText)
  if (lines.length === 0) return status === 'ok' ? 'empty' : status
  const quants = collectQuants(lines)
  const errs = collectErrors(toolText)
  const urls = options.urlAnchors === true ? collectUrls(toolText) : []
  const extras = [...urls, ...errs, ...quants].slice(0, 3)
  if (extras.length > 0) return `${status} [${extras.join(', ')}]`
  // A tool says why it refused first and how it is used after; a command says how it went at its end.
  const line = ((status === 'err' ? lines[0] : lines.at(-1)) ?? '').slice(0, 54)
  // The last of several lines is named for what it is: bare, the end of a list reads as what was found or chosen.
  return status === 'err' || lines.length === 1
    ? `${status} (${line})`
    : `${status}, last line printed: "${line}"`
}

export function scoreAssistantSignal(text: string, hasMutatingCall: boolean): number {
  let score = 1
  if (hasMutatingCall) score += 0.55
  const hits = matches(QUANT_FACT_RE, text.slice(0, 2400)).length
  score += Math.min(1.8, hits * 0.35)
  const low = text.toLowerCase()
  if (MILESTONE_SIGNAL_WORDS.some(word => low.includes(word))) score += 1.15
  if (text.includes('=') || text.includes('`')) score += 0.35
  return Math.round(score * 1000) / 1000
}

export function quotaAmount(text: string): boolean {
  if (matches(QUANT_FACT_RE, text).length > 0) return true
  if (text.includes('exit=') && !text.includes('exit=0')) return true
  return text.includes('err')
}

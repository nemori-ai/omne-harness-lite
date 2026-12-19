import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { inflateRawSync } from 'node:zlib'

export type LogEntry = Readonly<{ position: string; kind: string; body: Record<string, unknown> }>

export type SessionLog = Readonly<{
  session: string
  entries: readonly LogEntry[]
  kinds: readonly string[]
  started: number
  attemptsStarted: number
  terminals: readonly string[]
  terminalRuns: readonly string[]
  users: readonly string[]
  assistants: readonly string[]
  tools: readonly string[]
  inputs: readonly string[]
  batches: readonly (readonly string[])[]
}>

const TENANT_DOMAIN_PREFIX = '74656e616e742f'
// Owner domains keep the log with the session: the file name is the hex of "session/<hash>".
const SESSION_DOMAIN_PREFIX = '73657373696f6e2f'

const SHARED_MEDIA = 'application/vnd.omne.shared-json'

function unpacked(cell: Uint8Array): string {
  const bytes = Buffer.from(cell)
  try {
    return inflateRawSync(bytes.subarray(1)).toString('utf8')
  } catch {
    return bytes.subarray(1).toString('utf8')
  }
}

function sharedContent(db: DatabaseSync, digest: string): string {
  const row = db
    .prepare('select media, payload from sl_blob where digest = ? limit 1')
    .get(digest) as { media: string; payload: Uint8Array } | undefined
  if (row === undefined) throw new Error(`the shared content ${digest} is not in this domain`)
  const payload = unpacked(row.payload)
  if (row.media !== SHARED_MEDIA) return payload
  const { segments } = JSON.parse(payload) as {
    segments: readonly ({ text: string } | { digest: string })[]
  }
  return segments
    .map(segment => ('text' in segment ? segment.text : sharedContent(db, segment.digest)))
    .join('')
}

function bodyOf(db: DatabaseSync, entry: Uint8Array): Record<string, unknown> {
  const body = ((JSON.parse(unpacked(entry)) as Record<string, unknown>)['body'] ?? {}) as Record<
    string,
    unknown
  >
  const digest = body['messageBody']
  if (typeof digest !== 'string') return body
  const { messageBody: _named, ...rest } = body
  return { ...rest, message: JSON.parse(sharedContent(db, digest)) as unknown }
}

export function blocksText(body: Record<string, unknown>): string {
  const message = body['message'] as { blocks?: { kind?: string; text?: string }[] } | undefined
  return (message?.blocks ?? [])
    .filter(block => block.kind === 'text')
    .map(block => block.text ?? '')
    .join('')
}

function summarize(session: string, entries: LogEntry[]): SessionLog {
  const of = (kind: string) => entries.filter(entry => entry.kind === kind)
  return {
    session,
    entries,
    kinds: entries.map(entry => entry.kind),
    started: of('run.started').length,
    attemptsStarted: of('run.attempt-started').length,
    terminals: of('run.terminal').map(entry => {
      const terminal = entry.body['terminal'] as { outcome?: string } | undefined
      return terminal?.outcome ?? 'unknown'
    }),
    terminalRuns: of('run.terminal').map(entry => {
      const terminal = entry.body['terminal'] as { run?: string } | undefined
      return terminal?.run ?? 'unknown'
    }),
    users: of('message.user').map(entry => blocksText(entry.body)),
    assistants: of('message.assistant').map(entry => blocksText(entry.body)),
    tools: of('message.tool').map(entry => JSON.stringify(entry.body)),
    inputs: of('intake.routed').map(entry => String(entry.body['input'])),
    batches: of('run.batch-taken').map(entry => {
      const batch = entry.body['batch'] as { ordered?: string[] } | undefined
      return batch?.ordered ?? []
    }),
  }
}

type Stored = { position: unknown; kind: string; body: Record<string, unknown> }

function entriesIn(file: string, session: string, readOnly: boolean): Stored[] {
  const db = new DatabaseSync(file, { readOnly })
  try {
    const rows = db
      .prepare('select position, kind, entry from sl_entry where session like ? order by rowid')
      .all(`${session}%`) as { position: unknown; kind: string; entry: Uint8Array }[]
    return rows.map(row => ({
      position: row.position,
      kind: row.kind,
      body: bodyOf(db, row.entry),
    }))
  } finally {
    db.close()
  }
}

const walHeader = (file: string): string =>
  existsSync(`${file}-wal`) ? readFileSync(`${file}-wal`).subarray(0, 32).toString('hex') : ''

/** A domain its holder keeps locked cannot be opened from here; its bytes can be copied. The copy is whole
 *  when the WAL was not started again while it was taken: the WAL then holds every frame the main file lacks. */
function entriesOfCopy(file: string, session: string): Stored[] {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'matrix-log-')))
  try {
    const before = walHeader(file)
    copyFileSync(file, join(dir, 'copy.sqlite'))
    if (before !== '') copyFileSync(`${file}-wal`, join(dir, 'copy.sqlite-wal'))
    if (walHeader(file) !== before) throw new Error('the WAL was started again during the copy')
    return entriesIn(join(dir, 'copy.sqlite'), session, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function storedEntries(file: string, session: string): Stored[] {
  try {
    return entriesIn(file, session, true)
  } catch {
    try {
      return entriesOfCopy(file, session)
    } catch {
      return []
    }
  }
}

export function readSessionLog(domainsDir: string, session: string): SessionLog | null {
  if (!existsSync(domainsDir)) return null
  for (const name of readdirSync(domainsDir).filter(
    n =>
      n.endsWith('.sqlite') &&
      (n.startsWith(TENANT_DOMAIN_PREFIX) || n.startsWith(SESSION_DOMAIN_PREFIX)),
  )) {
    const rows = storedEntries(join(domainsDir, name), session)
    if (rows.length === 0) continue
    try {
      return summarize(
        session,
        rows.map(row => ({ position: String(row.position), kind: row.kind, body: row.body })),
      )
    } catch {
      continue
    }
  }
  return null
}

export function runsSettled(log: SessionLog | null): boolean {
  return log !== null && log.started > 0 && log.started === log.terminals.length
}

export function inputTakenCounts(log: SessionLog): number[] {
  return log.inputs.map(input => log.batches.filter(batch => batch.includes(input)).length)
}

// @module-tag slow
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { unpackText } from '@omne-harness/sql-contract/worker'
import { describe, expect, it } from 'vitest'
import { cliOk } from '../support/planned-model.ts'
import {
  executionFailures,
  onReleaseTree,
  pollUntil,
  sqliteFiles,
  sse,
} from '../support/release-tree.ts'

const MODEL = 'minimax/minimax-m4'
const REPLY_BYTES = 2 * 1024 * 1024
const PIECE = 4096

const FILES = 3
const FILE_BYTES = 720_000

const reportText = (file: number): string => {
  const lines: string[] = []
  let size = 0
  for (let line = 1; size < FILE_BYTES; line += 1) {
    const text = `file ${String(file)} line ${String(line).padStart(6, '0')}: a report stored in pieces\n`
    lines.push(text)
    size += text.length
  }
  return lines.join('').slice(0, FILE_BYTES)
}

type Write = Readonly<{ path: string; text: string }>

function writeCallsStream(writes: readonly Write[]): string {
  const chunk = (delta: object, finish: string | null = null) => ({
    model: MODEL,
    provider: 'Minimax',
    choices: [{ index: 0, delta, finish_reason: finish }],
  })
  const calls = writes.flatMap(({ path, text }, index) => {
    const call = JSON.stringify({
      command: 'write',
      params: { mode: 'create', parents: true, path, text },
    })
    const opening = chunk({
      tool_calls: [
        {
          index,
          id: `call_report_${String(index)}`,
          type: 'function',
          function: { name: 'Files', arguments: '' },
        },
      ],
    })
    const pieces = []
    for (let at = 0; at < call.length; at += PIECE)
      pieces.push(
        chunk({ tool_calls: [{ index, function: { arguments: call.slice(at, at + PIECE) } }] }),
      )
    return [opening, ...pieces]
  })
  return sse([
    chunk({ role: 'assistant', content: '', reasoning: 'Write the report in three files.' }),
    ...calls,
    {
      ...chunk({}, 'tool_calls'),
      usage: { prompt_tokens: 1000, completion_tokens: 500_000, total_tokens: 501_000 },
    },
  ])
}

type Stored = Readonly<{ table: string; total: number; largest: number; sample: string }>

const unpackedText = (value: unknown): string | null => {
  if (typeof value === 'string') return value
  if (!(value instanceof Uint8Array)) return null
  if (value[0] !== 0 && value[0] !== 1) return Buffer.from(value).toString('latin1')
  try {
    return unpackText(value)
  } catch {
    return Buffer.from(value).toString('latin1')
  }
}

function storageReading(storageRoot: string): readonly Stored[] {
  const tables = new Map<string, { total: number; largest: number; sample: string }>()
  for (const file of sqliteFiles(storageRoot)) {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
    try {
      const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
        name: string
      }[]
      for (const { name } of names)
        for (const row of db.prepare(`SELECT * FROM "${name}"`).all())
          for (const value of Object.values(row)) {
            const text = unpackedText(value)
            if (text === null) continue
            const bytes = Buffer.byteLength(text)
            const seen = tables.get(name) ?? { total: 0, largest: 0, sample: '' }
            seen.total += bytes
            if (bytes > seen.largest) {
              seen.largest = bytes
              seen.sample = text.slice(0, 160)
            }
            tables.set(name, seen)
          }
    } finally {
      db.close()
    }
  }
  return [...tables]
    .map(([table, seen]) => ({ table, ...seen }))
    .toSorted((left, right) => right.total - left.total)
}

type LogEntry = Readonly<{ kind: string; text: string }>

function storedLog(storageRoot: string, session: string): readonly LogEntry[] {
  const entries: LogEntry[] = []
  for (const file of sqliteFiles(storageRoot)) {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
    try {
      const table = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sl_entry'")
        .get()
      if (table === undefined) continue
      const rows = db
        .prepare('SELECT kind, entry FROM sl_entry WHERE session = ? ORDER BY position')
        .all(session) as { kind: string; entry: Uint8Array }[]
      for (const row of rows) entries.push({ kind: row.kind, text: unpackText(row.entry) })
    } finally {
      db.close()
    }
  }
  return entries
}

function storedArguments(
  storageRoot: string,
): readonly Readonly<{ chunks: number; bytes: number }>[] {
  const kept: { chunks: number; bytes: number }[] = []
  for (const file of sqliteFiles(storageRoot)) {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
    try {
      const table = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tl_body_manifest'",
        )
        .get()
      if (table === undefined) continue
      kept.push(
        ...(db
          .prepare("SELECT chunks, bytes FROM tl_body_manifest WHERE body LIKE '#arguments/%'")
          .all() as { chunks: number; bytes: number }[]),
      )
    } finally {
      db.close()
    }
  }
  return kept
}

const outcomes = (entries: readonly LogEntry[]) =>
  entries
    .filter(entry => entry.kind === 'run.terminal')
    .map(entry => /"outcome":"([a-z-]+)"/u.exec(entry.text)?.[1] ?? 'unreadable')

describe('a reply above 2 MiB on the release tree', () => {
  it(
    'is decoded, kept in pieces in the log and the tool ledger, its three calls admitted and answered, and sent back whole in the next request',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const writes: readonly Write[] = Array.from({ length: FILES }, (_, file) => ({
        path: `report-${String(file)}.md`,
        text: reportText(file),
      }))
      const bodies: string[] = []
      const project = realpathSync(mkdtempSync(join(tmpdir(), 'two-mib-reply-')))
      try {
        await onReleaseTree(
          {
            permission: 'bypass-permissions',
            model: MODEL,
            unacknowledgedResults: 4,
            script: ({ body }) => {
              bodies.push(body)
              return {
                status: 200,
                contentType: 'text/event-stream',
                body:
                  bodies.length === 1
                    ? writeCallsStream(writes)
                    : sse([
                        {
                          model: MODEL,
                          provider: 'Minimax',
                          choices: [{ delta: { content: 'done' } }],
                        },
                        { choices: [{ delta: {}, finish_reason: 'stop' }] },
                      ]),
              }
            },
          },
          async tree => {
            const { workspace, instance } = (await cliOk(tree, ['workspace', 'register', project]))
              .body
            const session = String(
              (
                await cliOk(tree, [
                  'create-session',
                  '--definition',
                  'coding',
                  '--workspace',
                  String(workspace),
                  '--instance',
                  String(instance),
                ])
              ).body['session'],
            )
            await cliOk(tree, [
              'send-input',
              '--session',
              session,
              '--text',
              'write the long report',
            ])
            const log = await pollUntil(
              'the round ends',
              () => storedLog(tree.storageRoot, session),
              entries => outcomes(entries).length >= 1,
            )
            expect(
              outcomes(log),
              log
                .filter(entry => entry.kind === 'run.terminal')
                .map(entry => entry.text)
                .join('\n'),
            ).toEqual(['completed'])
            const results = log
              .filter(entry => entry.kind === 'message.tool')
              .flatMap(entry =>
                [...entry.text.matchAll(/"callId":"(call_report_\d)"/gu)].map(found => found[1]),
              )
            expect(results.toSorted()).toEqual(
              writes.map((_, index) => `call_report_${String(index)}`),
            )
            const kept = storedArguments(tree.storageRoot)
            expect(kept).toHaveLength(FILES)
            for (const { chunks, bytes } of kept) {
              expect(bytes).toBeGreaterThan(FILE_BYTES)
              expect(chunks).toBeGreaterThan(1)
            }
            expect(bodies).toHaveLength(2)
            const reply = Buffer.byteLength(writeCallsStream(writes))
            expect(reply).toBeGreaterThan(REPLY_BYTES)
            expect(Buffer.byteLength(bodies[1] ?? '')).toBeGreaterThan(REPLY_BYTES)
            for (const { text } of writes) expect(bodies[1]).toContain(text.split('\n').at(-2))
            expect(executionFailures(tree.storageRoot)).toEqual([])
            const answered = log
              .filter(entry => entry.kind === 'message.tool')
              .flatMap(entry =>
                [...entry.text.matchAll(/"text":"(\w+) request=/gu)].map(found => found[1]),
              )
            expect(answered).toEqual(writes.map(() => 'done'))
            for (const { path, text } of writes)
              expect(readFileSync(join(project, path), 'utf8') === text, path).toBe(true)
            const reading = storageReading(tree.storageRoot).slice(0, 12)
            console.log(
              [
                `two-mib-reply: reply stream ${String(reply)} bytes; per table, unpacked: total / largest / start of the largest`,
                ...reading.map(
                  item =>
                    `  ${item.table} ${String(item.total)} / ${String(item.largest)} / ${JSON.stringify(item.sample)}`,
                ),
              ].join('\n'),
            )
          },
        )
      } finally {
        rmSync(project, { recursive: true, force: true })
      }
    },
  )
})

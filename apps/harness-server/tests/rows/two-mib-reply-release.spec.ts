// @module-tag slow
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { unpackText } from '@omne-harness/sql-contract/worker'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { cliOk } from '../support/planned-model.ts'
import {
  executionFailures,
  onReleaseTree,
  pollUntil,
  sqliteFiles,
  sse,
  unsettledExecutions,
} from '../support/release-tree.ts'

const MODEL = 'minimax/minimax-m4'
const REPLY_BYTES = 2 * 1024 * 1024
const PIECE = 4096

const FILES = 3
const main = (asked: Asked): boolean => asked.tool('Files') !== undefined
const WARM: readonly Write[] = [{ path: 'note.md', text: 'a short note\n' }]
const CONTENT_TABLES = new Set(['sl_blob', 'tl_body_chunk', 'md_chunk'])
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

function writeCallsStream(writes: readonly Write[], name = 'call_report_'): string {
  const tokens = Math.min(
    500_000,
    writes.reduce((sum, { text }) => sum + text.length, 0),
  )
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
          id: `${name}${String(index)}`,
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
      usage: { prompt_tokens: 1000, completion_tokens: tokens, total_tokens: 1000 + tokens },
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
      const body = (digest: string): string => {
        const row = db
          .prepare('SELECT media, payload FROM sl_blob WHERE digest = ? LIMIT 1')
          .get(digest) as { media: string; payload: Uint8Array | string } | undefined
        if (row === undefined) return ''
        const text = typeof row.payload === 'string' ? row.payload : unpackText(row.payload)
        if (row.media !== 'application/vnd.omne.shared-json') return text
        const { segments } = JSON.parse(text) as {
          segments: readonly ({ text: string } | { digest: string })[]
        }
        return segments.map(each => ('text' in each ? each.text : body(each.digest))).join('')
      }
      for (const row of rows) {
        const text = unpackText(row.entry)
        const named = /"messageBody":(?:\{"kind":"string","value":)?"(sha256:[0-9a-f]+)"/u.exec(
          text,
        )
        entries.push({ kind: row.kind, text: named === null ? text : `${text}${body(named[1]!)}` })
      }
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
      const requests: Asked[] = []
      const project = realpathSync(mkdtempSync(join(tmpdir(), 'two-mib-reply-')))
      try {
        await onReleaseTree(
          {
            permission: 'bypass-permissions',
            model: MODEL,
            // The reply takes more of the window than a compaction is due at: here it is to go back whole.
            compactionTriggerPercent: '100',
            unacknowledgedResults: 4,
            script: ({ asked }) => {
              requests.push(asked)
              return {
                status: 200,
                contentType: 'text/event-stream',
                body:
                  main(asked) &&
                  asked.mentions('write the long report') &&
                  !asked.mentions('call_report_0')
                    ? writeCallsStream(writes)
                    : main(asked) &&
                        asked.mentions('write a short note') &&
                        !asked.mentions('call_warm_0')
                      ? writeCallsStream(WARM, 'call_warm_')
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
            const opened = async () =>
              String(
                (
                  await cliOk(tree, [
                    'create-session',
                    '--definition',
                    'general-purpose',
                    '--model',
                    MODEL,
                    '--workspace',
                    String(workspace),
                    '--instance',
                    String(instance),
                  ])
                ).body['session'],
              )
            const round = async (session: string, text: string) => {
              await cliOk(tree, ['send-input', '--session', session, '--text', text])
              return pollUntil(
                'the round ends',
                () => storedLog(tree.storageRoot, session),
                entries => outcomes(entries).length >= 1,
              )
            }
            // A small round in a session of its own makes the tree's one-time work happen (governance
            // activation, the first tool use); the measured round starts after its session is created.
            const warm = await opened()
            await round(warm, 'write a short note')
            await pollUntil(
              'the small round settles',
              () => unsettledExecutions(tree.storageRoot, warm),
              left => left === 0,
            )
            const session = await opened()
            const before = new Map(
              storageReading(tree.storageRoot).map(item => [item.table, item.total]),
            )
            const log = await round(session, 'write the long report')
            await pollUntil(
              'the long round settles',
              () => unsettledExecutions(tree.storageRoot, session),
              left => left === 0,
            )
            // The Model lets go of the reply it kept for the Agent once the Agent took it, after the settle.
            const held = (table: string) =>
              storageReading(tree.storageRoot).find(item => item.table === table)?.total ?? 0
            await pollUntil(
              'the Model lets go of the reply',
              () => held('md_part'),
              total => total <= (before.get('md_part') ?? 0),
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
            const kept = storedArguments(tree.storageRoot).filter(item => item.bytes > FILE_BYTES)
            expect(kept).toHaveLength(FILES)
            for (const { chunks, bytes } of kept) {
              expect(bytes).toBeGreaterThan(FILE_BYTES)
              expect(chunks).toBeGreaterThan(1)
            }
            const reply = Buffer.byteLength(writeCallsStream(writes))
            expect(reply).toBeGreaterThan(REPLY_BYTES)
            const next = requests.find(
              asked => asked.mentions('call_report_2') && asked.mentions('done\npath='),
            )?.transcript
            expect(Buffer.byteLength(next ?? '')).toBeGreaterThan(REPLY_BYTES)
            for (const { text } of writes) expect(next).toContain(text.split('\n').at(-2))
            expect(executionFailures(tree.storageRoot)).toEqual([])
            const answered = log
              .filter(entry => entry.kind === 'message.tool')
              .flatMap(entry =>
                [...entry.text.matchAll(/"text":"(\w+)\\npath=/gu)].map(found => found[1]),
              )
            expect(answered).toEqual(writes.map(() => 'done'))
            for (const { path, text } of writes)
              expect(readFileSync(join(project, path), 'utf8') === text, path).toBe(true)
            const grown = storageReading(tree.storageRoot)
              .map(item => ({ ...item, added: item.total - (before.get(item.table) ?? 0) }))
              .toSorted((left, right) => right.added - left.added)
            console.log(
              [
                `two-mib-reply: reply stream ${String(reply)} bytes; what the round added per table, unpacked: added / total / start of the largest`,
                ...grown
                  .slice(0, 12)
                  .map(
                    item =>
                      `  ${item.table} ${String(item.added)} / ${String(item.total)} / ${JSON.stringify(item.sample)}`,
                  ),
              ].join('\n'),
            )
            // C15: once the round settles the reply is kept once by each domain that keeps it for good (the
            // log's shared content, the Tool's arguments, the Model's body of the next request); what held it
            // for a while (the Agent's execution, the Model's custody) holds nothing any more.
            for (const item of grown)
              expect(item.added, item.table).toBeLessThanOrEqual(
                CONTENT_TABLES.has(item.table) ? reply + 256 * 1024 : reply / 4,
              )
          },
        )
      } finally {
        rmSync(project, { recursive: true, force: true })
      }
    },
  )

  it(
    'reads back a reply of one 1.5 MiB text through the protocol in pages of 64 KiB, the text whole',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const report = Array.from(
        { length: 30_000 },
        (_, line) => `第 ${String(line).padStart(5, '0')} 行：a "long" report\tin one text\n`,
      )
        .join('')
        .slice(0, 1_572_864)
      const textStream = sse([
        {
          model: MODEL,
          provider: 'Minimax',
          choices: [{ index: 0, delta: { role: 'assistant' } }],
        },
        ...Array.from({ length: Math.ceil(report.length / PIECE) }, (_, at) => ({
          model: MODEL,
          provider: 'Minimax',
          choices: [{ index: 0, delta: { content: report.slice(at * PIECE, (at + 1) * PIECE) } }],
        })),
        {
          model: MODEL,
          provider: 'Minimax',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1000, completion_tokens: 400_000, total_tokens: 401_000 },
        },
      ])
      await onReleaseTree(
        {
          permission: 'bypass-permissions',
          model: MODEL,
          script: ({ asked }) => ({
            status: 200,
            contentType: 'text/event-stream',
            body: main(asked)
              ? textStream
              : sse([
                  { model: MODEL, provider: 'Minimax', choices: [{ delta: { content: 'done' } }] },
                  { choices: [{ delta: {}, finish_reason: 'stop' }] },
                ]),
          }),
        },
        async tree => {
          const session = String(
            (
              await cliOk(tree, [
                'create-session',
                '--definition',
                'general-purpose',
                '--model',
                MODEL,
              ])
            ).body['session'],
          )
          await cliOk(tree, ['send-input', '--session', session, '--text', 'write it as text'])
          const log = await pollUntil(
            'the round ends',
            () => storedLog(tree.storageRoot, session),
            entries => outcomes(entries).length >= 1,
          )
          expect(outcomes(log)).toEqual(['completed'])
          const read = await tree.cli([
            'read-history',
            '--session',
            session,
            '--page-bytes',
            '65536',
            '--json',
          ])
          expect(read.status, read.stderr).toBe(0)
          const entries = (
            JSON.parse(read.stdout) as { body: { entries: Record<string, unknown>[] } }
          ).body.entries
          const texts = entries
            .filter(entry => entry['kind'] === 'message.assistant')
            .flatMap(
              entry =>
                (entry['payload'] as { message: { blocks: { kind: string; text?: string }[] } })
                  .message.blocks,
            )
            .filter(block => block.kind === 'text')
            .map(block => block.text)
          expect(texts.some(text => text === report)).toBe(true)
        },
      )
    },
  )
})

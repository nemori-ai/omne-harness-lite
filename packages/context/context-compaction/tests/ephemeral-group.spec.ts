import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { judgeMessage, type Message } from '@omne-harness/message'
import { DEFAULT_COMPACTION_CONFIGURATION } from '../src/default-configuration.ts'
import { encodeFoldedState } from '../src/folded-encoder.ts'
import { foldEntriesOf, genreOf, supersededOf, type FoldEntry } from '../src/folded-entries.ts'
import { extractToolOutcomeMicro } from '../src/folded-receipts.ts'
import {
  assistantMessage,
  entry,
  makeInput,
  nextMessageId,
  userMessage,
  type Entry,
} from './folded-fixture.ts'

const visible = { toHuman: true, toModel: true }
const meta = { epoch: 1, inv: 100, mut: 0, dup: 0, steps: 0 }

function toolMessageWithGroup(callId: string, text: string, group?: string): Message {
  const judged = judgeMessage({
    id: nextMessageId(),
    role: 'tool',
    blocks: [
      {
        kind: 'tool_result',
        id: `r${String(Math.random()).slice(2, 8)}`,
        visibility: visible,
        callId,
        ...(group === undefined ? {} : { group }),
      },
      { kind: 'text', id: `t${String(Math.random()).slice(2, 8)}`, visibility: visible, text },
    ],
  })
  if ('rejected' in judged) throw new Error(`tool message: ${judged.rejected}`)
  return judged.ok
}

function folded(entries: readonly Entry[]): {
  input: ReturnType<typeof makeInput>['input']
  summarized: FoldEntry[]
} {
  const { input } = makeInput({ entries })
  const summarized = foldEntriesOf(
    entries.map(item => ({
      ref: item.ref,
      sequence: item.sequence,
      message: item.message,
      represented: [item.message],
    })),
    entries.map(item => item.ref),
  )
  return { input, summarized }
}

function encode(entries: readonly Entry[], budgetTokens = 12_000): string {
  const { input, summarized } = folded(entries)
  return encodeFoldedState({
    input,
    summarized,
    kind: 'compaction',
    genre: genreOf(summarized, DEFAULT_COMPACTION_CONFIGURATION),
    configuration: DEFAULT_COMPACTION_CONFIGURATION,
    budgetTokens,
    meta,
  })
}

function noGroupHistory(): Entry[] {
  return [
    entry('ref_g_01', 1, userMessage('Find the price on the shop page and tell me the total.')),
    entry(
      'ref_g_02',
      2,
      assistantMessage('', [
        {
          callId: 'c1',
          name: 'Browser',
          arguments: { command: 'open', url: 'https://shop.test/list' },
        },
      ]),
    ),
    entry(
      'ref_g_03',
      3,
      toolMessageWithGroup(
        'c1',
        'done Browser open tab=1.1\n{"kind":"outline","items":[{"ref":"e1","name":"Save"}]}\nhttps://shop.test/list',
      ),
    ),
    entry(
      'ref_g_04',
      4,
      assistantMessage('I see the list; reading the first item.', [
        { callId: 'c2', name: 'Browser', arguments: { command: 'read', tab: '1.1' } },
      ]),
    ),
    entry(
      'ref_g_05',
      5,
      toolMessageWithGroup(
        'c2',
        'done Browser read tab=1.1 what=text\nItem price: 42 USD\nhttps://shop.test/item/1',
      ),
    ),
    entry('ref_g_06', 6, userMessage('Now check the second item too.')),
    entry(
      'ref_g_07',
      7,
      assistantMessage('', [
        { callId: 'c3', name: 'Read', arguments: { file_path: 'src/app.ts' } },
      ]),
    ),
    entry(
      'ref_g_08',
      8,
      toolMessageWithGroup('c3', 'export const x = 1\n// exit code: 0\npass 12 tests'),
    ),
  ]
}

describe('ephemeralGroup folding', () => {
  it('I-2: a history with no group keys folds byte-identically to the pre-key baseline', () => {
    const text = encode(noGroupHistory())
    const golden = readFileSync(join(import.meta.dirname, 'fixtures', 'no-group-fold.txt'), 'utf8')
    expect(text).toBe(golden)
    expect(text).not.toContain('superseded-by')
    expect(text).not.toContain('ephemeralGroup')
  })

  it('keeps the latest entry of a group and downgrades earlier ones in the spine only', () => {
    const entries: Entry[] = [
      entry('ref_h_01', 1, userMessage('Read the page until the price shows.')),
      entry(
        'ref_h_02',
        2,
        assistantMessage('', [
          { callId: 'c1', name: 'Browser', arguments: { command: 'read', tab: '1.1' } },
        ]),
      ),
      entry(
        'ref_h_03',
        3,
        toolMessageWithGroup(
          'c1',
          'done Browser read tab=1.1\nold price 10\nhttps://shop.test/a',
          'browser:read:1.1:text:page',
        ),
      ),
      entry(
        'ref_h_04',
        4,
        assistantMessage('', [
          { callId: 'c2', name: 'Browser', arguments: { command: 'read', tab: '1.1' } },
        ]),
      ),
      entry(
        'ref_h_05',
        5,
        toolMessageWithGroup(
          'c2',
          'done Browser read tab=1.1\nnew price 42\nhttps://shop.test/b',
          'browser:read:1.1:text:page',
        ),
      ),
    ]
    const text = encode(entries)
    expect(text).toContain('[e3 ACT Browser superseded-by=e5 ok [https://shop.test/a]]')
    expect(text).not.toContain('superseded-by=e3')
    expect(text).toContain('https://shop.test/b')
    expect(text).not.toContain('superseded-by=e5]')
    expect(text).not.toContain('e3..e5')
    const lines = text.split('\n').filter(line => line.startsWith('- e'))
    expect(lines.some(line => line.includes('e3') && !line.includes('e5'))).toBe(false)
  })

  it('extracts URL anchors only when asked, clipping each to 120 characters', () => {
    const text =
      'done Browser open tab=1\n' + 'x'.repeat(900) + '\nhttps://example.test/' + 'a'.repeat(200)
    expect(extractToolOutcomeMicro(text)).toBe(
      `ok, last line printed: "${('https://example.test/' + 'a'.repeat(200)).slice(0, 54)}"`,
    )
    const withAnchors = extractToolOutcomeMicro(text, { urlAnchors: true })
    expect(withAnchors).toContain(
      `https://example.test/${'a'.repeat(120 - 'https://example.test/'.length)}`,
    )
    expect(withAnchors).not.toContain('a'.repeat(121))
  })

  it('property: only same-group non-latest summarized entries are downgraded, pairs stay whole and coordinates hold', () => {
    const tools = ['Browser', 'Shell', 'Code']
    const groups = [
      'browser:read:1.1:text:page',
      'browser:read:1.1:text:main',
      'browser:act:1.1',
      'tool:file:a.ts',
    ]
    const event = fc.oneof(
      fc.record({
        kind: fc.constant('user' as const),
        text: fc.string({ minLength: 1, maxLength: 40 }),
      }),
      fc.record({
        kind: fc.constant('call' as const),
        name: fc.constantFrom(...tools),
        url: fc.constantFrom('https://a.test/x', 'https://b.test/y'),
      }),
      fc.record({
        kind: fc.constant('result' as const),
        group: fc.option(fc.constantFrom(...groups), { nil: undefined }),
        text: fc.constantFrom(
          'done ok 12 items',
          'done see https://shop.test/item/7\nprice 42',
          'failed HTTP 500',
          'done read https://shop.test/very/long/path/that/keeps/going/and/going/and/going/and/going/and/going/end',
        ),
      }),
    )
    const distinct = new Set<string>()
    fc.assert(
      fc.property(fc.array(event, { minLength: 2, maxLength: 14 }), events => {
        const entries: Entry[] = []
        let call = 0
        let pendingCallId: string | null = null
        let sequence = 1
        for (const item of events) {
          const ref = `ref_p_${String(sequence).padStart(2, '0')}`
          if (item.kind === 'user') {
            entries.push(entry(ref, sequence, userMessage(item.text)))
          } else if (item.kind === 'call') {
            call += 1
            pendingCallId = `call_${String(call)}`
            entries.push(
              entry(
                ref,
                sequence,
                assistantMessage('', [
                  {
                    callId: pendingCallId,
                    name: item.name,
                    arguments: { command: 'read', url: item.url },
                  },
                ]),
              ),
            )
          } else {
            const callId = pendingCallId ?? `orphan_${String(sequence)}`
            pendingCallId = null
            entries.push(
              entry(
                ref,
                sequence,
                toolMessageWithGroup(callId, `${item.text} mk_${String(sequence)}`, item.group),
              ),
            )
          }
          sequence += 1
        }
        const { summarized } = folded(entries)
        const ordinals = new Map(entries.map((item, index) => [item.ref, index + 1] as const))
        const superseded = supersededOf(summarized, ordinals)
        const latestByGroup = new Map<string, number>()
        for (const item of summarized) {
          if (item.group === null) continue
          latestByGroup.set(
            item.group,
            Math.max(latestByGroup.get(item.group) ?? 0, ordinals.get(item.ref) ?? 0),
          )
        }
        for (const item of summarized) {
          const ordinal = ordinals.get(item.ref) ?? 0
          if (item.group === null) expect(superseded.has(item.ref)).toBe(false)
          else if (ordinal === latestByGroup.get(item.group))
            expect(superseded.has(item.ref)).toBe(false)
          else expect(superseded.get(item.ref)).toBe(latestByGroup.get(item.group))
        }
        const text = encode(entries, 60_000)
        distinct.add(JSON.stringify(events))
        const mapAt = text.indexOf('## Whole-Timeline Stratified BM25 Episode Map')
        const mapSection = mapAt < 0 ? '' : text.slice(mapAt)
        for (const item of summarized) {
          const ordinal = ordinals.get(item.ref) ?? 0
          const latest = superseded.get(item.ref)
          if (latest === undefined) continue
          const marker = `[e${String(ordinal)} ACT `
          const line = text.split('\n').find(candidate => candidate.startsWith(marker))
          expect(line, `superseded line for e${String(ordinal)}`).toBeDefined()
          expect(line).toContain(`superseded-by=e${String(latest)} `)
          expect(line?.endsWith(']')).toBe(true)
          expect(mapSection).not.toMatch(new RegExp(`mk_${String(ordinal)}(?!\\d)`))
        }
        const supersededLines = text.split('\n').filter(line => line.includes(' superseded-by=e'))
        for (const line of supersededLines) {
          const matched = /^\[e(\d+) ACT (\S+) superseded-by=e(\d+) /.exec(line)
          expect(matched).not.toBeNull()
          const target = Number(matched?.[3] ?? 0)
          expect([...latestByGroup.values()]).toContain(target)
        }
        const callIds = new Set(summarized.flatMap(item => item.calls.map(call => call.callId)))
        const linked = summarized.some(
          item =>
            superseded.has(item.ref) &&
            item.resultCallId !== null &&
            callIds.has(item.resultCallId),
        )
        if (linked) expect(text).toContain('->superseded-by=e')
      }),
      { numRuns: 250 },
    )
    console.log(`I-3 distinct randomized histories: ${String(distinct.size)}`)
    expect(distinct.size).toBeGreaterThanOrEqual(200)
  })

  it('context-compaction source names no browser word', () => {
    const root = join(import.meta.dirname, '..', 'src')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (name.endsWith('.ts')) files.push(path)
      }
    }
    walk(root)
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/browser/i)
    }
  })
})

import { describe, expect, it } from 'vitest'
import { judgeMessage, type Message } from '@omne-harness/message'
import { DEFAULT_COMPACTION_CONFIGURATION } from '../src/default-configuration.ts'
import { foldEntriesOf, supersededOf, type FoldEntry } from '../src/folded-entries.ts'
import { extractToolOutcomeMicro } from '../src/folded-receipts.ts'
import { collectSpine } from '../src/folded-spine.ts'
import { estimateTokens } from '../src/folded-text.ts'
import {
  assistantMessage,
  entry,
  makeInput,
  nextMessageId,
  refOf,
  toolMessage,
  type Entry,
} from './folded-fixture.ts'
import { atOnce } from '../src/stretches.ts'

const visible = { toHuman: true, toModel: true }

function fe(refText: string, index: number, overrides: Partial<FoldEntry> = {}): FoldEntry {
  return {
    ref: refOf(refText),
    index,
    sequence: String(index + 1),
    role: 'tool',
    text: '',
    calls: [],
    resultCallId: null,
    group: null,
    tokens: 1,
    ...overrides,
  }
}

describe('supersededOf', () => {
  it('ignores a prior folded entry that carries a group', () => {
    const prior = fe('ref_s_01', 0, { role: 'compaction', group: 'g', text: 'prior' })
    const later = fe('ref_s_02', 1, { group: 'g', text: 'later' })
    const ordinals = new Map([
      [prior.ref, 9],
      [later.ref, 5],
    ])
    expect(supersededOf([prior, later], ordinals)).toEqual(new Map())
  })

  it('keeps the highest ordinal and the first ref at an equal ordinal', () => {
    const a = fe('ref_s_03', 0, { group: 'g' })
    const b = fe('ref_s_04', 1, { group: 'g' })
    const ordered = new Map([
      [a.ref, 5],
      [b.ref, 3],
    ])
    expect(supersededOf([a, b], ordered)).toEqual(new Map([[b.ref, 5]]))
    const c = fe('ref_s_05', 0, { group: 'h' })
    const d = fe('ref_s_06', 1, { group: 'h' })
    const tied = new Map([
      [c.ref, 7],
      [d.ref, 7],
    ])
    expect(supersededOf([c, d], tied)).toEqual(new Map([[d.ref, 7]]))
  })

  it('leaves entries without a group out of the superseded map', () => {
    const a = fe('ref_s_07', 0, { role: 'user' })
    const b = fe('ref_s_08', 1, { role: 'user' })
    const ordinals = new Map([
      [a.ref, 1],
      [b.ref, 2],
    ])
    expect(supersededOf([a, b], ordinals)).toEqual(new Map())
  })
})

describe('extractToolOutcomeMicro url anchors', () => {
  it('collects http and https urls when anchors are asked', () => {
    expect(extractToolOutcomeMicro('http://plain.test/x', { urlAnchors: true })).toBe(
      'ok [http://plain.test/x]',
    )
    expect(extractToolOutcomeMicro('https://plain.test/x', { urlAnchors: true })).toBe(
      'ok [https://plain.test/x]',
    )
  })

  it('names the last of several lines for what it is, and tells one line as the whole result', () => {
    expect(extractToolOutcomeMicro('alpha\nbeta\n\nomega\n')).toBe('ok, last line printed: "omega"')
    expect(extractToolOutcomeMicro('omega\n')).toBe('ok (omega)')
    expect(extractToolOutcomeMicro('[error] no such list\nusage: list')).toBe(
      'err ([error] no such list)',
    )
  })

  it('reads a url only in the head or tail span, not the middle', () => {
    const middle = `${'x'.repeat(900)}https://mid.test/a${'y'.repeat(900)}`
    expect(extractToolOutcomeMicro(middle, { urlAnchors: true })).toBe(`ok (${'x'.repeat(54)})`)
    const tail = `${'x'.repeat(900)}https://tail.test/a`
    expect(extractToolOutcomeMicro(tail, { urlAnchors: true })).toBe('ok [https://tail.test/a]')
  })

  it('keeps at most two urls and stops at the second', () => {
    const two = 'https://a.test/x https://b.test/y'
    expect(extractToolOutcomeMicro(two, { urlAnchors: true })).toBe(
      'ok [https://a.test/x, https://b.test/y]',
    )
    const three = `${two} https://c.test/z`
    expect(extractToolOutcomeMicro(three, { urlAnchors: true })).toBe(
      'ok [https://a.test/x, https://b.test/y]',
    )
  })

  it('caps the extras at three', () => {
    const text = 'https://a.test/x https://b.test/y TS1111 TS2222'
    expect(extractToolOutcomeMicro(text, { urlAnchors: true })).toBe(
      'ok [https://a.test/x, https://b.test/y, TS1111]',
    )
  })
})

let blockCounter = 0

function toolGroupMessage(callId: string, text: string, group?: string): Message {
  blockCounter += 1
  const judged = judgeMessage({
    id: nextMessageId(),
    role: 'tool',
    blocks: [
      {
        kind: 'tool_result',
        id: `r${blockCounter}`,
        visibility: visible,
        callId,
        ...(group === undefined ? {} : { group }),
      },
      { kind: 'text', id: `t${blockCounter}`, visibility: visible, text },
    ],
  })
  if ('rejected' in judged) throw new Error(`tool message: ${judged.rejected}`)
  return judged.ok
}

function spineOf(entries: readonly Entry[]) {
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
  const ordinals = new Map(entries.map((item, index) => [item.ref, index + 1] as const))
  return { input, summarized, ordinals }
}

describe('collectSpine receipts', () => {
  it('names a call whose result is absent', () => {
    const entries = [
      entry(
        'ref_x_01',
        1,
        assistantMessage('', [{ callId: 'c1', name: 'bash', arguments: { command: 'ls' } }]),
      ),
    ]
    const { input, summarized, ordinals } = spineOf(entries)
    const items = atOnce(
      collectSpine(input, new Map(), summarized, ordinals, 1, DEFAULT_COMPACTION_CONFIGURATION),
    )
    expect(items.map(item => item.line)).toEqual(['[e1 ACT]: bash(ls)'])
  })

  it('collects url anchors for a grouped result', () => {
    const entries = [
      entry(
        'ref_x_02',
        1,
        assistantMessage('Working', [
          { callId: 'c1', name: 'Browser', arguments: { command: 'read' } },
        ]),
      ),
      entry(
        'ref_x_03',
        2,
        toolGroupMessage('c1', 'done https://shop.test/page', 'browser:read:1.1'),
      ),
    ]
    const { input, summarized, ordinals } = spineOf(entries)
    const items = atOnce(
      collectSpine(input, new Map(), summarized, ordinals, 1, DEFAULT_COMPACTION_CONFIGURATION),
    )
    expect(items.map(item => item.line).join('\n')).toContain(
      'Browser(read)->ok [https://shop.test/page]',
    )
  })

  it('keeps the first result text when a call id repeats', () => {
    const entries = [
      entry(
        'ref_x_04',
        1,
        assistantMessage('Run', [{ callId: 'c1', name: 'bash', arguments: { command: 'echo' } }]),
      ),
      entry('ref_x_05', 2, toolMessage('c1', 'first result')),
      entry('ref_x_06', 3, toolMessage('c1', 'second result')),
    ]
    const { input, summarized, ordinals } = spineOf(entries)
    const items = atOnce(
      collectSpine(input, new Map(), summarized, ordinals, 1, DEFAULT_COMPACTION_CONFIGURATION),
    )
    const line = items.map(item => item.line).join('\n')
    expect(line).toContain('bash(echo)->ok (first result)')
    expect(line).not.toContain('second result')
  })

  it('names a superseded entry by the first call name and marks it a receipt', () => {
    const entries = [
      entry(
        'ref_x_07',
        1,
        assistantMessage('', [{ callId: 'c1', name: 'FirstTool', arguments: { command: 'a' } }]),
      ),
      entry(
        'ref_x_08',
        2,
        assistantMessage('', [{ callId: 'c1', name: 'SecondTool', arguments: { command: 'b' } }]),
      ),
      entry('ref_x_09', 3, toolGroupMessage('c1', 'old result', 'g1')),
      entry('ref_x_10', 4, toolGroupMessage('c2', 'new result', 'g1')),
    ]
    const { input, summarized, ordinals } = spineOf(entries)
    const items = atOnce(
      collectSpine(input, new Map(), summarized, ordinals, 1, DEFAULT_COMPACTION_CONFIGURATION),
    )
    const line = items.find(item => item.line.startsWith('[e3 ACT FirstTool superseded-by=e4'))
    expect(line?.kind).toBe('receipt')
    expect(line?.tokens).toBe(estimateTokens(line?.line ?? '') + 1)
    expect(line?.line).toContain('ok (old result)')
  })
})

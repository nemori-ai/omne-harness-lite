import { parseInstant } from '@omne-harness/utc-instant'
import { expect, it, vi } from 'vitest'
import { EMPTY_CONTENT, mergeHistory, type WireEntry } from '../src/model/content.ts'
import { conversationItems, type Item } from '../src/model/conversation.ts'
import { GatheredCalls, gatherCalls, referencesIn } from '../src/model/gathered-calls.ts'
import type { Plain } from '../src/model/plain.ts'
import { messageEntry, plainEntry, toolCallBlock, userEntry } from './fixtures/frames.ts'

const BOTH = { toHuman: true, toModel: true }
const said = (id: string, text: string): Plain => ({ kind: 'text', id, visibility: BOTH, text })
const bound = (entry: string, action: string): WireEntry =>
  plainEntry(entry, entry, 'call.bound', {
    kind: 'call.bound',
    consumption: `con_${action}`,
    registration: {
      kind: 'associated',
      binding: { producer: { kind: 'tool', call: `ref_${action}` }, action },
      purpose: 'action',
    },
    association: null,
  })
const placed = (entry: string, action: string, call: string): WireEntry =>
  messageEntry(entry, entry, 'tool', [
    { kind: 'tool_result', id: `${action}/result`, visibility: BOTH, callId: call },
    said(`${action}/placeholder`, 'This call started in the background.'),
  ])
const outcome = (entry: string, action: string, blocks: readonly Plain[]): WireEntry =>
  plainEntry(entry, entry, 'message.system_reminder', {
    kind: 'message.system_reminder',
    message: { id: `msg_${entry}`, role: 'system_reminder', blocks: [...blocks] },
    source: {
      owner: 'background-tool-execution',
      record: `ref_${action}`,
      revision: 'rv1',
      digest: 'sha256:x',
    },
  })

const LOG = [
  userEntry('1', '1', '分三路'),
  messageEntry('2', '2', 'assistant', [
    said('words', '分好了'),
    toolCallBlock('a', 'Agents', { name: '优惠券' }),
    toolCallBlock('b', 'Shell', { command: 'ls' }),
    toolCallBlock('c', 'Agents', { name: '运费' }),
  ]),
  bound('3', 'act_a'),
  bound('4', 'act_c'),
  placed('5', 'act_a', 'a'),
  placed('6', 'act_c', 'c'),
]
const isAgents = ({ name }: Readonly<{ name: string | null }>) => name === 'Agents'
const itemsOf = (entries: readonly WireEntry[]) =>
  conversationItems(mergeHistory(EMPTY_CONTENT, entries), true)
const shape = (items: readonly Item[]) =>
  items.map(item =>
    item.kind === 'message'
      ? item.parts.map(part =>
          part.kind === 'gathered'
            ? part.calls.map(({ callId, result }) => [callId, result?.outcome ?? null])
            : part.kind,
        )
      : item.kind,
  )

it('calls of one reply that belong together are one part where the first stood; the others stay', () => {
  expect(shape(gatherCalls(itemsOf(LOG), isAgents))).toEqual([
    ['text'],
    [
      'text',
      [
        ['a', 'background'],
        ['c', 'background'],
      ],
      'tool-call',
    ],
  ])
})

it('what one came to in the background is told in its place, and has no row of its own', () => {
  const ended = outcome('7', 'act_c', [said('blk/returned', 'It is over.')])
  expect(shape(gatherCalls(itemsOf([...LOG, ended]), isAgents))).toEqual([
    ['text'],
    [
      'text',
      [
        ['a', 'background'],
        ['c', 'returned'],
      ],
      'tool-call',
    ],
  ])
})

it('what nobody gathers stays the very same', () => {
  const items = itemsOf(LOG)
  const same = gatherCalls(items, () => false)
  expect(same.every((item, at) => item === items[at])).toBe(true)
})

it('the calls on the page are known by their reference for the session they are of, and told of once', () => {
  const shown = new GatheredCalls()
  const heard = vi.fn()
  const stop = shown.subscribe(heard)
  const references = referencesIn(gatherCalls(itemsOf(LOG), isAgents))
  expect(references).toEqual(['ref_act_a', 'ref_act_c'])
  shown.show('ses_a', references)
  shown.show('ses_a', [...references])
  expect(heard).toHaveBeenCalledTimes(1)
  expect(shown.of('ses_a').has('ref_act_a')).toBe(true)
  expect(shown.of('ses_b').size).toBe(0)
  stop()
  shown.show('ses_a', [])
  expect(heard).toHaveBeenCalledTimes(1)
})

it('each has the time its reply was written, before which it did not begin', () => {
  const at = '2027-01-15T08:00:00.000Z'
  const written = parseInstant(at)
  if (!written.ok) throw new Error(at)
  const timed = LOG.map(entry =>
    entry.kind === 'message.assistant' ? { ...entry, at: written.value } : entry,
  )
  const calls = gatherCalls(itemsOf(timed), isAgents).flatMap(item =>
    item.kind === 'message'
      ? item.parts.flatMap(part => (part.kind === 'gathered' ? part.calls : []))
      : [],
  )
  expect(calls.map(({ saidAt }) => saidAt)).toEqual([at, at])
})

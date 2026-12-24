import { describe, expect, it } from 'vitest'
import type { ContentBlock } from '@omne-harness/content-block'
import type { Effect, ToolCallId, ToolDelivery, ToolTerminal } from '@omne-harness/tool-contract'
import { decodeToolDeliveryId, decodeToolResultVersion } from '@omne-harness/tool-contract/provider'
import { backgroundReminder } from '../src/cordis/background-reminder.ts'
import { evidence, ok } from './fixtures/common-journal.ts'

type Result = Extract<ToolDelivery<ContentBlock>, { kind: 'result' }>

const CALL = 'tcall_bg' as ToolCallId
const VISIBLE = { toHuman: true, toModel: true }
const block = (id: string, text: string, kind: 'text' | 'thinking' = 'text', toModel = true) =>
  ({ kind, id, visibility: { toHuman: true, toModel }, text }) as ContentBlock

function delivery(
  change: Partial<Pick<Result, 'terminal' | 'effect'>> & Partial<Result['value']> = {},
  version = 'rv-1',
): Result {
  const { terminal, effect, ...value } = change
  return {
    kind: 'result',
    key: {
      kind: 'result',
      producer: 'tool',
      reference: 'ref' as never,
      result: ok(decodeToolResultVersion(version)),
    },
    consumer: { owner: 'consumer', work: 'work', position: 'p', purpose: 'action' },
    delivery: ok(decodeToolDeliveryId('d1')),
    relation: 'original',
    terminal: terminal ?? { kind: 'completed' },
    actualTerminal: null,
    effect: effect ?? { kind: 'occurred', evidence: evidence('effect') },
    source: evidence('result'),
    value: {
      content: [block('blk_out', 'done')],
      data: { kind: 'none' },
      original: { kind: 'none' },
      attachments: [],
      ...value,
    } as Result['value'],
    account: null,
  }
}

const head = (result: Result) => {
  const [first] = backgroundReminder(CALL, result).blocks
  return (first as { text: string }).text
}

describe('the reminder a backgrounded outcome becomes', () => {
  it('says how the call ended, and of its effect only what a call without a result of its own leaves open', () => {
    const lost: Effect = { kind: 'unknown', diagnostic: 'lost' }
    const said = (terminal: ToolTerminal, effect: Effect = lost) =>
      head(delivery({ terminal, effect })).replace(`The background call ${CALL} `, '')
    const limit = { kind: 'interrupted', cause: { kind: 'foreground-limit' } } as const
    const none = { kind: 'not-occurred', evidence: evidence('e') } as const
    expect([
      said({ kind: 'completed' }),
      said({ kind: 'failed', cause: 'executor', diagnostic: 'exit 2' }),
      said({ kind: 'unavailable', reason: 'no shell' }, { kind: 'not-started' }),
      said(limit),
      said(limit, none),
      said(limit, { kind: 'occurred', evidence: evidence('e') }),
    ]).toEqual([
      'completed. This is its outcome.',
      'failed. What went wrong follows.',
      'did not start. Nothing was done.',
      'was stopped before it finished. Whether it did part of its work is not known: check before you make it again.',
      'was stopped before it finished. Nothing was done.',
      'was stopped before it finished. What it did stands.',
    ])
    const failed = { kind: 'failed', cause: 'executor', diagnostic: 'exit 2' } as const
    expect(head(delivery({ terminal: failed, content: [] }))).toContain('follows. exit 2')
  })

  it('carries the content the person sees as well as what the model sees, and drops the thinking', () => {
    const message = backgroundReminder(
      CALL,
      delivery({
        content: [
          block('blk_a', 'shown'),
          block('blk_t', 'hidden thought', 'thinking'),
          block('blk_h', 'for humans', 'text', false),
        ],
        attachments: [{} as never, {} as never],
      }),
    )
    expect(message.role).toBe('system_reminder')
    expect(message.blocks.slice(1)).toEqual([
      block('blk_a', 'shown'),
      block('blk_h', 'for humans', 'text', false),
    ])
    const text = (message.blocks[0] as { text: string }).text
    expect(text).toContain(`2 attachment(s) of call ${CALL} are kept with its result`)
    expect(message.blocks[0]).toMatchObject({ visibility: VISIBLE })
  })

  it('names an offloaded output and carries its summary once: the summary is already in the content', () => {
    const summary = block('logical', 'the first and last lines')
    const message = backgroundReminder(
      CALL,
      delivery({
        content: [summary, block('blk_h', 'for humans', 'text', false)],
        original: { kind: 'offloaded', summary: [summary] } as never,
      }),
    )
    expect(message.blocks.slice(1)).toEqual([summary, block('blk_h', 'for humans', 'text', false)])
    const ids = message.blocks.map(each => each.id)
    expect(new Set(ids).size).toBe(ids.length)
    const text = (message.blocks[0] as { text: string }).text
    expect(text).toContain(`The full output of call ${CALL} is kept with its result`)
    expect(head(delivery())).not.toContain('kept with its result')
  })

  it('derives its identities from the call and the result version', () => {
    const one = backgroundReminder(CALL, delivery())
    expect(backgroundReminder(CALL, delivery())).toEqual(one)
    const other = backgroundReminder(CALL, delivery({}, 'rv-2'))
    expect(other.id).not.toBe(one.id)
    expect(other.blocks[0]!.id).not.toBe(one.blocks[0]!.id)
    expect(one.id).toMatch(/^msg_[A-Za-z0-9_-]{22,64}$/u)
  })

  it('ends the id of its head with how the call ended, as the notices of a tool message do', () => {
    const ends: readonly (readonly [ToolTerminal, string])[] = [
      [{ kind: 'completed' }, 'returned'],
      [{ kind: 'failed', cause: 'executor', diagnostic: 'exit 2' }, 'failed'],
      [{ kind: 'unavailable', reason: 'no shell' }, 'failed'],
      [{ kind: 'interrupted', cause: { kind: 'foreground-limit' } }, 'stopped'],
      [{ kind: 'no-response', wait: 'w' as never, reason: 'nobody' }, 'failed'],
    ]
    for (const [terminal, end] of ends)
      expect(backgroundReminder(CALL, delivery({ terminal })).blocks[0]!.id).toMatch(
        new RegExp(`^blk_[A-Za-z0-9_-]+/${end}$`, 'u'),
      )
  })
})
